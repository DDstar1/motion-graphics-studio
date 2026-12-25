export const STOP_CONFIRM_MS = 120_000;
export const MAX_RENDER_MS = 90 * 60_000;
const deadlines: Record<string, number> = { starting: 15, loading: 25, sampling: 10, finishing: 20, saving: 15 };
export function vastFailureReason(job: { updated_at?: string | null; heartbeat_at?: string | null; progress?: { stage?: string; updated_at?: string } | null }, assignedAt: string | undefined, stoppedSince: string | undefined, stopped: boolean, now = Date.now()) {
  const progressAt = Date.parse(job.progress?.updated_at ?? job.updated_at ?? "");
  const heartbeatAt = Date.parse(job.heartbeat_at ?? "");
  const liveAt = Math.max(progressAt, Number.isFinite(heartbeatAt) ? heartbeatAt : 0);
  if (assignedAt && now - Date.parse(assignedAt) >= MAX_RENDER_MS) return "render_deadline";
  if (stopped && stoppedSince && now - Date.parse(stoppedSince) >= STOP_CONFIRM_MS && now - liveAt >= STOP_CONFIRM_MS) return "worker_stopped";
  // Heartbeat loss is independent of the stage allowance. Loading can be slow
  // while alive, but its longer deadline must not hide a dead render process.
  if (Number.isFinite(liveAt) && now - liveAt >= 10 * 60_000) return "heartbeat_lost";
  const deadline = (deadlines[job.progress?.stage ?? "starting"] ?? 15) * 60_000;
  if (Number.isFinite(progressAt) && now - progressAt >= deadline)
    return now - liveAt >= 10 * 60_000 ? "heartbeat_lost" : "stage_stalled";
  return null;
}
