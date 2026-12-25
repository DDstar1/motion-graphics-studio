import "server-only";

import { adminClient } from "./admin.ts";
import { DEBUG_LOG_TO_SUPABASE } from "../debug-log-config.ts";

/** Shared production debug log table (see supabase/README.md). */
export const DEBUG_LOG_TABLE = "comfyTR_debug_logs";

export type DebugLevel = "debug" | "info" | "warn" | "error";

const JOB_ID_KEYS = ["jobId", "job_id", "resultJobId", "id"] as const;
const URL_PATTERN = /https?:\/\/[^\s"']+/g;

/** Strip query strings (signatures, tokens) from any URLs inside a value. */
function scrub(value: unknown): unknown {
  if (typeof value === "string") return value.replace(URL_PATTERN, url => url.split("?")[0]);
  if (Array.isArray(value)) return value.map(scrub);
  if (value instanceof Error) return { name: value.name, message: scrub(value.message) };
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = /token|secret|password|api_?key|authorization|signature/i.test(k) ? "<redacted>" : scrub(v);
    }
    return out;
  }
  return value;
}

/**
 * Structured diagnostic log. Prints `[source] event {json}` to the server log
 * and, when DEBUG_LOG_TO_SUPABASE (lib/debug-log-config.ts) is on, inserts a
 * row into the shared debug log table. Callers can await the write when timing matters. URL query strings and
 * secret-looking keys are scrubbed.
 */
export function debugLog(source: string, event: string, fields: Record<string, unknown> = {}, level: DebugLevel = "info") {
  const clean = scrub(fields) as Record<string, unknown>;
  const line = `[${source}] ${event} ${JSON.stringify(clean)}`;
  if (level === "error") console.error(line); else if (level === "warn") console.warn(line); else console.log(line);
  if (!DEBUG_LOG_TO_SUPABASE) return;
  const jobKey = JOB_ID_KEYS.find(k => typeof clean[k] === "string");
  try {
    return adminClient().from(DEBUG_LOG_TABLE).insert({
      source: `server:${source}`.slice(0, 100),
      event: event.slice(0, 200),
      level,
      job_id: jobKey ? String(clean[jobKey]).slice(0, 100) : null,
      data: JSON.parse(JSON.stringify(clean)),
    }).then(({ error }) => {
      if (error) console.warn(`[debug-log] sink_failed ${error.message}`);
    }, () => { console.warn("[debug-log] sink_failed"); });
  } catch (err) {
    console.warn(`[debug-log] sink_failed ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Public insert endpoint for the debug log table, handed to workers in the
 * job payload so they can log without their own configuration. Uses the
 * publishable key (already public in the browser bundle); the table only
 * accepts inserts from it.
 */
export function debugLogSink(): { url: string; key: string } | undefined {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!DEBUG_LOG_TO_SUPABASE || !base || !key) return undefined;
  return { url: `${base.replace(/\/+$/, "")}/rest/v1/${DEBUG_LOG_TABLE}`, key };
}

/**
 * Run a route handler and log the call: chosen request fields, HTTP status,
 * duration and any error/status from the JSON response (never full bodies).
 * With `onlyFailures`, successful calls are not logged (for polled routes).
 */
export async function logRouteCall(
  source: string, event: string, request: Request,
  handler: (request: Request) => Promise<Response>,
  pick: (body: Record<string, unknown>, request: Request) => Record<string, unknown>,
  options: { onlyFailures?: boolean } = {},
): Promise<Response> {
  const started = Date.now();
  const body = request.method === "GET" ? {} : await request.clone().json().catch(() => ({}));
  let response: Response;
  try {
    response = await handler(request);
  } catch (error) {
    debugLog(source, `${event}_threw`, { ...pick(body ?? {}, request), error: error instanceof Error ? error.message : String(error) }, "error");
    throw error;
  }
  if (options.onlyFailures && response.status < 400) return response;
  const out = await response.clone().json().catch(() => null) as Record<string, unknown> | null;
  const job = out?.job && typeof out.job === "object" ? out.job as Record<string, unknown> : null;
  debugLog(source, event, {
    ...pick(body && typeof body === "object" ? body as Record<string, unknown> : {}, request),
    httpStatus: response.status, ms: Date.now() - started,
    ...(out ? { error: out.error ?? null, resultStatus: out.status ?? job?.status ?? null, resultJobId: out.jobId ?? job?.id ?? null } : {}),
  }, response.status >= 500 ? "error" : response.status >= 400 ? "warn" : "info");
  return response;
}
