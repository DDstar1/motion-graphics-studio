/**
 * Worker callback failures: keep the real cause and choose a status the worker
 * can act on. Workers retry 408/429/5xx with the same signed payload (the
 * completion RPC is transactional and idempotent), but treat other 4xx as final.
 *
 * Supabase returns database errors as plain objects, not Error instances, so
 * `error instanceof Error` alone hides the database message.
 */
export type CallbackError = { status: number; message: string; code?: string };

function fields(error: unknown) {
  if (error instanceof Error) {
    const issues = (error as { issues?: unknown }).issues;
    return { message: error.message, code: (error as { code?: unknown }).code, name: error.name, issues };
  }
  if (error && typeof error === "object") {
    const value = error as { message?: unknown; code?: unknown };
    return { message: value.message, code: value.code, name: undefined, issues: undefined };
  }
  return { message: typeof error === "string" ? error : undefined, code: undefined, name: undefined, issues: undefined };
}

export function classifyCallbackError(error: unknown, fallback: string): CallbackError {
  const { message: rawMessage, code: rawCode, name, issues } = fields(error);
  const message = typeof rawMessage === "string" && rawMessage.trim() ? rawMessage.trim().slice(0, 500) : fallback;
  const code = typeof rawCode === "string" && rawCode ? rawCode : undefined;
  const result = (status: number) => ({ status, message, ...(code ? { code } : {}) });
  // Malformed callback bodies never become valid by retrying.
  if (name === "ZodError" || Array.isArray(issues) || error instanceof SyntaxError) return result(400);
  // Superseded attempts and jobs that already ended are final, not transient.
  if (/^STALE_/.test(message) || code === "P0001") return result(409);
  // Postgres data, integrity and schema errors are real defects; retrying the same payload repeats them.
  if (code && /^(22|23|42)/.test(code)) return result(400);
  // Everything else (network, timeouts, deadlocks, lock waits, PostgREST/connection
  // outages, unexpected failures) may succeed on the worker's next attempt.
  return result(503);
}

/** Log the real cause server-side and answer with a retry-aware status. */
export function callbackErrorResponse(route: string, error: unknown, fallback: string, context: Record<string, unknown> = {}) {
  const classified = classifyCallbackError(error, fallback);
  console.error(`[Weavemotion] ${route} callback failed`, JSON.stringify({ ...context, ...classified }));
  return Response.json({ error: classified.message, ...(classified.code ? { code: classified.code } : {}) },
    { status: classified.status });
}
