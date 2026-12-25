export const WORKER_MIN_RELIABILITY = 0.95;

// Vast reports network throughput in Mbps and disk bandwidth in MB/s.
export function workerQualityFilters(query: Record<string, Record<string, unknown>> = {}) {
  const minimum = (field: string, floor: number) => {
    const filter = { ...query[field] };
    if (Number(filter.gt) >= floor) return filter;
    delete filter.gt;
    return { ...filter, gte: Math.max(floor, Number(filter.gte) || 0) };
  };
  return {
    // Owner decision 2026-12-18: 0.99 left no eligible datacenter GPU. This
    // replaces the worker group's saved 0.99 rather than keeping the higher one.
    reliability: { gte: WORKER_MIN_RELIABILITY },
    inet_down: minimum("inet_down", 500),
    inet_up: minimum("inet_up", 100),
    disk_bw: minimum("disk_bw", 500),
    direct_port_count: minimum("direct_port_count", 3),
  };
}

// Ordinary rendering may use community hosts. Fast-generation call sites add
// their own datacenter requirement when the request explicitly asks for Fast.
export const RENDER_DATACENTER_ONLY = false;
export function renderDatacenterOnly() {
  return RENDER_DATACENTER_ONLY;
}
// Owner decision 2026-12-24: cap lowered to $0.30/h and RAM to 48 GB to admit
// cheaper 32 GB offers such as the RTX 4080 Super at ~$0.27/h.
export const RENDER_GPU_HOURLY_CAP_USD = 0.50;
export const RENDER_MIN_CPU_RAM_MB = 48000;
// 35 admitted RTX 3090s, which took about 170 s per step against 76 s on an
// RTX 4090 (2026-12-18), so a clip cost more and took twice as long.
export const STANDARD_RENDER_MIN_TFLOPS = 40;
// Owner decision 2026-12-24: lowered from 32 GB to admit cheaper 24 GB offers.
export const RENDER_MIN_GPU_RAM_MB = 24000;
// Datacenters charge more for disk and bandwidth than personal hosts. These
// replace the worker group's $0.35/GB/month and $0.004/GB limits.
export const RENDER_MAX_STORAGE_USD_PER_GB_MONTH = 0.60;
export const RENDER_MAX_DOWNLOAD_USD_PER_GB = 0.012;
/** Applies the owner's render-host limits to a Vast offer search. */
export function applyRenderHostLimits(query: Record<string, Record<string, unknown>>, profile: "standard" | "enhanced" = "standard") {
  if (profile === "standard") query.total_flops = { gte: STANDARD_RENDER_MIN_TFLOPS };
  query.gpu_ram = { ...query.gpu_ram, gte: Math.max(RENDER_MIN_GPU_RAM_MB, Number(query.gpu_ram?.gte) || 0) };
  // Community hosts remain eligible for Standard. Fast generation applies an
  // explicit datacenter filter at the call site that knows the speed request.
  if (renderDatacenterOnly() && profile !== "standard") query.datacenter = { eq: true };
  query.dph_total = { ...query.dph_total, lte: RENDER_GPU_HOURLY_CAP_USD };
  query.cpu_ram = { ...query.cpu_ram, gte: RENDER_MIN_CPU_RAM_MB };
  query.storage_cost = { ...query.storage_cost, lte: RENDER_MAX_STORAGE_USD_PER_GB_MONTH };
  query.inet_down_cost = { ...query.inet_down_cost, lte: RENDER_MAX_DOWNLOAD_USD_PER_GB };
  return query;
}
export function isDatacenterOffer(offer: Record<string, unknown>) {
  return offer.datacenter === true || Number(offer.hosting_type) === 1;
}

export const STARTUP_STALL_MS = 5 * 60_000;
export const STARTUP_REPLACE_MS = 10 * 60_000;
export const STARTUP_REGISTRY_FAILURES = 3;
export const STARTUP_REGISTRY_STALL_MS = 2 * 60_000;
export const STARTUP_HOST_COOLDOWN_MS = 60 * 60_000;
export const STARTUP_MAX_REPLACEMENTS = 2;

// Current provider evidence is required; ordinary created contracts are protected.
export function failedVastContainerCreation(state: string, message: string) {
  // "retries exceeded": Vast gave up starting a container that never ran and replaced
  // the Docker error with this message (machine 67877, 2026-12-18).
  return state === "created" && /failed to (?:create (?:task|shim task) for container|start containers)|OCI runtime create failed|failed to inject CDI devices|unresolvable CDI devices|retries exceeded/i.test(message);
}
export function replaceableVastStartup(worker: { actual_status?: unknown; status_msg?: unknown }) {
  return worker.actual_status === "loading" || failedVastContainerCreation(String(worker.actual_status), String(worker.status_msg ?? ""));
}

