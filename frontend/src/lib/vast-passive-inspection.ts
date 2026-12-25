// Pure interpretation of provider observations. Marketplace availability is a
// hint, not a reservation or proof that a retained contract can resume.
export type VastRecord = Record<string, unknown>;
export type VastGpuIdentity = {
  instanceId: number;
  machineId: number;
  gpuIds: number[];
  offerId?: number;
  binding: "instance_gpu_ids" | "single_gpu_machine" | "captured" | "own_rental_overlap";
  accountScope?: "same_account";
};
export type VastOwnedRentalSnapshot = {
  instances: VastRecord[];
  complete: boolean;
  scope: "same_account";
};
export type VastHourlyPricing = {
  gpuHourlyUsd: number;
  storageHourlyUsd: number;
  totalHourlyUsd: number;
};
export type VastAvailability = {
  availability: "available" | "unavailable" | "unknown";
  reason: string;
  identity?: VastGpuIdentity;
};

export const VAST_MODEL_ROOT = "/runpod-volume/runpod-slim/ComfyUI/models";
export const MODEL_INVENTORY_VERSION = "minimax-h3-2026-12-21-int8-video-vae-v3";
export type ExpectedVastModel = { path: string; bytes?: number };
const commonModels = [
  "text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
  "vae/minimax_h3_video_vae_int8_convrot.safetensors",
  "vae/minimax_h3_audio_vae_fp32.safetensors",
  "loras/minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors",
  "loras/Motion_Repair_V2.safetensors",
  "loras/h3-realism-people-t2v-i2v-r2v.safetensors",
];
// Hugging Face blob metadata verified 2026-10-24; INT8 video VAE verified 2026-12-21. File sizes are a cheap
// completeness check; they do not replace a model-content checksum.
// Comfy-Org/MiniMax-H3 e5eb578a89295337b8ff433a035929ce0279e0b6;
// lightx2v/Minimax-h3-Turbo 30f485ed874aa44c8183348ad361c5eabad318da;
// JOKER141/MiniMax-H3-General-Motion-Continuity-Repair 8a5126beb17b7de5642ee056ff5a7b60ae0915c7;
// fal/MiniMax-H3-Realism-People-LoRA 039cc8579d7aa357a882d7f4111b25da4f72dccc.
const modelBytes: Record<string, number> = {
  "diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors": 20970379616,
  "diffusion_models/minimax_h3_ref2va_pruned_bf16.safetensors": 40225724176,
  "text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors": 27141342152,
  "vae/minimax_h3_video_vae_int8_convrot.safetensors": 2811065184,
  "vae/minimax_h3_audio_vae_fp32.safetensors": 605254808,
  "loras/minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors": 1956193000,
  "loras/Motion_Repair_V2.safetensors": 155110272,
  "loras/h3-realism-people-t2v-i2v-r2v.safetensors": 131229656,
};
export function expectedVastModels(profile: "standard" | "enhanced" = "standard"): ExpectedVastModel[] {
  return [
    "diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors",
    ...(profile === "enhanced" ? ["diffusion_models/minimax_h3_ref2va_pruned_bf16.safetensors"] : []),
    ...commonModels,
  ].map(path => ({ path, bytes: modelBytes[path] }));
}

export function positiveId(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}
export function normalizeGpuIds(value: unknown): number[] | null {
  if (!Array.isArray(value) || !value.length || value.some(id => positiveId(id) === null)) return null;
  const ids = [...new Set(value as number[])].sort((a, b) => a - b);
  return ids.length === value.length ? ids : null;
}
function sameIds(a: number[], b: number[]) {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
function record(value: unknown): VastRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as VastRecord : null;
}
export function providerHourlyPricing(value: unknown): VastHourlyPricing | null {
  const row = record(value);
  if (!row) return null;
  const prices = [row.gpuCostPerHour, row.diskHour, row.totalHour];
  if (prices.some(price => typeof price !== "number" || !Number.isFinite(price) || price < 0)) return null;
  return { gpuHourlyUsd: prices[0] as number, storageHourlyUsd: prices[1] as number, totalHourlyUsd: prices[2] as number };
}
export function vastWorkerIsStopped(worker: VastRecord): boolean {
  const actual = String(worker.actual_status ?? "").toLowerCase();
  return ["exited", "stopped"].includes(actual) && worker.intended_status === "stopped" &&
    (worker.cur_state === undefined || worker.cur_state === "stopped");
}

