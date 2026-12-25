/**
 * Master switch for the shared Supabase debug log (`comfyTR_debug_logs`).
 *
 * true  → browser, server and GPU-worker diagnostics are written to the table.
 * false → nothing is written to the table (console/server logs still print),
 *         and workers are not given the log address with new jobs.
 *
 * Used by `lib/debug-log.ts` (browser) and `lib/server/debug-log.ts` (server).
 * Change it here and redeploy.
 */
export const DEBUG_LOG_TO_SUPABASE = true;
