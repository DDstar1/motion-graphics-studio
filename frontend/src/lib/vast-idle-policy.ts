// Creator policy: retain a rendered GPU warm for 10 minutes after its last job.
// Preparation-only wakes still sleep immediately once authenticated idle-ready.
export const VAST_RENDER_IDLE_MS = 10 * 60_000;

export function renderedWorkerStillWarm(lastActivity: string | null | undefined, now: number) {
  const at = Date.parse(lastActivity ?? "");
  return Number.isFinite(at) && now - at < VAST_RENDER_IDLE_MS;
}
