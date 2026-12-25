import { affordableVastModelVolume, affordableVastRuntimeVolume, affordableVastStorage } from "../vast-volume-price-policy.ts";
import "server-only";
import { availableVastModelVolumes, availableVastRuntimeVolumes, vastModelVolumeSize, vastRuntimeVolumesEnabled, vastTemporaryDiskGb,
  VAST_MODEL_CONTAINER_GB, VAST_RUNTIME_VOLUME_GB, vastModelVolumesEnabled, type VastModelProfile, type VastStorageKind } from "../vast-model-volume-policy.ts";
import { volumeBudgetAmount, VAST_VOLUME_BUDGET_HOURS, VAST_VOLUME_QUOTE_HOURS } from "../vast-volume-budget.ts";

// Quote discovery never rents storage. Compare the persistent model volume,
// not the GPU offer's smaller temporary container disk, across eligible hosts.
/** Persistent volume size and the host disk it needs next to the GPU's own disk. */
export function vastStorageRequirement(profile: VastModelProfile, kind: VastStorageKind = "models") {
  return kind === "runtime"
    ? { size: VAST_RUNTIME_VOLUME_GB, hostDisk: VAST_RUNTIME_VOLUME_GB + vastTemporaryDiskGb(profile) }
    : { size: vastModelVolumeSize(profile), hostDisk: vastModelVolumeSize(profile) + VAST_MODEL_CONTAINER_GB };
}

export async function quoteVastModelStorage(profile: VastModelProfile, machines: ReadonlySet<number>, kind: VastStorageKind = "models") {
  const { size, hostDisk } = vastStorageRequirement(profile, kind);
  const data = await vastStorageRequest("volumes/search/", "POST", { external: { eq: false },
    machine_id: { in: [...machines] }, disk_space: { gte: hostDisk },
    allocated_storage: size, limit: 1000, order: [["storage_cost", "asc"]] });
  if (!Array.isArray(data.offers) || data.offers.length >= 1000) throw new Error("Complete model-storage quotes unavailable");
  const monthly = new Map<number, number>();
  for (const row of data.offers as Record<string, unknown>[]) {
    const machine = Number(row.machine_id), rate = volumeBudgetAmount(row.storage_cost), total = volumeBudgetAmount(row.storage_total_cost);
    if (!machines.has(machine) || rate === null || !Number.isSafeInteger(Number(row.id)) || Number(row.id) <= 0 ||
        !Number.isFinite(Number(row.disk_space)) || Number(row.disk_space) < hostDisk) continue;
    const cost = Math.max(rate * size / VAST_VOLUME_QUOTE_HOURS, total ?? 0) * VAST_VOLUME_BUDGET_HOURS;
    if (!affordableVastStorage(cost / VAST_VOLUME_BUDGET_HOURS, kind)) continue;
    monthly.set(machine, Math.min(monthly.get(machine) ?? Infinity, cost));
  }
  return monthly;
}

export async function vastStorageRequest(path: string, method = "GET", body?: unknown, version = 0, readRetry = false): Promise<Record<string, unknown>> {
  const key = process.env.VASTAI_API_KEY?.trim();
  if (!key) throw new Error("Vast storage unavailable");
  const response = await fetch(`https://console.vast.ai/api/v${version}/${path}`, {
    method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  const data = await response.json().catch(() => null);
  // Honor a short provider backoff for reads only; never replay a rental or storage mutation.
  if (response.status === 429 && method === "GET" && !readRetry) {
    const seconds = Number(response.headers.get("retry-after") ?? data?.retry_after ?? 1);
    if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 5) {
      await new Promise(resolve => setTimeout(resolve, Math.max(250, seconds * 1000)));
      return vastStorageRequest(path, method, body, version, true);
    }
  }
  if (!response.ok || !data || data.success === false) throw new Error(`Vast storage request failed (${response.status})`);
  return data as Record<string, unknown>;
}

export async function readVastOwnedInstances(): Promise<Record<string, unknown>[]> {
  const instances: Record<string, unknown>[] = [], ids = new Set<number>(), tokens = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < 100; page++) {
    const params = new URLSearchParams({ limit: "25", order_by: JSON.stringify([{ col: "id", dir: "asc" }]),
      select_cols: JSON.stringify(["*"]) });
    if (after) params.set("after_token", after);
    const data = await vastStorageRequest(`instances/?${params}`, "GET", undefined, 1);
    if (!Array.isArray(data.instances)) throw new Error("Vast instance listing unavailable");
    for (const raw of data.instances) {
      if (!raw || typeof raw !== "object" || !Number.isSafeInteger(Number(raw.id)) || Number(raw.id) <= 0 || ids.has(Number(raw.id)))
        throw new Error("Vast instance listing is malformed or changed during pagination");
      ids.add(Number(raw.id)); instances.push(raw as Record<string, unknown>);
    }
    if (data.next_token === null || data.next_token === undefined && data.instances.length < 25) {
      const total = data.total_instances ?? data.total;
      if (total !== undefined && (!Number.isSafeInteger(Number(total)) || Number(total) < 0 || Number(total) !== instances.length))
        throw new Error("Vast instance listing is incomplete");
      return instances;
    }
    if (typeof data.next_token !== "string" || !data.next_token || tokens.has(data.next_token))
      throw new Error("Vast instance pagination unavailable or repeated");
    tokens.add(data.next_token); after = data.next_token;
  }
  throw new Error("Vast instance pagination exceeded its safety bound");
}

export async function readVastOwnedVolumes(): Promise<Record<string, unknown>[]> {
  // Include every persistent volume in the account budget, across profiles and
  // attachment states, rather than counting only currently rentable caches.
  const data = await vastStorageRequest("volumes?owner=me&type=all_volume");
  if (!Array.isArray(data.volumes) || data.volumes.some(row => !row || typeof row !== "object" || Array.isArray(row)))
    throw new Error("Volume inventory unavailable");
  return data.volumes;
}

// Discovery never allocates storage. The demand-only budget coordinator handles
// new volume creation under a global durable lease before worker launch.
export async function loadVastModelVolumes(profile: VastModelProfile) {
  if (!vastModelVolumesEnabled()) return { volumes: [], available: true };
  try {
    const owned = await readVastOwnedVolumes();
    const models = availableVastModelVolumes(owned, profile).filter(volume => affordableVastModelVolume(volume.storageHourlyUsd));
    // Existing full-model volumes stay preferred on their machines; runtime
    // volumes serve the remaining machines only when the switch is on.
    const runtime = vastRuntimeVolumesEnabled() ? availableVastRuntimeVolumes(owned, profile).filter(volume =>
      affordableVastRuntimeVolume(volume.storageHourlyUsd) && !models.some(model => model.machineId === volume.machineId)) : [];
    return { volumes: [...models, ...runtime], available: true };
  } catch {
    console.warn("Vast model-volume inventory unavailable");
    return { volumes: [], available: false };
  }
}
