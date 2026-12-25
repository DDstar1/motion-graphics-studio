import { VAST_MODEL_ROOT } from "./vast-passive-inspection.ts";

export type VastModelProfile = "standard" | "enhanced";
export const VAST_MODEL_VOLUME_PREFIX = "clipweave_h3_models_";
export const VAST_MODEL_CONTAINER_GB = 40;
// Vast rejects our legacy deep path in volume_info. Mount at its supported
// simple path, then bridge the image's fixed model directory before startup.
export const VAST_MODEL_VOLUME_MOUNT = "/data";
export const VAST_MODEL_VOLUME_PREPARE = `mountpoint -q /data || { echo 'CLIPWEAVE_MODEL_VOLUME_MISSING'; exit 1; }; mkdir -p /runpod-volume/runpod-slim/ComfyUI; if [ -e ${VAST_MODEL_ROOT} ] && [ ! -L ${VAST_MODEL_ROOT} ]; then echo 'CLIPWEAVE_MODEL_PATH_OCCUPIED'; exit 1; fi; ln -sfn /data ${VAST_MODEL_ROOT}; `;
const DEFAULT_ONSTART = 'export CLIPWEAVE_WORKER_TLS_CERT="$(printf \'%s\' "$CLIPWEAVE_WORKER_TLS_CERT_B64" | base64 -d)"\nexport CLIPWEAVE_WORKER_TLS_KEY="$(printf \'%s\' "$CLIPWEAVE_WORKER_TLS_KEY_B64" | base64 -d)"\nexec bash /vast-start.sh';
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
export const vastModelVolumeSize = (profile: VastModelProfile) => profile === "standard" ? 80 : 120;
// Include room for the runtime, downloads and render artifacts alongside models.
export const vastTemporaryDiskGb = (profile: VastModelProfile) => vastModelVolumeSize(profile) + VAST_MODEL_CONTAINER_GB;
export const VAST_MODEL_TEMPORARY_PREPARE = `if [ -L ${VAST_MODEL_ROOT} ]; then echo 'CLIPWEAVE_TEMP_MODEL_PATH_LINKED'; exit 1; fi; mkdir -p ${VAST_MODEL_ROOT}; `;
const runtimePrepare = () => VAST_RUNTIME_VOLUME_PREPARE + VAST_MODEL_TEMPORARY_PREPARE;
/** Startup prefixes this module may add; stripped before adding another. */
export const vastStoragePrepares = () => [runtimePrepare(), VAST_MODEL_VOLUME_PREPARE, VAST_MODEL_TEMPORARY_PREPARE];
export const vastStoragePrepare = (volume: VastModelVolume | null) =>
  !volume ? VAST_MODEL_TEMPORARY_PREPARE : isRuntimeVolume(volume) ? runtimePrepare() : VAST_MODEL_VOLUME_PREPARE;
export const vastModelVolumeLabel = (profile: VastModelProfile, machineId: number) =>
  `${VAST_MODEL_VOLUME_PREFIX}${profile}_m${machineId}`;
// Runtime-only storage: one 12 GB worker software volume per physical machine.
// Models, media and jobs stay on temporary disk. Standard and Enhanced share it
// because both use the same pinned runtime. Off unless explicitly enabled.
export const VAST_RUNTIME_VOLUME_GB = 12;
export const VAST_RUNTIME_VOLUME_PREFIX = "clipweave_runtime_m";
export const vastRuntimeVolumeLabel = (machineId: number) => `${VAST_RUNTIME_VOLUME_PREFIX}${machineId}`;
// Owner decision (2026-12-24): re-enabled persistent model volumes to avoid
// re-downloading ~60 GB of models on every cold boot (~$0.24 bandwidth +
// 15-20 min startup). Volume costs are negligible ($0.06-0.20/mo each).
export const PERSISTENT_VOLUMES = { enabled: true };
export const vastModelVolumesEnabled = () => PERSISTENT_VOLUMES.enabled && process.env.VAST_MODEL_VOLUMES_ENABLED !== "false";
export const vastRuntimeVolumesEnabled = () => vastModelVolumesEnabled() && process.env.VAST_RUNTIME_VOLUMES_ENABLED === "true";
export type VastStorageKind = "models" | "runtime";
// The worker installs the runtime on the volume and falls back to temporary
// disk by itself when the mount is missing or the cache is unusable.
export const VAST_RUNTIME_VOLUME_PREPARE = "export CLIPWEAVE_RUNTIME_PERSISTENT=1 CLIPWEAVE_RUNTIME_CACHE_ROOT=/data/.clipweave-runtime CLIPWEAVE_RUNTIME_CACHE_MOUNT=/data; ";
type Row = Record<string, unknown>;
export type VastModelVolume = {
  id: number; machineId: number; sizeGb: number; label: string; profile: VastModelProfile; storageHourlyUsd: number | null;
  /** Absent means a legacy full-model volume. */
  kind?: VastStorageKind;
};
export const isRuntimeVolume = (volume: { kind?: VastStorageKind } | null | undefined) => volume?.kind === "runtime";
const positive = (value: unknown) => (typeof value === "number" || typeof value === "string" && /^\d+$/.test(value)) &&
  Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;

