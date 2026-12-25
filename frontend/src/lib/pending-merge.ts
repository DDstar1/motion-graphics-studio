// Remembers, for this browser tab only, that a project's merge still has to be
// downloaded. It survives leaving the project and refreshing the page. Whoever
// claims it delivers the file, so a resumed merge is never downloaded twice.
export const PENDING_MERGE_MAX_AGE_MS = 30 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const keyFor = (projectId: string) => `weavemotion:pending-merge:${projectId}`;

function tabStore(): Store | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}

export function rememberPendingMerge(projectId: string, now = Date.now(), store = tabStore()) {
  try { store?.setItem(keyFor(projectId), String(now)); } catch { /* Storage is full or blocked. */ }
}

export function forgetPendingMerge(projectId: string, store = tabStore()) {
  try { store?.removeItem(keyFor(projectId)); } catch { /* Nothing was stored. */ }
}

export function hasPendingMerge(projectId: string, now = Date.now(), store = tabStore()) {
  try {
    const started = Number(store?.getItem(keyFor(projectId)));
    return started > 0 && now - started < PENDING_MERGE_MAX_AGE_MS;
  } catch { return false; }
}

/** True for the one caller that should download. Blocked storage never stops a download. */
export function claimPendingMerge(projectId: string, store = tabStore()) {
  if (!store) return true;
  try {
    const key = keyFor(projectId), found = store.getItem(key) !== null;
    store.removeItem(key);
    return found;
  } catch { return true; }
}
