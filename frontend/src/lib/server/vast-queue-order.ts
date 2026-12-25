import "server-only";
import { adminClient } from "@/lib/server/admin";

import { medianRenderSeconds, queueTiming } from "../shared-queue-estimate";

let cached: { until: number; median: number | null } | undefined;
async function estimateWait(ahead: number) {
  const admin = adminClient();
  if (!cached || cached.until < Date.now()) {
    const { data, error } = await admin.from("comfyTR_render_jobs")
      .select("runtime_ms,completed_at,progress->>started_at")
      .eq("status", "completed").like("runpod_job_id", "vast:%").is("gpu_rental_id", null)
      .order("completed_at", { ascending: false }).limit(20);
    if (error) throw error;
    cached = { until: Date.now() + 60000, median: medianRenderSeconds(data.map(row => ({
      ...row, progress: { started_at: row.started_at },
    }))) };
  }
  if (!cached.median) return null;
  const { data, error } = await admin.from("comfyTR_render_jobs")
    .select("runpod_job_id,progress->>started_at")
    .in("status", ["queued", "running"]).like("runpod_job_id", "vast:%")
    .or("gpu_rental_id.is.null,gpu_upgrade_pending.eq.true")
    .not("shared_admitted_at", "is", null).limit(1).maybeSingle();
  if (error || !data) return null;
  const preparing = /^vast:(waiting|dispatching):/.test(data.runpod_job_id);
  return queueTiming(ahead, cached.median, preparing ? undefined : data.started_at);
}

export async function vastQueueTurn(jobId: string) {
  const { data, error } = await adminClient()
    .rpc("comfyTR_shared_gpu_turn", { job_uuid: jobId })
    .single();
  if (error) throw error;
  const row = data as {
    admitted: boolean;
    jobs_ahead: number | null;
    wait_seconds: number | null;
  };
  // A timing lookup must never prevent admission or interrupt the queue.
  const estimate = row.jobs_ahead && row.jobs_ahead > 0
    ? await estimateWait(row.jobs_ahead).catch(() => null) : null;
  return {
    turn: row.admitted,
    position: row.jobs_ahead === null ? null : row.jobs_ahead + 1,
    ahead: row.jobs_ahead,
    waitSeconds: estimate ? estimate.seconds : row.wait_seconds,
    afterSetup: estimate?.afterSetup ?? false,
    overrun: estimate?.overrun ?? false,
  };
}