export function classifyVastAvailability(
  worker: VastRecord, offers: VastRecord[], captured?: VastGpuIdentity, searchComplete = false,
  ownedRentals?: VastOwnedRentalSnapshot,
): VastAvailability {
  const instanceId = positiveId(worker.id), machineId = positiveId(worker.machine_id);
  if (!instanceId || !machineId) return { availability: "unknown", reason: "worker_identity_missing" };
  const machineOffers = offers.filter(offer => offer.machine_id === machineId);
  let identity: VastGpuIdentity | undefined;
  const ownIds = normalizeGpuIds(worker.gpu_ids);
  if (ownIds && ownIds.length === worker.num_gpus) {
    identity = { instanceId, machineId, gpuIds: ownIds, binding: "instance_gpu_ids" };
  } else if (captured && captured.binding !== "own_rental_overlap" &&
      captured.instanceId === instanceId && captured.machineId === machineId) {
    const ids = normalizeGpuIds(captured.gpuIds);
    if (ids && ids.length === worker.num_gpus) identity = { ...captured, gpuIds: ids };
  }
  // `rented` identifies overlap with this API caller's own allocations. It is
  // useful for identity only when a complete, stable census leaves one possible
  // one-GPU contract on this machine. It never describes another renter's use.
  if (!identity && searchComplete && worker.num_gpus === 1 &&
      typeof worker.gpu_frac === "number" && worker.gpu_frac > 0 && worker.gpu_frac <= 1 &&
      ownedRentals?.scope === "same_account" && ownedRentals.complete) {
    const ownedIds = new Set<number>();
    const validCensus = ownedRentals.instances.every(row => {
      const rowId = positiveId(row.id);
      if (!rowId || !positiveId(row.machine_id) || ownedIds.has(rowId)) return false;
      ownedIds.add(rowId); return true;
    });
    // Every listed row counts, including stopped, unknown, foreign-label and
    // lifecycle-transition rows. Listing flags alone do not prove deletion.
    const sameMachine = ownedRentals.instances.filter(row => row.machine_id === machineId);
    const sole = sameMachine.length === 1 ? sameMachine[0] : null;
    const singles = machineOffers.filter(offer => offer.num_gpus === 1 && offer.gpu_frac === worker.gpu_frac);
    const validSingles = singles.length > 0 && singles.every(offer => {
      const ids = normalizeGpuIds(offer.gpu_ids);
      return ids?.length === 1 && typeof offer.rented === "boolean";
    });
    const overlapIds = new Set(singles.filter(offer => offer.rented === true)
      .flatMap(offer => normalizeGpuIds(offer.gpu_ids) ?? []));
    if (validCensus && sole?.id === instanceId && sole.num_gpus === 1 && sole.gpu_frac === worker.gpu_frac &&
        validSingles && overlapIds.size === 1) {
      const gpuId = [...overlapIds][0];
      const consistent = machineOffers.every(offer => {
        const ids = normalizeGpuIds(offer.gpu_ids);
        if (offer.rented === true) return ids !== null && ids.length === offer.num_gpus && ids.includes(gpuId);
        return !ids?.includes(gpuId) || offer.rented === true;
      });
      if (consistent) {
        if (captured?.binding === "own_rental_overlap" && (captured.instanceId !== instanceId ||
            captured.machineId !== machineId || (captured.accountScope !== undefined && captured.accountScope !== "same_account") ||
            !sameIds(normalizeGpuIds(captured.gpuIds) ?? [], [gpuId])))
          return { availability: "unknown", reason: "own_rental_identity_conflict" };
        identity = { instanceId, machineId, gpuIds: [gpuId], binding: "own_rental_overlap", accountScope: "same_account" };
      }
    }
  }
  if (!identity && searchComplete && worker.num_gpus === 1 && worker.gpu_frac === 1 && machineOffers.length) {
    const allIds = machineOffers.map(offer => normalizeGpuIds(offer.gpu_ids));
    const unique = [...new Set(allIds.flatMap(ids => ids ?? []))];
    if (allIds.every(Boolean) && unique.length === 1 &&
        machineOffers.some(offer => offer.num_gpus === 1 && offer.gpu_frac === 1)) {
      identity = { instanceId, machineId, gpuIds: unique, binding: "single_gpu_machine" };
    }
  }
  if (!identity) return { availability: "unknown", reason: "physical_gpu_identity_unknown" };
  if (!searchComplete) return { availability: "unknown", reason: "marketplace_search_incomplete", identity };
  const boundIdentity = identity;
  const matching = machineOffers.filter(offer => {
    const ids = normalizeGpuIds(offer.gpu_ids);
    return ids && sameIds(ids, boundIdentity.gpuIds) && offer.num_gpus === worker.num_gpus &&
      typeof offer.gpu_frac === "number" && offer.gpu_frac === worker.gpu_frac;
  });
  if (!matching.length) return { availability: "unknown", reason: "exact_gpu_offer_missing", identity };
  const exactOffer = matching.find(offer => positiveId(offer.id) === boundIdentity.offerId) ?? matching[0];
  if (positiveId(exactOffer.id)) identity = { ...identity, offerId: exactOffer.id as number };
  if (matching.some(offer => typeof offer.rentable !== "boolean"))
    return { availability: "unknown", reason: "marketplace_flag_missing", identity };
  if (matching.some(offer => offer.rentable !== matching[0].rentable))
    return { availability: "unknown", reason: "marketplace_flags_conflict", identity };
  // Availability uses `rentable`; caller-relative `rented` is not occupancy.
  return { availability: matching[0].rentable ? "available" : "unavailable",
    reason: matching[0].rentable ? "exact_gpu_offer_rentable" : "exact_gpu_offer_not_rentable", identity };
}

