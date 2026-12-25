import type { RenderProgress } from "./render-progress.ts";

export const VAST_QUEUE_TIMEOUT_MS = 60 * 60 * 1000;
export const VAST_CAPACITY_RECOVERY_MS = 5 * 60 * 1000;
export const VAST_STARTUP_TIMEOUT_MS = 90 * 60 * 1000;
// A provider-running container or a historical ready marker does not establish
// current startup. Only actual recent preparation evidence merits extra time.
export function hasRecentVastStartupProgress(progress: RenderProgress | null | undefined, now = Date.now()) {
  if (!progress?.startup_evidence || progress.stale) return false;
  // A worker that only just reported ready is still finishing startup: its
  // health server can refuse the first probes. A ready marker that has been
  // there for longer (its started_at is kept while the stage is unchanged) is
  // historical and earns no extra time.
  const handoff = progress.stage === "handoff";
  const age = now - Date.parse((handoff ? progress.started_at : progress.updated_at) ?? "");
  return (handoff || ["image", "runtime", "downloading", "booting"].includes(progress.stage)) &&
    Number.isFinite(age) && age >= 0 && age <= 10 * 60_000;
}
export function vastQueueAction(createdAt: string, recoveryAttempted: boolean, now = Date.now(), workerStarting = false) {
  const age = now - Date.parse(createdAt);
  if (age >= (workerStarting ? VAST_STARTUP_TIMEOUT_MS : VAST_QUEUE_TIMEOUT_MS)) return "timeout";
  if (age >= VAST_CAPACITY_RECOVERY_MS && !recoveryAttempted) return "recover";
  return "wait";
}
