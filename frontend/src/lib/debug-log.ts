// Browser-side diagnostics: logs to the console and, when DEBUG_LOG_TO_SUPABASE
// (lib/debug-log-config.ts) is on, to the shared insert-only debug log table.

import { DEBUG_LOG_TO_SUPABASE } from "./debug-log-config";

const TABLE = "comfyTR_debug_logs";

function serializable(value: unknown): unknown {
  if (value instanceof Error) return { name: value.name, message: value.message };
  return value;
}

export function toolDebug(tool: string, level: "info" | "warn" | "error", event: string, ...details: unknown[]) {
  const print = level === "error" ? console.error : level === "warn" ? console.warn : console.info;
  print(`[${tool}] ${event}`, ...details);

  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!DEBUG_LOG_TO_SUPABASE || !base || !key || typeof window === "undefined") return;
  const jobId = details.find((d): d is string => typeof d === "string" && /^[0-9a-f-]{36}$/i.test(d));
  let data: unknown;
  try { data = JSON.parse(JSON.stringify(details.map(serializable))); } catch { data = String(details); }
  void fetch(`${base.replace(/\/+$/, "")}/rest/v1/${TABLE}`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({
      source: `browser:${tool}`, event, level, job_id: jobId ?? null,
      data: { details: data, path: window.location.pathname },
    }),
    keepalive: true,
  }).catch(() => {});
}
