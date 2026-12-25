const SUBMISSION_TIMEOUT_MS = 10 * 60_000;
const POLLING_TIMEOUT_MS = 60 * 60_000;
export const MOTION_WORKER_FAILURE = "Motion worker unavailable:";
export const MOTION_WORKER_RETRY = "Video creation stopped before the worker could finish. Please try creating the video again. Your plan and generated source are saved.";

export function abandonedMotionRender(row: {
  status: string; created_at: string; worker_job_id: string | null;
}, now = Date.now(), pollingFailed = false): string | null {
  if (!["queued", "rendering"].includes(row.status)) return null;
  const age = now - Date.parse(row.created_at);
  if (!Number.isFinite(age) || age < 0) return null;
  if (!row.worker_job_id && age >= SUBMISSION_TIMEOUT_MS)
    return MOTION_WORKER_FAILURE + " submission never received a worker job ID.";
  if (row.worker_job_id && pollingFailed && age >= POLLING_TIMEOUT_MS)
    return MOTION_WORKER_FAILURE + " status could not be retrieved within one hour.";
  return null;
}