export type StartupObservation = { completed: string[]; lastProgress: number; downloaded?: Record<string, number>; registryFailures?: number; registryFailuresAtProgress?: number; sampleAt?: number; imageBytesPerSecond?: number; retrySince?: number; retryConfirmedAt?: number; diskFull?: boolean };
export function observeStartup(previous: StartupObservation | undefined, logs: string, now: number, providerMessage = "") {
  const completed = new Set(previous?.completed ?? []);
  let progressed = false;
  const downloaded = { ...previous?.downloaded };
  const units: Record<string, number> = { B: 1, kB: 1000, KB: 1000, MB: 1e6, GB: 1e9 };
  for (const match of logs.matchAll(/\b([a-f0-9]{12}):\s+Downloading.*?([\d.]+)\s*(B|kB|KB|MB|GB)\s*\//g)) {
    const bytes = Number(match[2]) * units[match[3]];
    if (bytes > (downloaded[match[1]] ?? 0)) { downloaded[match[1]] = bytes; progressed = true; }
  }
  for (const match of logs.matchAll(/\b([a-f0-9]{12}): (Pull complete|Download complete)\b/g)) {
    const event = `${match[1]}:${match[2]}`;
    if (!completed.has(event)) { completed.add(event); progressed = true; }
  }
  // Count occurrences in the snapshot, not polls of the same log. Historical
  // failures before fresh byte/layer progress cannot trigger early replacement.
  const failures = logs.split(/\r?\n/).filter(line =>
    /ghcr\.io|registry|https?:\/\/\S*\/(?:v2|token)(?:[/?"\s]|$)/i.test(line) &&
    /timeout|timed out|deadline exceeded|connection (?:reset|refused)|unauthorized|authentication required|TLS handshake/i.test(line)).length;
  const registryFailures = Math.max(previous?.registryFailures ?? 0, failures);
  // Provider status describes the current image pull, including failures that
  // never reach container logs. Do not let historical log errors override new progress.
  const diskError = /no space left on device|(?:disk|filesystem) (?:is )?full|ENOSPC/i;
  const diskFull = diskError.test(providerMessage) || (!progressed && diskError.test(logs));
  const retrying = !progressed && /\b[a-f0-9]{12}:\s+Retrying in \d+ seconds?/i.test(providerMessage);
  const retrySince = retrying ? previous?.retrySince ?? now : undefined;
  const retryConfirmedAt = retrySince !== undefined && now - retrySince >= 180_000
    ? previous?.retryConfirmedAt ?? now : undefined;
  const transferred = Object.entries(downloaded).reduce((sum, [layer, bytes]) =>
    sum + bytes - (previous?.downloaded?.[layer] ?? 0), 0);
  const elapsedMs = now - (previous?.sampleAt ?? now);
  const imageBytesPerSecond = elapsedMs > 0 && transferred > 0
    ? Math.round(transferred * 1000 / elapsedMs) : previous?.imageBytesPerSecond;
  return { sampleAt: now, imageBytesPerSecond, retrySince, retryConfirmedAt, completed: [...completed], downloaded, lastProgress: progressed ? now : previous?.lastProgress ?? now, diskFull,
    registryFailures, registryFailuresAtProgress: progressed ? registryFailures : previous?.registryFailuresAtProgress ?? 0 };

}
export function startupAction(state: string, observation: StartupObservation, attempts: number, now: number) {
  if (state !== "loading") return "ignore";
  if (observation.diskFull || (observation.retryConfirmedAt !== undefined && now - observation.retryConfirmedAt >= 30_000)) return attempts >= STARTUP_MAX_REPLACEMENTS ? "exhausted" : "replace";
  const elapsed = now - observation.lastProgress;
  const repeatedRegistryFailure = (observation.registryFailures ?? 0) - (observation.registryFailuresAtProgress ?? 0) >= STARTUP_REGISTRY_FAILURES;
  if (repeatedRegistryFailure && elapsed >= STARTUP_REGISTRY_STALL_MS)
    return attempts >= STARTUP_MAX_REPLACEMENTS ? "exhausted" : "replace";
  if (elapsed < STARTUP_STALL_MS) return "progressing";
  if (elapsed < STARTUP_REPLACE_MS) return "stalled";
  return attempts >= STARTUP_MAX_REPLACEMENTS ? "exhausted" : "replace";
}

// CLI search quantities for GPU/system RAM are GB; the API returns MB.
export function vastSearchParams(query: Record<string, Record<string, unknown>>) {
  const operators: Record<string, string> = { eq: "=", neq: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=", in: "in", notin: "notin" };
  return Object.entries(query).flatMap(([field, predicates]) => Object.entries(predicates).map(([op, raw]) => {
    if (!operators[op]) throw new Error(`Unsupported Vast search operator: ${op}`);
    const value = ["gpu_ram", "cpu_ram"].includes(field) ? Number(raw) / 1000 : raw;
    return `${field} ${operators[op]} ${Array.isArray(value) ? JSON.stringify(value) : JSON.stringify(value)}`;
  })).join(" ");
}
