/** Supabase/PostgREST errors are plain objects, not JavaScript Error instances. */
export function errorMessage(error: unknown, fallback: string): string {
  const raw = rawMessage(error);
  if (raw !== null && isPermissionError(error, raw)) {
    // Either the browser's sign-in went stale, or a migration forgot a column
    // grant. Both look the same here, so do not claim the session expired.
    // Keep the raw Postgres error in the console for debugging.
    console.error("[Weavemotion] Database permission error (stale sign-in or missing grant):", error);
    return "This change could not be saved. Refresh the page and sign in again if asked. If it keeps happening, contact support, because the problem is on our side.";
  }
  return raw ?? fallback;
}

function rawMessage(error: unknown): string | null {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && error.message.trim())
    return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return null;
}

/**
 * Postgres SQLSTATE 42501 ("insufficient_privilege"), surfaced by PostgREST as
 * "permission denied for table/relation/column/function/sequence ...". It means
 * the request ran as the unauthenticated `anon` role, or the signed-in role
 * lacks a grant on a column the page writes (merge_clip_numbers, 2026-12-15).
 */
function isPermissionError(error: unknown, message: string): boolean {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code ?? "")
    : "";
  if (code === "42501") return true;
  return /^permission denied for (table|relation|column|function|sequence)\b/i.test(message);
}
