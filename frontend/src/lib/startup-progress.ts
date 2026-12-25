import type { RenderProgress } from "./render-progress.ts";

// Persist a bounded opaque signature so rereading old logs cannot restart a
// startup deadline. Missing-log observations may hide percentages, but retain
// this signature for comparison once the same log becomes available again.
function evidence(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// A pulled layer's bytes are on disk once Docker verifies, extracts or reuses it.
const LAYER_DOWNLOADED = /\b([a-f0-9]{12}):\s+(Verifying Checksum|Download complete|Extracting|Pull complete|Already exists)\b/;

/**
 * Whole-image download percentage from `docker pull` lines, weighted by each
 * layer's compressed size from the registry manifest. Layers the host already
 * had count as done. Returns null until a known layer appears in the logs.
 */
export function imagePullPercent(logs: string, layerSizes: ReadonlyMap<string, number>): number | null {
  const total = [...layerSizes.values()].reduce((sum, size) => sum + size, 0);
  if (total <= 0) return null;
  const bytes = (value: string, unit: string) => Number(value) * ({ B: 1, kB: 1000, KB: 1000, MB: 1e6, GB: 1e9 }[unit] ?? 0);
  const done = new Set<string>();
  const partial = new Map<string, number>();
  let seen = false;
  for (const line of logs.split(/[\r\n]+/)) {
    const finished = LAYER_DOWNLOADED.exec(line);
    if (finished && layerSizes.has(finished[1])) { done.add(finished[1]); seen = true; continue; }
    const active = line.match(/\b([a-f0-9]{12}):\s+Downloading.*?([\d.]+)\s*(B|kB|KB|MB|GB)\s*\/\s*([\d.]+)\s*(B|kB|KB|MB|GB)/);
    if (active && layerSizes.has(active[1])) {
      partial.set(active[1], Math.min(layerSizes.get(active[1])!, bytes(active[2], active[3])));
      seen = true;
    } else if (/\b([a-f0-9]{12}):\s+(Pulling fs layer|Waiting)\b/.test(line)) {
      const id = line.match(/\b([a-f0-9]{12}):/)![1];
      if (layerSizes.has(id)) seen = true;
    }
  }
  if (!seen) return null;
  let downloaded = 0;
  for (const [id, size] of layerSizes) downloaded += done.has(id) ? size : partial.get(id) ?? 0;
  return Math.min(100, Math.round(1000 * downloaded / total) / 10);
}

// Pool startup is shared by queued jobs, not an assertion of worker assignment.
export function startupProgress(logs: string, state: string, now = Date.now(),
  layerSizes?: ReadonlyMap<string, number> | null): RenderProgress | null {
  const base = { updated_at: new Date(now).toISOString(), started_at: new Date(now).toISOString() };
  let latest: RenderProgress | null = null;
  let image: RenderProgress | null = null;
  let latestEvidence = "", imageEvidence = "";
  const readyModels = new Set<string>();
  // aria2 emits one summary per concurrent transfer. Keep only the latest
  // estimate per GID, and discard it when that transfer finishes or fails.
  const modelTransfers = new Map<string, number | null>();
  const bytes = (value: string, unit: string) => Number(value) * ({ B: 1, kB: 1000, KB: 1000, MB: 1e6, GB: 1e9 }[unit] ?? 0);
  for (const line of logs.split(/[\r\n]+/)) {
    const transfer = line.match(/\[#([a-f0-9]{6})\s+[^\]]*?DL:[^\]]*\]/i);
    if (transfer) {
      const time = transfer[0].match(/\bETA:(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?\]/);
      const seconds = time && (Number(time[1] || 0) * 86400 + Number(time[2] || 0) * 3600
        + Number(time[3] || 0) * 60 + Number(time[4] || 0));
      modelTransfers.set(transfer[1], seconds && seconds > 0 && seconds < 86400 ? seconds : null);
    }
    const finished = line.match(/\b([a-f0-9]{6})\|(?:OK|ERR|INPR|RM)\s*\|/i);
    if (finished) modelTransfers.delete(finished[1]);
    const completedModel = line.match(/\[Weavemotion\] (?:Model cached|Downloaded from (?:R2|HF) in \d+s): ([^\s]+)\s*$/);
    if (completedModel) readyModels.add(completedModel[1]);
    const layer = line.match(/\b([a-f0-9]{12}):\s+Downloading.*?([\d.]+)\s*(B|kB|KB|MB|GB)\s*\/\s*([\d.]+)\s*(B|kB|KB|MB|GB)/);
    if (layer) {
      const total = bytes(layer[4], layer[5]), downloaded = bytes(layer[2], layer[3]);
      if (total > 0) {
        image = { ...base, stage: "image", image_layer: layer[1], percent: Math.min(100, 100 * downloaded / total) };
        imageEvidence = `${layer[1]}:${downloaded}:${total}`;
      }
    }
    // A finished or retrying layer is no longer an active transfer. Retaining
    // its last byte ratio would show an old percentage during extraction.
    const layerState = line.match(/\b([a-f0-9]{12}):\s+(Download complete|Pull complete|Already exists|Extracting|Retrying)/);
    if (layerState && image?.image_layer === layerState[1]) image = null;
    if (layerState && ["Download complete", "Pull complete", "Already exists"].includes(layerState[2]))
      imageEvidence = `${layerState[1]}:${layerState[2]}`;
    if (/\[Weavemotion\] Downloading model:/.test(line)) {
      latest = { ...base, stage: "downloading" };
      latestEvidence = line;
    }
    const match = line.match(/\[Weavemotion startup\] (\{.*\})/);
    if (match) {
      try {
        const event = JSON.parse(match[1]);
        const before: RenderProgress | null = latest;
        if (event.stage === "ready") latest = { ...base, stage: "handoff" };
        else if (event.stage === "booting") latest = { ...base, stage: "booting" };
        else if (event.stage === "runtime") {
          const phase = ["downloading", "extracting", "cached", "ready"].includes(event.runtime_phase) ? event.runtime_phase : undefined;
          latest = { ...base, stage: "runtime", ...(phase ? { runtime_phase: phase } : {}),
            ...(phase === "downloading" && Number.isFinite(event.percent) && event.percent >= 0 && event.percent <= 100 ? { percent: event.percent } : {}) };
        }
        else if (event.stage === "downloading" && Number.isInteger(event.model_index) && event.model_index > 0
          && Number.isInteger(event.model_total) && event.model_total >= event.model_index) {
          latest = { ...base, stage: "downloading", model_index: event.model_index, model_total: event.model_total,
            ...(Number.isFinite(event.percent) && event.percent >= 0 && event.percent <= 100 ? { percent: event.percent } : {}) };
        }
        if (latest !== before) latestEvidence = JSON.stringify([latest?.stage, latest?.runtime_phase,
          latest?.model_index, latest?.model_total, latest?.percent]);
      } catch { /* Provider logs can contain a partial line. */ }
    }
    if (/\[Weavemotion\] Models ready|Starting ComfyUI/.test(line)) {
      latest = { ...base, stage: "booting" }; latestEvidence = "booting";
    }
    if (/CLIPWEAVE_READY|Starting server/.test(line)) {
      latest = { ...base, stage: "handoff" }; latestEvidence = "handoff";
    }
  }
  if (latest) {
    const completed = latest.stage === "downloading" && latest.model_total && readyModels.size
      ? Math.min(latest.model_total, readyModels.size) : undefined;
    if (latest.stage === "downloading" && latest.model_total && modelTransfers.size > 0
        && modelTransfers.size === latest.model_total - readyModels.size) {
      const estimates = [...modelTransfers.values()];
      // Parallel transfers finish when the slowest remaining download ends.
      if (estimates.every((seconds): seconds is number => seconds !== null)) {
        latest.model_eta_seconds = Math.max(...estimates);
        latest.models_completed = readyModels.size;
        latestEvidence += ":" + estimates.join(",");
      }
    }
    return completed === undefined
      ? { ...latest, startup_evidence: evidence(latestEvidence) }
      : { ...latest, models_completed: completed, startup_evidence: evidence(`${latestEvidence}:${completed}`) };
  }
  if (state !== "loading") return null;
  // Vast loading means pulling/extracting the image. One layer's bytes do not
  // reveal the image's size; with the manifest's layer sizes the whole pull can.
  const overall = layerSizes ? imagePullPercent(logs, layerSizes) : null;
  if (overall !== null) return { ...base, stage: "image", percent: overall, startup_evidence: evidence(`image:${overall}`) };
  return { ...(image ?? { ...base, stage: "image" }),
    ...(imageEvidence ? { startup_evidence: evidence(imageEvidence) } : {}) };
}

// A log outage on the same instance must not turn a ready worker back into a
// fresh image/model download. Callers must discard previous progress on replacement.
export function workerStartupProgress(logs: string | null, state: string, previous: RenderProgress | null | undefined, now = Date.now(),
  layerSizes?: ReadonlyMap<string, number> | null): RenderProgress {
  if (logs !== null) {
    const parsed = startupProgress(logs, state, now, layerSizes);
    if (parsed) {
      // The time-left estimate measures progress since this stage was first
      // seen, so layers the host already had do not inflate the rate.
      const sameStage = previous?.stage === parsed.stage;
      const samePhase = sameStage && previous.runtime_phase === parsed.runtime_phase && previous.percent_started_at !== undefined;
      const timing = {
        ...(sameStage ? { started_at: previous.started_at } : {}),
        ...(parsed.percent !== undefined ? samePhase
          ? { percent_started_at: previous.percent_started_at, start_percent: previous.start_percent }
          : { percent_started_at: parsed.updated_at, start_percent: parsed.percent } : {}),
      };
      const unchanged = sameStage && previous.startup_evidence === parsed.startup_evidence;
      if (unchanged) return { ...parsed, ...timing, updated_at: previous.updated_at,
        ...(now - Date.parse(previous.updated_at) > 10 * 60_000 ? { stale: true } : {}) };
      return { ...parsed, ...timing };
    }
  }
  if (previous && !(state === "running" && previous.stage === "image"))
    return { ...previous, stale: true, percent: undefined };
  const at = new Date(now).toISOString();
  return { stage: state === "loading" ? "image" : "starting", started_at: at, updated_at: at, ...(logs === null ? { stale: true } : {}) };
}

// Only safe, bounded categories reach the UI. Provider exception text, signed
// grants, host addresses and credentials remain outside the progress object.
export function queuedHandoffProgress(progress: RenderProgress | null, diagnostic: { reason?: string } | null | undefined, now = Date.now()): RenderProgress | null {
  const reason = diagnostic?.reason;
  // The health server starts after image/runtime/model preparation. A refused
  // probe during recent startup progress is expected, not a failed handoff.
  // A single 20+ GB model file reports only at 0% and 100%, so its log can be
  // silent for many minutes; use the watchdog's own 10-minute stall window.
  const startupAge = progress ? now - Date.parse(progress.updated_at) : Infinity;
  if (reason === "worker_health_failed" && progress && !progress.stale &&
      ["image", "runtime", "downloading", "booting"].includes(progress.stage) &&
      startupAge >= 0 && startupAge <= 10 * 60_000) return progress;

  const status = reason === "worker_launch_failed" ? "launch_error" : reason === "worker_launch_assigned" ? "configuration_error" : reason === "model_volume_missing" ? "storage_error" : reason === "worker_health_failed" ? "connection_retry"
    : reason === "worker_auth_not_configured" || reason === "worker_profile_mismatch" || reason === "worker_protocol_mismatch" ? "configuration_error"
    : reason === "worker_busy" ? "busy"
    : reason === "worker_not_ready" || reason === "worker_unresponsive" ? "unresponsive"
    : reason === "worker_quarantined" || reason === "worker_recovering" ? "recovering"
    : reason === "worker_recovery_exhausted" ? "recovery_exhausted"
    : reason === "offer_unavailable" ? "no_gpu" : undefined;
  if (!status) return progress;
  const at = new Date(now).toISOString();
  const sameStatus = progress?.stage === "handoff" && progress.handoff_status === status;
  return { stage: "handoff", handoff_status: status, started_at: sameStatus ? progress.started_at : at,
    updated_at: sameStatus ? progress.updated_at : at };
}

/** Show a known allocation blocker without forwarding provider exception text. */
export function queuedAllocationFailureProgress(error: unknown, startedAt: string, now = Date.now()): RenderProgress | null {
  if (!(error instanceof Error) || !error.message.startsWith("No available model volume fits the shared monthly storage budget.")) return null;
  return { stage: "handoff", handoff_status: "storage_budget", started_at: startedAt, updated_at: new Date(now).toISOString() };
}
