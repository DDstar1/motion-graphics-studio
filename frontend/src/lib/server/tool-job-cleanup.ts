import "server-only";
import { adminClient } from "@/lib/server/admin";
import { toolLog } from "@/lib/server/tool-job-log";

const JOB_TABLE = "comfyTR_tool_jobs";

/** A submit request finishes within seconds; 'submitting' after this is abandoned. */
export const TOOL_SUBMIT_STALE_SECONDS = 5 * 60;
/**
 * Cold tool workers pull the image and download ~23 GB of models before they
 * are ready. Matches TOOL_BOOT_LIMIT_MS in tool-direct-worker.ts, after which
 * the machine itself is abandoned.
 */
export const TOOL_BOOT_TIMEOUT_SECONDS = Math.max(180, Number(process.env.TOOL_BOOT_TIMEOUT_SECONDS) || 45 * 60);

const STALE_MESSAGE = {
  submitting: "Job could not be queued. Please retry.",
  booting: `No GPU worker became ready within ${Math.round(TOOL_BOOT_TIMEOUT_SECONDS / 60)} minutes. Please retry.`,
};

type JobRow = { id: string; owner_id: string; status: string; vast_request_id: string | null; created_at: string };

/** Which stale case a job is in, if any. Exported for tests. */
export function staleToolJobReason(job: Pick<JobRow, "status" | "vast_request_id" | "created_at">, now = Date.now()) {
  const ageSeconds = (now - Date.parse(job.created_at)) / 1000;
  if (!Number.isFinite(ageSeconds)) return null;
  if (job.status === "submitting" && ageSeconds > TOOL_SUBMIT_STALE_SECONDS) return "submitting" as const;
  if (job.status === "queued" && job.vast_request_id === "vast:booting" && ageSeconds > TOOL_BOOT_TIMEOUT_SECONDS)
    return "booting" as const;
  return null;
}

/**
 * Fails and releases describe/enhance jobs that can no longer progress: stuck
 * in 'submitting' (the submit request died or its update failed) or still
 * waiting for a worker past the boot timeout. Such jobs otherwise hold the
 * project's single active-job slot forever. Jobs already on a worker are left
 * to the worker's callbacks.
 */
export async function clearStaleToolJobs(filter: { projectId?: string; jobId?: string }) {
  const admin = adminClient();
  let query = admin.from(JOB_TABLE).select("id,owner_id,status,vast_request_id,created_at")
    .in("status", ["submitting", "queued"]);
  if (filter.projectId) query = query.eq("project_id", filter.projectId);
  if (filter.jobId) query = query.eq("id", filter.jobId);
  const { data, error } = await query;
  if (error) {
    toolLog("stale_cleanup_read_failed", { ...filter, error: error.message }, "warn");
    return [];
  }
  const cleared: string[] = [];
  for (const job of (data ?? []) as JobRow[]) {
    const reason = staleToolJobReason(job);
    if (!reason) continue;
    // Match the observed status so a job that moved on meanwhile is untouched.
    const { data: updated, error: updateErr } = await admin.from(JOB_TABLE).update({
      status: "failed", error_message: STALE_MESSAGE[reason], updated_at: new Date().toISOString(),
    }).eq("id", job.id).eq("status", job.status).select("id");
    if (updateErr || !updated?.length) continue;
    const { error: releaseErr } = await admin.rpc("comfyTR_release_tool_job", { owner_uuid: job.owner_id, job_uuid: job.id });
    toolLog("stale_job_cleared", { jobId: job.id, reason, releaseError: releaseErr?.message ?? null },
      releaseErr ? "error" : "warn");
    cleared.push(job.id);
  }
  return cleared;
}
