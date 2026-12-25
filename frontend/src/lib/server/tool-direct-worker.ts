import "server-only";

/**
 * Direct rental for the Describe/Enhance tool worker.
 *
 * Like the video render pool, the app searches the Vast market itself, rents
 * one machine through `asks/`, checks the worker over authenticated HTTPS
 * (port 18290, same secret/certificate as the render worker) and submits jobs
 * to it directly. Vast's serverless autoscaler is no longer involved: it
 * silently excluded the machines the app picked and could not start the tool
 * image at all.
 *
 * Workers are destroyed when idle (TOOL_IDLE_SHUTDOWN_MS) or when they never
 * become ready (TOOL_BOOT_LIMIT_MS); see sweepToolDirectWorkers, which runs from
 * /api/cron/tool-workers and from job status polls.
 */

import { observeStartup, workerQualityFilters, type StartupObservation } from "../vast-startup-policy.ts";
import { fetchStartupLog } from "../startup-log-fetch.ts";
import { adminClient } from "@/lib/server/admin";
import { clipweaveWorkerRequest } from "../clipweave-worker-client.ts";
import { readVastOwnedInstances } from "./vast-model-volumes.ts";
import { managedTemplateEnvironment } from "./vast-managed-volume-worker.ts";
import { toolLog } from "./tool-job-log.ts";
import { coalescedRead } from "../coalesced-read.ts";

type Row = Record<string, unknown>;

/** Owner decision 2026-12-08: 16 GB+ GPUs, at most $0.35/h (first set at $0.25). */
export const TOOL_MAX_DOLLARS_PER_HOUR = 0.35;
export const TOOL_MIN_GPU_RAM_GB = 16;
/** Image (~12 GB) + Qwen3-VL 8B, Whisper large-v3 and SeedVR2 3B weights. */
export const TOOL_DISK_GB = 60;
export const TOOL_IDLE_SHUTDOWN_MS = 10 * 60_000;
/** Image pull + model download on a cold machine; past this it is abandoned. */
export const TOOL_BOOT_LIMIT_MS = 45 * 60_000;
/** A machine whose worker failed to start is skipped for this long. */
export const TOOL_FAILED_MACHINE_MS = 24 * 60 * 60_000;
/** Vast's own autoscaler excluded these; network to R2/Hugging Face is also unreliable there. */
const EXCLUDED_COUNTRIES = ["CN"];

const API = "https://console.vast.ai/api/v0/";
const TABLE = "comfyTR_tool_worker_allocation";
const POOL = "tools";
const DIRECT_PORT = "18290/tcp";

export type ToolDirectConfig = { endpointId: number; workerLabelPrefix: string; maxWorkers: number };
export type ToolDirectRoute =
  | { ready: true; directUrl: string; instanceId: number }
  | { ready: false; diagnostic: "worker_starting" | "worker_busy" | "no_gpu" | "allocation_in_progress" | "allocation_failed" };