export type VastModelInventory = {
  status: "complete" | "missing" | "unknown" | "not_stopped";
  reason: string;
  files: { path: string; bytes: number }[];
  missing: string[];
  mismatched: string[];
  expectedFiles: number;
  inspectedAt: string;
  version: string;
};
function safeRelativeModelPath(path: string) {
  return /^[A-Za-z0-9_./-]+\.safetensors$/.test(path) && !path.startsWith("/") &&
    !path.split("/").some(part => !part || part === "." || part === "..");
}
export function parseVastModelListing(
  text: string, expected: ExpectedVastModel[] = expectedVastModels(), inspectedAt = new Date().toISOString(),
  writeablePath?: string,
): VastModelInventory {
  const result: VastModelInventory = { status: "unknown", reason: "listing_unrecognized", files: [], missing: [],
    mismatched: [], expectedFiles: expected.length, inspectedAt, version: MODEL_INVENTORY_VERSION };
  if (!expected.length || expected.some(file => !safeRelativeModelPath(file.path) ||
      (file.bytes !== undefined && (!Number.isSafeInteger(file.bytes) || file.bytes <= 0)))) {
    result.reason = "invalid_expected_manifest"; return result;
  }
  // The constrained command runs on the host: Vast prefixes ls directory
  // headers with the container's returned writable overlay path.
  const prefix = writeablePath && /^\/[A-Za-z0-9_./-]+$/.test(writeablePath) && writeablePath.length <= 2048 &&
    !writeablePath.split("/").some(part => part === "." || part === "..") ? writeablePath.replace(/\/+$/, "") : null;
  const roots = [VAST_MODEL_ROOT, ...(prefix ? [`${prefix}${VAST_MODEL_ROOT}`] : [])];
  let directory: string | null = null, sawRoot = false;
  const files = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("ls:") || line.includes("Permission denied") || line.includes("cannot access")) {
      result.reason = "listing_incomplete"; return result;
    }
    if (line.endsWith(":")) {
      const absolute = line.slice(0, -1);
      const root = roots.find(root => absolute === root || absolute.startsWith(`${root}/`));
      if (root && absolute === root) { directory = ""; sawRoot = true; }
      else if (root && !absolute.split("/").includes("..")) directory = absolute.slice(root.length + 1);
      else directory = null;
      continue;
    }
    // Regular files only: symlinks cannot prove a cached model exists on disk.
    const match = /^-[rwxSsTt-]{9}[.+@]?\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s+(.+)$/.exec(line);
    if (!match || directory === null) continue;
    const path = directory ? `${directory}/${match[2]}` : match[2];
    const bytes = Number(match[1]);
    if (safeRelativeModelPath(path) && Number.isSafeInteger(bytes) && bytes >= 0) files.set(path, bytes);
  }
  if (!sawRoot) return result;
  result.files = [...files].map(([path, bytes]) => ({ path, bytes }));
  result.missing = expected.filter(file => !files.get(file.path)).map(file => file.path);
  result.mismatched = expected.filter(file => files.has(file.path) && file.bytes !== undefined &&
    files.get(file.path) !== file.bytes).map(file => file.path);
  result.status = result.missing.length || result.mismatched.length ? "missing" : "complete";
  result.reason = result.status === "complete"
    ? (expected.every(file => file.bytes !== undefined) ? "required_files_present_sizes_match" : "required_files_present_nonempty")
    : "required_files_missing_or_size_mismatch";
  return result;
}

// Only provider-owned instance-log objects are accepted; no credentials or
// Authorization header are forwarded to this URL by the fetcher.
export function safeVastResultUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 8192) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || url.hash) return null;
    const pathStyle = /^(?:s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com)$/.test(url.hostname) &&
      /^\/(?:public\.)?vast\.ai\/instance_logs\/[A-Za-z0-9_./-]+$/.test(url.pathname);
    const bucketStyle = /^(?:public\.)?vast\.ai\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname) &&
      /^\/instance_logs\/[A-Za-z0-9_./-]+$/.test(url.pathname);
    if ((!pathStyle && !bucketStyle) || url.pathname.split("/").some(part => part === ".." || part === ".")) return null;
    return url.href;
  } catch { return null; }
}