// Only the account-owned /volumes listing may be passed here. A volume label
// identifies its purpose, while provider machine identity enforces placement.
export function availableVastModelVolumes(rows: Row[], profile: VastModelProfile): VastModelVolume[] {
  const volumes: VastModelVolume[] = [];
  for (const row of rows) {
    if (row.type !== undefined && !["machine", "local_volume"].includes(String(row.type))) continue;
    const id = positive(row.id), machineId = positive(row.machine_id), sizeGb = Number(row.disk_space ?? row.size);
    if (!id || !machineId || !Number.isFinite(sizeGb) || sizeGb < vastModelVolumeSize(profile) ||
        (row.label ?? row.name) !== vastModelVolumeLabel(profile, machineId)) continue;
    const status = String(row.status ?? "").toLowerCase();
    if (!["running", "available", "ready", "active", "online", "unmounted", "created"].includes(status)) continue;
    // Attached/ambiguous storage must never be lent to another worker. Neither
    // sleeping nor another GPU on the same machine proves a volume is free.
    if (!Array.isArray(row.instances) || row.instances.length) continue;
    const rate = row.storage_total_cost;
    const storageHourlyUsd = (typeof rate === "number" || typeof rate === "string" && rate.trim() !== "") &&
      Number.isFinite(Number(rate)) && Number(rate) >= 0 ? Number(rate) : null;
    volumes.push({ id, machineId, sizeGb, label: vastModelVolumeLabel(profile, machineId), profile, storageHourlyUsd });
  }
  // Ambiguous duplicate caches on one machine require operator reconciliation.
  return volumes.filter(volume => volumes.filter(other => other.machineId === volume.machineId).length === 1);
}

/** Unattached 12 GB runtime volumes from the account-owned /volumes listing. */
export function availableVastRuntimeVolumes(rows: Row[], profile: VastModelProfile): VastModelVolume[] {
  const volumes: VastModelVolume[] = [];
  for (const row of rows) {
    if (row.type !== undefined && !["machine", "local_volume"].includes(String(row.type))) continue;
    const id = positive(row.id), machineId = positive(row.machine_id), sizeGb = Number(row.disk_space ?? row.size);
    if (!id || !machineId || !Number.isFinite(sizeGb) || sizeGb < VAST_RUNTIME_VOLUME_GB ||
        (row.label ?? row.name) !== vastRuntimeVolumeLabel(machineId)) continue;
    const status = String(row.status ?? "").toLowerCase();
    if (!["running", "available", "ready", "active", "online", "unmounted", "created"].includes(status)) continue;
    if (!Array.isArray(row.instances) || row.instances.length) continue;
    const rate = row.storage_total_cost;
    const storageHourlyUsd = (typeof rate === "number" || typeof rate === "string" && rate.trim() !== "") &&
      Number.isFinite(Number(rate)) && Number(rate) >= 0 ? Number(rate) : null;
    volumes.push({ id, machineId, sizeGb, label: vastRuntimeVolumeLabel(machineId), profile, storageHourlyUsd, kind: "runtime" });
  }
  return volumes.filter(volume => volumes.filter(other => other.machineId === volume.machineId).length === 1);
}

type Token = { value: string; start: number; end: number };
// Preserve original token spans (including quoted secrets) instead of rebuilding
// or executing a shell command. Only our numeric mount/disk arguments change.
function launchTokens(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    if (/\s/.test(source[i])) { i++; continue; }
    const start = i;
    let value = "", quote = "";
    while (i < source.length && (quote || !/\s/.test(source[i]))) {
      const c = source[i++];
      if (c === "\\" && quote !== "'") {
        if (i >= source.length) throw new Error("Malformed Vast launch arguments");
        value += source[i++];
      } else if (c === quote) quote = "";
      else if (!quote && (c === "'" || c === '"')) quote = c;
      else value += c;
    }
    if (quote) throw new Error("Malformed Vast launch arguments");
    tokens.push({ value, start, end: i });
  }
  return tokens;
}

