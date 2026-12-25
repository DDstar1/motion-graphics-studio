import "server-only";

/**
 * Standalone tool-job dispatch for Enhance and Describe workers.
 *
 * These workers are standalone containers on Vast (not ComfyUI). The app
 * rents the machine directly and submits jobs over authenticated HTTPS (see
 * tool-direct-worker.ts). Status updates come back via callback POSTs from
 * the worker to /api/tool-jobs/[id]/callback.
 *
 * This module is intentionally separate from vast-render.ts /
 * vast-dispatch.ts so ComfyUI dispatch never accidentally picks up
 * tool jobs.
 */

import { coalescedRead } from "../coalesced-read.ts";
import { startupProgress } from "../startup-progress.ts";
import { fetchStartupLog } from "../startup-log-fetch.ts";
import { imageLayerSizes } from "./image-layer-sizes.ts";
import { clipweaveWorkerRequest } from "../clipweave-worker-client.ts";
import { debugLogSink, toolLog } from "./tool-job-log.ts";
import { polledToolInstances, routeToolDirectWorker, sweepToolDirectWorkers } from "./tool-direct-worker.ts";

export { toolLog };

const VAST_API = "https://console.vast.ai/api/v0";

function errText(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

/** Payload summary safe for logs (signed URLs reduced to their path). */
function payloadSummary(payload: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (typeof v === "string" && /^https?:\/\//.test(v)) {
      try { out[k] = new URL(v).host + new URL(v).pathname; } catch { out[k] = "<url>"; }
    } else out[k] = v;
  }
  return out;
}

export type ToolRenderProfile = "video_enhance" | "describe";

type ToolProfileConfig = {
  profile: ToolRenderProfile;
  endpointId: number;
  endpointName: string;
  maxWorkers: number;
  workerLabelPrefix: string;
};

const PROFILE_ENV: Record<ToolRenderProfile, {
  endpointVar: string;
  nameVar: string;
  defaultName: string;
  maxWorkersVar: string;
}> = {
  video_enhance: {
    endpointVar: "VAST_VIDEO_ENHANCE_ENDPOINT_ID",
    nameVar: "VAST_VIDEO_ENHANCE_ENDPOINT_NAME",
    defaultName: "clipweave-video-enhance",
    maxWorkersVar: "VAST_VIDEO_ENHANCE_MAX_WORKERS",
  },
  describe: {
    endpointVar: "VAST_DESCRIBE_ENDPOINT_ID",
    nameVar: "VAST_DESCRIBE_ENDPOINT_NAME",
    defaultName: "clipweave-describe",
    maxWorkersVar: "VAST_DESCRIBE_MAX_WORKERS",
  },
};

// When a tool-specific endpoint isn't configured, fall back to the unified
// tools worker that runs on the repurposed BF16 endpoint.
const UNIFIED_FALLBACK = {
  endpointVar: "VAST_TOOLS_ENDPOINT_ID",
  nameVar: "VAST_TOOLS_ENDPOINT_NAME",
  defaultName: "clipweave-tools",
  maxWorkersVar: "VAST_TOOLS_MAX_WORKERS",
} as const;

function accountKey() {
  const key = process.env.VASTAI_API_KEY?.trim();
  if (!key) throw new Error("Vast is not configured on this deployment.");
  return key;
}

