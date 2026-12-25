/** Policy for reloading an open page after a new Weavemotion deploy. */
export const VERSION_CHECK_MS = 2 * 60_000;
export const IDLE_BEFORE_RELOAD_MS = 2 * 60_000;

/** A newer deploy is live when both revisions are known and differ. */
export function newerVersionLive(loaded: string | null, live: string | null) {
  const known = (value: string | null) => Boolean(value && value !== "unknown");
  return known(loaded) && known(live) && loaded !== live;
}

/**
 * Reloading must not lose work: never while text is being typed or an upload or
 * save is still sending. A merge resumes after a reload, and renders run on the
 * server. Otherwise reload when the tab is in the background or the user is idle.
 */
export function reloadIsSafe(state: { hidden: boolean; idleMs: number; typing: boolean; pendingWrites: number }) {
  if (state.typing || state.pendingWrites > 0) return false;
  return state.hidden || state.idleMs >= IDLE_BEFORE_RELOAD_MS;
}