async function vast(path: string, method = "GET", body?: unknown): Promise<Row> {
  const key = process.env.VASTAI_API_KEY?.trim();
  if (!key) throw new Error("Vast is not configured on this deployment.");
  const response = await fetch(API + path, {
    method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store", signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({})) as Row;
  if (!response.ok || data.success === false && !(path.startsWith("asks/") && Number(data.new_contract) > 0))
    throw new Error(`Vast ${method} ${path.split("?")[0]} failed (${response.status}): ${JSON.stringify(data).slice(0, 200)}`);
  return data;
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

// Vast encodes SM 8.6 as 860 and SM 12.0 as 1200. Only admit known
// architectures for the x86 CUDA wheels in the unified tool image.
const LEGACY_TOOL_ARCHES = [800, 860, 890, 900];
const TOOL_ARCHES = [...LEGACY_TOOL_ARCHES, 1200];

export function toolGpuCompatible(instance: Row, health: ToolWorkerHealth | null) {
  return health?.cuda_verified === true || LEGACY_TOOL_ARCHES.includes(Number(instance.compute_cap));
}

/** Market search for a tool machine. Units follow Vast's search API (MB for RAM). */
export function toolOfferQuery() {
  return {
    rentable: { eq: true }, rented: { eq: false }, external: { eq: false }, num_gpus: { eq: 1 },
    gpu_ram: { gte: TOOL_MIN_GPU_RAM_GB * 1000 }, cpu_ram: { gte: 32000 },
    dph_total: { lte: TOOL_MAX_DOLLARS_PER_HOUR }, ...workerQualityFilters(),
    cuda_max_good: { gte: 12.8 }, compute_cap: { in: TOOL_ARCHES }, total_flops: { gte: 30 },
    disk_space: { gte: TOOL_DISK_GB },
    geolocation: { notin: EXCLUDED_COUNTRIES },
    type: "on-demand", allocated_storage: TOOL_DISK_GB, order: [["dph_total", "asc"]], limit: 50,
  };
}

function countryCode(geolocation: unknown) {
  return String(geolocation ?? "").split(",").pop()?.trim().toUpperCase() ?? "";
}

type ToolHost = { machineId: number; instanceId: number; startupMs: number };
/** Prefer machines with a completed job, then verified hosts, then lower prices. */
export function chooseToolOffer(offers: Row[], failedMachines: ReadonlySet<number>, proven = new Map<number, number>()) {
  const verified = (o: Row) => Number(o.verified === true || o.verification === "verified");
  return offers
    .filter(o => Number(o.cuda_max_good) >= 12.8 && TOOL_ARCHES.includes(Number(o.compute_cap)) &&
      Number(o.id) > 0 && Number(o.machine_id) > 0 && !failedMachines.has(Number(o.machine_id)) &&
      Number(o.dph_total) > 0 && Number(o.dph_total) <= TOOL_MAX_DOLLARS_PER_HOUR &&
      Number(o.gpu_ram) >= TOOL_MIN_GPU_RAM_GB * 1000 * 0.95 && !EXCLUDED_COUNTRIES.includes(countryCode(o.geolocation)))
    .sort((a, b) => {
      const first = proven.get(Number(a.machine_id)), second = proven.get(Number(b.machine_id));
      return Number(second !== undefined) - Number(first !== undefined) || verified(b) - verified(a) ||
        (first !== undefined && second !== undefined ? first - second : 0) ||
        Number(a.dph_total) - Number(b.dph_total);
    })[0];
}

export type ToolWorkerHealth = { protocol?: unknown; section_support?: boolean; cuda_verified?: boolean; ready?: unknown; busy?: unknown; idle_seconds?: unknown; startup_failed?: unknown };

/** What the sweeper should do with one tool instance. */
export function toolWorkerSweepAction(instance: Row, health: ToolWorkerHealth | null, now = Date.now()):
  "keep" | "destroy_stopped" | "destroy_idle" | "destroy_startup_failed" | "destroy_boot_timeout" {
  const status = String(instance.actual_status ?? "");
  if (["exited", "stopped", "offline", "error"].includes(status) || instance.intended_status === "stopped") return "destroy_stopped";
  if (health?.startup_failed === true) return "destroy_startup_failed";
  if (health?.ready === true) {
    return health.busy !== true && Number(health.idle_seconds) * 1000 >= TOOL_IDLE_SHUTDOWN_MS ? "destroy_idle" : "keep";
  }
  const started = Number(instance.start_date) * 1000;
  return Number.isFinite(started) && started > 0 && now - started > TOOL_BOOT_LIMIT_MS ? "destroy_boot_timeout" : "keep";
}

function directUrl(instance: Row) {
  const ports = instance.ports as Record<string, { HostPort?: string }[]> | undefined;
  const port = ports?.[DIRECT_PORT]?.[0]?.HostPort;
  return port && instance.public_ipaddr ? `https://${instance.public_ipaddr}:${port}` : null;
}

async function workerHealth(instance: Row): Promise<ToolWorkerHealth | null> {
  const url = directUrl(instance);
  if (instance.actual_status !== "running" || !url) return null;
  try {
    const health = await clipweaveWorkerRequest(`${url}/clipweave/health`) as ToolWorkerHealth;
    return health.protocol === "tools-1" ? health : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Inventory, lease and failure memory
// ---------------------------------------------------------------------------

/**
 * Status polls run every 3 s per open job card, and Vast allows about ten API
 * calls per short window for the whole account (render pool included). Polls
 * share one instance listing for this long; allocation and the sweep still
 * read fresh.
 */
const POLL_INSTANCE_TTL_MS = process.env.NODE_TEST_CONTEXT ? 0 : 10_000;
const polledInstances = coalescedRead(readVastOwnedInstances, POLL_INSTANCE_TTL_MS);

async function toolInstances(cfg: ToolDirectConfig, fresh = true) {
  const prefix = cfg.workerLabelPrefix + "direct:";
  return (await (fresh ? readVastOwnedInstances() : polledInstances()))
    .filter(i => String(i.label ?? "").startsWith(prefix));
}

/** This pool's instances from the shared poll listing (boot progress). */
export function polledToolInstances(cfg: ToolDirectConfig) {
  return toolInstances(cfg, false);
}

type PoolState = {
  revision?: string;
  failedMachines?: { machineId: number; reason: string; at: number; instanceId: number }[];
  readyHosts?: ToolHost[];
  pulls?: Record<string, StartupObservation>;
};

function failedMachines(state: PoolState, now = Date.now()) {
  return (state.failedMachines ?? []).filter(item => item.at > now - TOOL_FAILED_MACHINE_MS);
}

// A poll and the two-minute sweep can both observe the same worker.
async function updatePool(change: (state: PoolState) => boolean) {
  const admin = adminClient();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await admin.from(TABLE).select("state").eq("pool", POOL).single();
    if (error) throw error;
    const previous = data.state.revision;
    if (!change(data.state)) return false;
    data.state.revision = crypto.randomUUID();
    const write = admin.from(TABLE).update({ state: data.state }).eq("pool", POOL);
    const guarded = previous ? write.eq("state->>revision", previous) : write.is("state->>revision", null);
    const saved = await guarded.select("pool").maybeSingle();
    if (saved.error) throw saved.error;
    if (saved.data) return true;
  }
  throw new Error("Tool worker history changed. Retry on the next poll.");
}

async function completedHosts(state: PoolState) {
  const hosts = state.readyHosts ?? [];
  const proven = new Map<number, number>();
  if (!hosts.length) return proven;
  const jobs = await adminClient().from("comfyTR_tool_jobs").select("vast_request_id")
    .eq("status", "completed").in("vast_request_id", hosts.map(h => `direct:${h.instanceId}`));
  const completed = new Set(jobs.data?.map(job => job.vast_request_id));
  for (const host of hosts) {
    if (completed.has(`direct:${host.instanceId}`)) proven.set(host.machineId, host.startupMs);
  }
  return proven;
}

async function rememberReady(instance: Row) {
  const instanceId = Number(instance.id), machineId = Number(instance.machine_id);
  const startupMs = Date.now() - Number(instance.start_date) * 1000;
  if (!(instanceId > 0 && machineId > 0 && startupMs > 0 && startupMs <= TOOL_BOOT_LIMIT_MS)) return;
  await updatePool(state => {
    if (state.readyHosts?.some(host => host.instanceId === instanceId)) return false;
    state.readyHosts = [...(state.readyHosts ?? []), { instanceId, machineId, startupMs }].slice(-100);
    if (state.pulls) delete state.pulls[String(instanceId)];
    return true;
  });
}

async function destroyInstance(instance: Row, reason: string) {
  const id = Number(instance.id);
  toolLog("direct_worker_destroy", { instanceId: id, machineId: instance.machine_id ?? null, reason,
    status: instance.actual_status ?? null }, reason === "idle" ? "info" : "warn");
  if (["startup_failed", "boot_timeout", "image_stalled"].includes(reason)) {
    await updatePool(state => {
      const recent = failedMachines(state);
      if (recent.some(item => item.instanceId === id)) return false;
      recent.push({ instanceId: id, machineId: Number(instance.machine_id), reason, at: Date.now() });
      state.failedMachines = recent.slice(-50);
      if (state.pulls) delete state.pulls[String(id)];
      return true;
    });
  }
  await vast(`instances/${id}/`, "DELETE");
}

// ---------------------------------------------------------------------------
// Template (image + secret/TLS environment) from the tool worker group
// ---------------------------------------------------------------------------

let templateCache: { at: number; image: string; env: Record<string, string> } | null = null;

async function toolTemplate(cfg: ToolDirectConfig) {
  if (templateCache && Date.now() - templateCache.at < 10 * 60_000) return templateCache;
  const groups = (await vast("autojobs/")).results as Row[] | undefined;
  const group = groups?.find(g => Number(g.endpoint_id) === cfg.endpointId);
  if (!group || typeof group.template_hash !== "string") throw new Error("Tool worker template not found.");
  const params = new URLSearchParams({ select_filters: JSON.stringify({ hash_id: { eq: group.template_hash } }) });
  const template = ((await vast(`template/?${params}`)).templates as Row[] | undefined)?.find(t => t.hash_id === group.template_hash);
  if (!template || typeof template.image !== "string") throw new Error("Tool worker template unavailable.");
  const env = managedTemplateEnvironment(template.env);
  if (!env.CLIPWEAVE_WORKER_SECRET || !env.CLIPWEAVE_WORKER_TLS_CERT_B64 || !env.CLIPWEAVE_WORKER_TLS_KEY_B64 || !env["-p 18290:18290"])
    throw new Error("Tool worker template lacks the HTTPS secret, certificate or port 18290.");
  templateCache = { at: Date.now(), image: template.image, env };
  return templateCache;
}

/**
 * Startup command. Replaces the template's `exec bash /vast-start.sh`, a
 * render-image script that does not exist in the tool image.
 */
export const TOOL_DIRECT_ONSTART = [
  `export CLIPWEAVE_WORKER_TLS_CERT="$(printf '%s' "$CLIPWEAVE_WORKER_TLS_CERT_B64" | base64 -d)"`,
  `export CLIPWEAVE_WORKER_TLS_KEY="$(printf '%s' "$CLIPWEAVE_WORKER_TLS_KEY_B64" | base64 -d)"`,
  `export CLIPWEAVE_TOOL_DIRECT=1`,
  `cd /app && exec python3 -u /app/unified/vast_handler.py`,
].join("\n");

// ---------------------------------------------------------------------------
// Routing: find a ready worker, or rent one
// ---------------------------------------------------------------------------

export async function routeToolDirectWorker(cfg: ToolDirectConfig, jobId: string, needsSectionSupport = false): Promise<ToolDirectRoute> {
  // allocate() re-reads fresh under its lease, so a stale list cannot rent twice.
  const instances = await toolInstances(cfg, false);
  let alive = 0, busy = false;
  for (const instance of instances) {
    const health = await workerHealth(instance);
    const action = toolWorkerSweepAction(instance, health);
    const incompatible = (needsSectionSupport && !health?.section_support) ||
      !toolGpuCompatible(instance, health);
    if (action !== "keep" && (action !== "destroy_idle" || incompatible)) {
      await destroyInstance(instance, action.slice("destroy_".length)).catch(err =>
        toolLog("direct_worker_destroy_failed", { instanceId: instance.id, error: String(err) }, "error"));
      continue;
    }
    alive++;
    // Older warm workers ignore enhancement offsets and reject longer
    // descriptions. Leave them to the normal idle sweep, respecting the pool cap.
    if (incompatible) continue;
    if (health?.ready === true && health.busy !== true) {
      await rememberReady(instance).catch(() => toolLog("host_history_unavailable", { instanceId: instance.id }, "warn"));
      return { ready: true, directUrl: directUrl(instance)!, instanceId: Number(instance.id) };
    }
    if (health?.busy === true) busy = true;
  }
  if (alive >= cfg.maxWorkers) return { ready: false, diagnostic: busy ? "worker_busy" : "worker_starting" };
  return allocate(cfg, jobId);
}

async function allocate(cfg: ToolDirectConfig, jobId: string): Promise<ToolDirectRoute> {
  const admin = adminClient(), token = crypto.randomUUID();
  const claim = await admin.from(TABLE).update({ lease_token: token, lease_until: new Date(Date.now() + 120_000).toISOString() })
    .eq("pool", POOL).lt("lease_until", new Date().toISOString()).select("state").maybeSingle();
  if (claim.error) throw claim.error;
  if (!claim.data) return { ready: false, diagnostic: "allocation_in_progress" };
  try {
    // Re-read under the lease: another request may have rented one meanwhile.
    if ((await toolInstances(cfg)).length >= cfg.maxWorkers) return { ready: false, diagnostic: "worker_starting" };
    const state = claim.data.state as PoolState;
    const recent = failedMachines(state);
    if (recent.filter(item => item.at > Date.now() - TOOL_BOOT_LIMIT_MS).length >= 4) {
      toolLog("direct_replacement_limit", { jobId }, "warn");
      return { ready: false, diagnostic: "allocation_failed" };
    }
    const failed = new Set(recent.map(item => Number(item.machineId)));
    const offers = ((await vast("bundles/", "POST", toolOfferQuery())).offers ?? []) as Row[];
    const offer = chooseToolOffer(offers, failed, await completedHosts(state));
    if (!offer) {
      toolLog("direct_no_offer", { jobId, offers: offers.length, failedMachines: failed.size, maxDph: TOOL_MAX_DOLLARS_PER_HOUR }, "warn");
      return { ready: false, diagnostic: "no_gpu" };
    }
    const template = await toolTemplate(cfg);
    const label = `${cfg.workerLabelPrefix}direct:${token.slice(0, 8)}`;
    toolLog("direct_offer_chosen", { jobId, offerId: offer.id, machineId: offer.machine_id, gpu: offer.gpu_name ?? null,
      gpuRamGb: Math.round(Number(offer.gpu_ram) / 1000), dph: offer.dph_total, location: offer.geolocation ?? null,
      reliability: offer.reliability2 ?? offer.reliability ?? null });
    let created: Row;
    try {
      created = await vast(`asks/${Number(offer.id)}/`, "PUT", {
        client_id: "me", image: template.image, label, disk: TOOL_DISK_GB, runtype: "ssh_proxy",
        cancel_unavail: false, env: { ...template.env, CLIPWEAVE_TOOL_DIRECT: "1" }, onstart: TOOL_DIRECT_ONSTART,
      });
    } catch (err) {
      // Usually the ask was taken between search and rent; the next poll re-picks.
      toolLog("direct_instance_create_failed", { jobId, offerId: offer.id, machineId: offer.machine_id, error: String(err) }, "error");
      return { ready: false, diagnostic: "allocation_failed" };
    }
    const instanceId = Number(created.new_contract);
    toolLog("direct_instance_created", { jobId, instanceId, machineId: offer.machine_id, gpu: offer.gpu_name ?? null,
      dph: offer.dph_total, label });
    return { ready: false, diagnostic: "worker_starting" };
  } finally {
    await admin.from(TABLE).update({ lease_token: null, lease_until: new Date(0).toISOString() })
      .eq("pool", POOL).eq("lease_token", token);
  }
}

// ---------------------------------------------------------------------------
// Sweep: destroy idle, stopped, failed or never-ready tool workers
// ---------------------------------------------------------------------------

// Only a fresh Docker retry with no forward byte or layer progress can
// trigger early replacement. A running container may already have a job.
async function stalledImage(instance: Row) {
  if (instance.actual_status !== "loading") return false;
  const id = Number(instance.id);
  const result = await vast(`instances/request_logs/${id}/`, "PUT", { tail: "5000", daemon_logs: "true" });
  if (typeof result.result_url !== "string") return false;
  const logs = await fetchStartupLog(result.result_url);
  if (!logs?.trim()) return false;
  const now = Date.now();
  let stalled = false;
  let speed: number | undefined;
  const saved = await updatePool(state => {
    const previous = state.pulls?.[id];
    const observation = observeStartup(previous, logs, now, String(instance.status_msg ?? ""));
    speed = observation.imageBytesPerSecond !== previous?.imageBytesPerSecond ? observation.imageBytesPerSecond : undefined;
    stalled = observation.retryConfirmedAt !== undefined && now - observation.retryConfirmedAt >= 30_000;
    const pulls = Object.entries(state.pulls ?? {}).filter(([, pull]) => now - pull.lastProgress < TOOL_BOOT_LIMIT_MS);
    state.pulls = { ...Object.fromEntries(pulls), [id]: observation };
    return true;
  });
  if (saved && speed) toolLog("image_transfer", { instanceId: id, machineId: instance.machine_id, bytesPerSecond: speed });
  if (!saved || !stalled) return false;
  const current = (await vast(`instances/${id}/`)).instances as Row | undefined;
  return current?.actual_status === "loading" && Number(current.id) === id &&
    current.machine_id === instance.machine_id && current.label === instance.label &&
    /Retrying in /i.test(String(current.status_msg));
}

export async function sweepToolDirectWorkers(cfg: ToolDirectConfig) {
  const outcome: Record<string, number> = {};
  for (const instance of await toolInstances(cfg)) {
    const health = await workerHealth(instance);
    if (!health && instance.actual_status === "running") {
      toolLog("health_probe_failed", { instanceId: instance.id, machineId: instance.machine_id }, "warn");
    }
    let action: string = toolWorkerSweepAction(instance, health);
    if (action === "keep" && await stalledImage(instance).catch(() => false)) action = "destroy_image_stalled";
    outcome[action] = (outcome[action] ?? 0) + 1;
    if (action === "keep") continue;
    await destroyInstance(instance, action.slice("destroy_".length)).catch(err =>
      toolLog("direct_worker_destroy_failed", { instanceId: instance.id, error: String(err) }, "error"));
  }
  return outcome;
}