async function vastJsonRequest(url: string, key: string, body?: unknown, timeoutMs = 15000, method?: string): Promise<Record<string, unknown>> {
  const requestMethod = method ?? (body === undefined ? "GET" : "POST");
  const response = await fetch(url, {
    method: requestMethod,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(`Vast API ${response.status}: ${JSON.stringify(data).slice(0, 200)}`);
  return data;
}

function toolProfileConfig(profile: ToolRenderProfile): ToolProfileConfig {
  const cfg = PROFILE_ENV[profile];
  let endpointId = Number(process.env[cfg.endpointVar]);
  let endpointName = (process.env[cfg.nameVar] ?? "").trim();
  let maxWorkersVar = cfg.maxWorkersVar;

  // Fall back to the unified tools endpoint (repurposed BF16 worker).
  if (!Number.isInteger(endpointId) || endpointId <= 0 || !endpointName) {
    endpointId = Number(process.env[UNIFIED_FALLBACK.endpointVar]);
    endpointName = (process.env[UNIFIED_FALLBACK.nameVar] ?? UNIFIED_FALLBACK.defaultName).trim();
    maxWorkersVar = UNIFIED_FALLBACK.maxWorkersVar;
  }

  if (!Number.isInteger(endpointId) || endpointId <= 0 || !endpointName) {
    toolLog("config_missing", { profile, endpointId, endpointName, checked: [cfg.endpointVar, UNIFIED_FALLBACK.endpointVar] });
    throw new Error(`${profile} tool is not configured on this deployment.`);
  }
  const maxWorkers = Math.max(
    1,
    Math.floor(Number(process.env[maxWorkersVar] ?? 1)) || 1,
  );
  return { profile, endpointId, endpointName, maxWorkers, workerLabelPrefix: `${endpointName}:${endpointId}:` };
}

export function isToolProfileConfigured(profile: ToolRenderProfile): boolean {
  try {
    toolProfileConfig(profile);
    return true;
  } catch {
    return false;
  }
}

export function toolProfileWorkerLimit(profile: ToolRenderProfile): number {
  return toolProfileConfig(profile).maxWorkers;
}

// ---------------------------------------------------------------------------
// Job dispatch — direct rental (lib/server/tool-direct-worker.ts)
//
// The app rents the worker machine itself and submits over authenticated
// HTTPS. The worker accepts at once (202) and reports progress, completion
// and failure through /api/tool-jobs/[id]/callback.
// ---------------------------------------------------------------------------

type ToolJobPayload = {
  job_id: string;
  source_url: string;
  callback_url: string;
  upload_url?: string;         // video_enhance only
  start_seconds?: number;
  duration_seconds?: number;
  target_short_edge?: number;  // video_enhance only
};

export type ToolRouteResult = {
  success: boolean;
  /** "direct:<instance id>" once submitted, "vast:booting" while waiting. */
  request_id?: string;
  /** Kept for stored-metadata compatibility; unused by direct rental. */
  route_request_idx?: number;
  /** Why the job is still waiting (worker_starting, no_gpu, ...). */
  waiting?: string;
  error?: string;
};

/** Worker-side tool names registered in workers/unified/vast_handler.py. */
const WORKER_TOOL_KIND: Record<ToolRenderProfile, string> = {
  describe: "describe",
  video_enhance: "video-enhance",
};

async function routeAndSubmit(cfg: ToolProfileConfig, payload: ToolJobPayload): Promise<ToolRouteResult> {
  const jobId = payload.job_id;
  const needsSectionSupport = cfg.profile === "video_enhance" || (payload.duration_seconds ?? 0) > 300;
  const route = await routeToolDirectWorker(cfg, jobId, needsSectionSupport);
  if (!route.ready) return { success: true, request_id: "vast:booting", waiting: route.diagnostic };
  try {
    await clipweaveWorkerRequest(`${route.directUrl}/clipweave/process`, {
      ...payload, tool_kind: WORKER_TOOL_KIND[cfg.profile], log_sink: debugLogSink(),
    });
  } catch (err) {
    // Busy or still starting: try again on the next poll. The worker treats a
    // repeated job_id as already accepted, so a lost reply cannot run it twice.
    toolLog("worker_submit_deferred", { jobId, profile: cfg.profile, instanceId: route.instanceId, error: errText(err) }, "warn");
    return { success: true, request_id: "vast:booting", waiting: "worker_busy" };
  }
  toolLog("worker_submitted", { jobId, profile: cfg.profile, instanceId: route.instanceId });
  return { success: true, request_id: `direct:${route.instanceId}` };
}

export async function dispatchToolJob(
  profile: ToolRenderProfile,
  payload: ToolJobPayload,
): Promise<ToolRouteResult> {
  const cfg = toolProfileConfig(profile);
  const jobId = payload.job_id;
  toolLog("dispatch_start", {
    jobId, profile, endpointId: cfg.endpointId, maxWorkers: cfg.maxWorkers, payload: payloadSummary(payload),
  });
  try {
    const result = await routeAndSubmit(cfg, payload);
    toolLog("dispatch_result", { jobId, profile, result });
    return result;
  } catch (err) {
    // Instance listing can be throttled before submission. Let the existing
    // bounded boot queue retry the same job, without replaying a rental.
    if (err instanceof Error && err.message === "Vast storage request failed (429)") {
      toolLog("instance_list_throttled", { jobId, profile }, "warn");
      return { success: true, request_id: "vast:booting", waiting: "provider_rate_limit" };
    }
    toolLog("dispatch_failed", { jobId, profile, error: errText(err) }, "error");
    return { success: false, error: errText(err) };
  }
}

// ---------------------------------------------------------------------------
// Re-dispatch — called from the status poll while a job waits for a worker
// ---------------------------------------------------------------------------

/**
 * Returns a submitted result, `{ success: true, request_id: "vast:booting" }`
 * while still waiting, or null after a transient error.
 */
export async function redispatchToolJobIfReady(
  profile: ToolRenderProfile,
  payload: ToolJobPayload,
): Promise<ToolRouteResult | null> {
  const cfg = toolProfileConfig(profile);
  const jobId = payload.job_id;
  try {
    const result = await routeAndSubmit(cfg, payload);
    if (result.request_id !== "vast:booting") toolLog("redispatch_submitted", { jobId, profile, result });
    return result;
  } catch (err) {
    toolLog("redispatch_error", { jobId, profile, error: errText(err) }, "warn");
    return null;
  }
}

/** Destroys idle, stopped and never-ready tool workers (cron + status polls). */
export async function sweepToolWorkers() {
  for (const profile of ["describe", "video_enhance"] as const) {
    if (!isToolProfileConfigured(profile)) continue;
    // Both profiles share the unified worker pool; sweeping one covers both.
    return sweepToolDirectWorkers(toolProfileConfig(profile));
  }
  return {};
}

// ---------------------------------------------------------------------------
// Job status — called by the callback route when the worker reports back
// ---------------------------------------------------------------------------

export type ToolJobCallback = {
  job_id: string;
  status: "downloading" | "processing" | "uploading" | "completed" | "failed";
  progress?: number;
  stage?: string;
  error?: string;
  // completed fields
  transcript?: string;
  description?: string;
  result_width?: number;
  result_height?: number;
  result_duration?: number;
  source_duration?: number;
};

// ---------------------------------------------------------------------------
// Boot progress — fetch Vast instance logs and parse startup events
// ---------------------------------------------------------------------------

type BootProgress = {
  stage: string; progress: number | null;
  model_index?: number; model_total?: number; image_layer?: string; runtime_phase?: string;
};

/** Fresh Vast log reads at most this often; status polls in between reuse it. */
const BOOT_PROGRESS_TTL_MS = process.env.NODE_TEST_CONTEXT ? 0 : 15_000;
let lastBoot: { instanceId: number; value: BootProgress | null } | null = null;

async function readBootProgress(profile: ToolRenderProfile): Promise<BootProgress | null> {
  const cfg = toolProfileConfig(profile);
  const booting = (await polledToolInstances(cfg)).find(w =>
    ["loading", "created", "running"].includes(String(w.actual_status)));
  if (!booting) return null;
  const instanceId = Number(booting.id);
  const state = String(booting.actual_status);
  try {
    const loading = state === "loading" || state === "created";
    const result = await vastJsonRequest(
      `${VAST_API}/instances/request_logs/${instanceId}/`,
      accountKey(), loading ? { tail: "500", daemon_logs: "true" } : { tail: "500" }, 10000, "PUT",
    );
    const logs = typeof result.result_url === "string" ? await fetchStartupLog(result.result_url) : null;
    if (!loading && logs) {
      const transfers = [...logs.matchAll(/OK from (?:R2|HF) — (\d+) MB in (\d+)s/g)];
      const seconds = transfers.reduce((sum, match) => sum + Number(match[2]), 0);
      if (seconds > 0) {
        const mib = transfers.reduce((sum, match) => sum + Number(match[1]), 0);
        toolLog("model_transfer", { instanceId, machineId: booting.machine_id,
          files: transfers.length, bytesPerSecond: Math.round(mib * 1024 * 1024 / seconds) });
      }
    }
    // Layer sizes turn the image pull into a whole-image percentage.
    const layerSizes = loading && logs ? await imageLayerSizes(typeof booting.image_uuid === "string" ? booting.image_uuid : null) : null;
    const parsed = logs ? startupProgress(logs, state, Date.now(), layerSizes) : null;
    // Vast sometimes hands back a log file that is still empty; keep this
    // machine's last progress instead of dropping the card to "Looking for a GPU".
    const previous = lastBoot?.instanceId === instanceId ? lastBoot.value : null;
    const value: BootProgress | null = parsed ? {
      stage: parsed.stage, progress: parsed.percent ?? null,
      ...(parsed.model_index ? { model_index: parsed.model_index, model_total: parsed.model_total } : {}),
      ...(parsed.image_layer ? { image_layer: parsed.image_layer } : {}),
      ...(parsed.runtime_phase ? { runtime_phase: parsed.runtime_phase } : {}),
    }
      : previous ?? (loading ? { stage: "image", progress: null } : null);
    lastBoot = { instanceId, value };
    return value;
  } catch (err) {
    // Rate limits or a log outage: keep showing the last progress for this machine.
    toolLog("boot_progress_failed", { profile, instanceId, error: errText(err) }, "warn");
    return lastBoot?.instanceId === instanceId ? lastBoot.value : null;
  }
}

const bootReads: Record<ToolRenderProfile, () => Promise<BootProgress | null>> = {
  video_enhance: coalescedRead(() => readBootProgress("video_enhance").catch(() => null), BOOT_PROGRESS_TTL_MS),
  describe: coalescedRead(() => readBootProgress("describe").catch(() => null), BOOT_PROGRESS_TTL_MS),
};

/**
 * Startup stage and percentage of the tool worker being prepared, parsed from
 * its Vast logs. Shared between polls so the account's Vast rate limit is not
 * spent on progress reads.
 */
export async function toolWorkerBootProgress(profile: ToolRenderProfile): Promise<BootProgress | null> {
  return bootReads[profile]();
}