function launchOptions(source: string) {
  const tokens = launchTokens(source), options = new Map<string, { value: string; start: number; end: number }>();
  const names = new Set(["--disk", "--link-volume", "--mount-path", "--create-volume", "--onstart-cmd"]);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.value === "--args") break;
    if (token.value.startsWith("--env=") && /(?:^|\s)-v\s+V\.\d+:/.test(token.value.slice(6)))
      throw new Error("Unmanaged Vast volume configuration; preserve its machine binding");
    // --env/onstart values are whole tokens: flags inside them are not options.
    if (["--env", "--onstart", "--entrypoint", "--image", "--login", "--label", "--user"].includes(token.value)) {
      const value = tokens[++i];
      if (!value) throw new Error("Malformed Vast launch arguments");
      if (token.value === "--env" && /(?:^|\s)-v\s+V\.\d+:/.test(value.value))
        throw new Error("Unmanaged Vast volume configuration; preserve its machine binding");
      continue;
    }
    const eq = token.value.indexOf("="), name = eq < 0 ? token.value : token.value.slice(0, eq);
    if (!names.has(name)) continue;
    const next = eq < 0 ? tokens[++i] : token;
    if (!next || options.has(name)) throw new Error("Ambiguous Vast volume launch arguments");
    options.set(name, { value: eq < 0 ? next.value : token.value.slice(eq + 1), start: token.start, end: next.end });
  }
  return options;
}

export function vastModelVolumeMount(launchArgs: unknown): { id: number; diskGb: number } | null {
  const source = typeof launchArgs === "string" ? launchArgs : "", options = launchOptions(source);
  if (!options.has("--link-volume") && !options.has("--mount-path") && !options.has("--create-volume")) return null;
  const id = positive(options.get("--link-volume")?.value), diskGb = Number(options.get("--disk")?.value);
  if (!id || options.has("--create-volume") || ![VAST_MODEL_ROOT, VAST_MODEL_VOLUME_MOUNT].includes(options.get("--mount-path")?.value ?? "") ||
      !Number.isFinite(diskGb) || diskGb < VAST_MODEL_CONTAINER_GB)
    throw new Error("Unmanaged Vast volume configuration; preserve its machine binding");
  return { id, diskGb };
}

export function vastModelVolumeLaunchArgs(launchArgs: unknown, volume: VastModelVolume | null, baseDiskGb: number): string | null {
  const source = typeof launchArgs === "string" ? launchArgs : "", mounted = vastModelVolumeMount(source);
  if (!volume && !mounted) return typeof launchArgs === "string" ? launchArgs : null;
  if (!Number.isFinite(baseDiskGb) || baseDiskGb < VAST_MODEL_CONTAINER_GB ||
      volume && (!positive(volume.id) || !positive(volume.machineId))) throw new Error("Invalid Vast model storage configuration");
  const options = launchOptions(source);
  const previousOnstart = options.get("--onstart-cmd")?.value;
  const prepare = vastStoragePrepares().find(prefix => previousOnstart?.startsWith(prefix));
  const originalOnstart = prepare ? previousOnstart!.slice(prepare.length) : previousOnstart;
  const removed = ["--disk", "--link-volume", "--mount-path", "--onstart-cmd"].flatMap(name => options.has(name) ? [options.get(name)!] : [])
    .sort((a, b) => b.start - a.start);
  let retained = source;
  for (const span of removed) retained = retained.slice(0, span.start) + retained.slice(span.end);
  // A runtime volume holds software only, so models still need full temporary disk.
  const diskGb = volume && !isRuntimeVolume(volume) ? VAST_MODEL_CONTAINER_GB : baseDiskGb;
  const mount = volume ? ` --link-volume ${volume.id} --mount-path ${VAST_MODEL_VOLUME_MOUNT}` : "";
  const onstart = volume ? vastStoragePrepare(volume) + (originalOnstart ?? DEFAULT_ONSTART)
    : originalOnstart === DEFAULT_ONSTART ? undefined : originalOnstart;
  return `--disk ${diskGb}${mount}${onstart ? ` --onstart-cmd ${shellQuote(onstart)}` : ""}${retained.trim() ? ` ${retained.trim()}` : ""}`;
}
