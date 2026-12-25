import "server-only";
import { adminClient } from "@/lib/server/admin";
import { TOOL_BOOT_TIMEOUT_SECONDS } from "@/lib/server/tool-job-cleanup";
import { redispatchToolJobIfReady, toolLog, type ToolRenderProfile } from "@/lib/server/tool-job-dispatch";

import { toolCallbackUrl } from "./tool-job-updates.ts";

const JOB_TABLE = "comfyTR_tool_jobs";

type WaitingJob = {
  id: string;
  owner_id: string;
  kind: string;
  created_at: string;
  vast_request_id: string | null;
  worker_metadata: { dispatch_payload?: Parameters<typeof redispatchToolJobIfReady>[1] } | null;
};

export type AdvanceOutcome = "waiting" | "submitted" | "failed" | "skipped";

const SELECT = "id,owner_id,kind,created_at,vast_request_id,worker_metadata";

/**
 * Moves a describe/enhance job that is waiting for its worker forward: submits
 * it once the rented worker is ready, or fails it after the boot timeout.
 * Called from the job status polls and from the tool-worker cron, so a job
 * still runs when nobody keeps its page open. Submitting twice is harmless:
 * the worker treats a repeated job_id as already accepted.
 */
export async function advanceWaitingToolJob(job: WaitingJob): Promise<AdvanceOutcome> {
  const payload = job.worker_metadata?.dispatch_payload;
  if (job.vast_request_id !== "vast:booting" || !payload || payload.job_id !== job.id) return "skipped";
  const profile = job.kind as ToolRenderProfile;
  if (profile !== "describe" && profile !== "video_enhance") return "skipped";
  const admin = adminClient();

  const bootAge = (Date.now() - Date.parse(job.created_at)) / 1000;
  if (bootAge > TOOL_BOOT_TIMEOUT_SECONDS) {
    const message = `No GPU worker became ready within ${Math.round(TOOL_BOOT_TIMEOUT_SECONDS / 60)} minutes. Please retry.`;
    const { data: failed } = await admin.from(JOB_TABLE).update({
      status: "failed", error_message: message, updated_at: new Date().toISOString(),
    }).eq("id", job.id).eq("status", "queued").select("id");
    if (failed?.length) {
      toolLog("job_boot_timeout", { jobId: job.id, profile, bootAge }, "error");
      await admin.rpc("comfyTR_release_tool_job", { owner_uuid: job.owner_id, job_uuid: job.id });
    }
    return "failed";
  }

  // Sign callbacks at handoff so recovered jobs use the current server secret.
  const result = await redispatchToolJobIfReady(profile, {
    ...payload, callback_url: toolCallbackUrl(job.id),
  }).catch((err) => {
    toolLog("job_redispatch_threw", { jobId: job.id, profile, error: err instanceof Error ? err.message : String(err) }, "error");
    return null;
  });
  if (!result || (result.success && result.request_id === "vast:booting")) return "waiting";
  if (result.success && result.request_id) {
    // Submitted to a worker; drop the stored payload (holds signed URLs).
    await admin.from(JOB_TABLE).update({
      vast_request_id: result.request_id, worker_metadata: {}, updated_at: new Date().toISOString(),
    }).eq("id", job.id).eq("vast_request_id", "vast:booting");
    return "submitted";
  }
  const { data: failed } = await admin.from(JOB_TABLE).update({
    status: "failed", error_message: result.error ?? "Dispatch failed after worker boot.", updated_at: new Date().toISOString(),
  }).eq("id", job.id).eq("status", "queued").select("id");
  if (failed?.length) await admin.rpc("comfyTR_release_tool_job", { owner_uuid: job.owner_id, job_uuid: job.id });
  return "failed";
}

/** Advances one job by id (status polls). */
export async function advanceToolJobById(jobId: string) {
  const { data } = await adminClient().from(JOB_TABLE).select(SELECT)
    .eq("id", jobId).eq("status", "queued").maybeSingle();
  return data ? advanceWaitingToolJob(data as WaitingJob) : "skipped";
}

/** Advances every job waiting for a worker (cron). */
export async function advanceAllWaitingToolJobs() {
  const { data, error } = await adminClient().from(JOB_TABLE).select(SELECT)
    .eq("status", "queued").eq("vast_request_id", "vast:booting").order("created_at").limit(20);
  if (error) {
    toolLog("advance_waiting_read_failed", { error: error.message }, "warn");
    return {};
  }
  const outcome: Record<string, number> = {};
  for (const job of (data ?? []) as WaitingJob[]) {
    const result = await advanceWaitingToolJob(job);
    outcome[result] = (outcome[result] ?? 0) + 1;
  }
  return outcome;
}
