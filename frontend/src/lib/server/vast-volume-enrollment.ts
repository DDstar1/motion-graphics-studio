import { affordableVastStorage } from "../vast-volume-price-policy.ts";
import "server-only";
import { adminClient } from "./admin.ts";
import { logVastWorkerEvent } from "./vast-worker-events.ts";
import { readVastOwnedInstances, readVastOwnedVolumes, vastStorageRequest, vastStorageRequirement } from "./vast-model-volumes.ts";
import { availableVastModelVolumes, availableVastRuntimeVolumes, vastModelVolumeLabel, vastRuntimeVolumeLabel, VAST_RUNTIME_VOLUME_PREFIX,
  vastModelVolumesEnabled, vastRuntimeVolumesEnabled, type VastModelProfile, type VastModelVolume, type VastStorageKind } from "../vast-model-volume-policy.ts";
import { parseVastVolumeBudgetState, reserveVastModelVolume, summarizeVastVolumeBudget,
  reconcileLiveVastStorageBudget, retainVastModelInstance,
  volumeBudgetAmount, VAST_VOLUME_QUOTE_HOURS, type VastVolumeBudgetState } from "../vast-volume-budget.ts";

const TABLE = "comfyTR_vast_volume_budget", LEASE_MS = 120_000;

// Operator qualification and startup/recovery hold this profile lease. Idle
// cleanup must not bypass it merely because every application job is terminal.
export async function profileMaintenanceReleased(profile: VastModelProfile) {
  try {
    const { data, error } = await adminClient().from("comfyTR_vast_startup_watchdog")
      .select("lease_until").eq("profile", profile).abortSignal(AbortSignal.timeout(5000)).maybeSingle();
    const until = Date.parse(data?.lease_until ?? "");
    return !error && !!data && Number.isFinite(until) && until <= Date.now();
  } catch { return false; }
}
export type VolumeEnrollment = {
  status: "disabled" | "lease_busy" | "reused" | "busy" | "unconfirmed" | "unsupported" | "budget_exceeded" | "limit_reached" | "preview" | "created" | "unavailable";
  volume?: VastModelVolume;
  budget?: ReturnType<typeof summarizeVastVolumeBudget>;
  quote?: { machineId: number; sizeGb: number; hourlyUsd: number; volumeOfferId: number };
};

const audit = async (profile: VastModelProfile, event: string, details: Record<string, unknown>) => {
  try { await logVastWorkerEvent({ profile, event, details }); }
  catch { console.warn("Vast volume audit deferred; durable budget state is retained"); }
};

export async function getVastModelVolumeBudget() {
  try {
    const [saved, owned, instances] = await Promise.all([
      adminClient().from(TABLE).select("state,budget_usd").eq("id", "models").single(), readVastOwnedVolumes(), readVastOwnedInstances(),
    ]);
    if (saved.error || !saved.data) throw new Error("Budget unavailable");
    const state = reconcileLiveVastStorageBudget(parseVastVolumeBudgetState(saved.data.state), owned, instances, Date.now());
    return { available: true, summary: summarizeVastVolumeBudget(state, Number(saved.data.budget_usd)) };
  } catch { return { available: false, summary: null }; }
}

// Only real demand calls this. Keep existing enrolled cold workers within the
// configured pool ceiling; never request a spare for a missing contract.
export async function getVastRetainedWorkerCount(workerLabelPrefix: string, maximum: number): Promise<number | null> {
  try {
    const [saved, instances] = await Promise.all([
      adminClient().from(TABLE).select("state").eq("id", "models")
        .abortSignal(AbortSignal.timeout(2000)).single(), readVastOwnedInstances(),
    ]);
    if (saved.error || !saved.data) return null;
    const state = parseVastVolumeBudgetState(saved.data.state);
    return Math.min(maximum, instances.filter(row => {
      const cache = state.instances?.[String(row.id)];
      return cache?.retained && cache.machineId === Number(row.machine_id) &&
        typeof row.label === "string" && row.label.startsWith(workerLabelPrefix);
    }).length);
  } catch { return null; }
}

// Every allocator (Standard, Enhanced and operator CLI) shares this lease and
// ledger. A provider request gets a durable reservation before it can be sent;
// timeouts never free that reservation or authorize a duplicate create.
export async function prepareVastModelVolume(profile: VastModelProfile, machineId: number, create = false,
  kind: VastStorageKind = "models"): Promise<VolumeEnrollment> {
  if (!vastModelVolumesEnabled()) return { status: "disabled" };
  if (kind === "runtime" && !vastRuntimeVolumesEnabled()) return { status: "disabled" };
  const available = (rows: Record<string, unknown>[]) => kind === "runtime"
    ? availableVastRuntimeVolumes(rows, profile) : availableVastModelVolumes(rows, profile);
  if (!Number.isSafeInteger(machineId) || machineId <= 0) return { status: "unavailable" };
  const admin = adminClient(), token = crypto.randomUUID(), now = Date.now();
  const claim = await admin.from(TABLE).update({ lease_token: token, lease_until: new Date(now + LEASE_MS).toISOString() })
    .eq("id", "models").lt("lease_until", new Date(now).toISOString()).select("state,budget_usd").maybeSingle();
  if (claim.error) return { status: "unavailable" };
  if (!claim.data) return { status: "lease_busy" };
  let attempted = false;
  try {
    const limit = Number(claim.data.budget_usd);
    const [liveVolumes, instances] = await Promise.all([readVastOwnedVolumes(), readVastOwnedInstances()]);
    let state: VastVolumeBudgetState = reconcileLiveVastStorageBudget(parseVastVolumeBudgetState(claim.data.state), liveVolumes, instances, Date.now(), true);
    const save = async () => {
      const saved = await admin.from(TABLE).update({ state, updated_at: new Date().toISOString(),
        lease_until: new Date(Date.now() + LEASE_MS).toISOString() }).eq("id", "models").eq("lease_token", token).select("id").maybeSingle();
      if (saved.error || !saved.data) throw new Error("Volume budget lease lost");
    };
    const ownsLease = async () => {
      const read = await admin.from(TABLE).select("lease_token,lease_until").eq("id", "models").single();
      return !read.error && read.data?.lease_token === token && Date.parse(read.data.lease_until) > Date.now() + 20_000;
    };
    let budget = summarizeVastVolumeBudget(state, limit);
    await save();
    let owned = await readVastOwnedVolumes();
    state = reconcileLiveVastStorageBudget(state, owned, await readVastOwnedInstances(), Date.now());
    budget = summarizeVastVolumeBudget(state, limit);
    await save();
    const volume = available(owned).find(row => row.machineId === machineId);
    if (volume && affordableVastStorage(volume.storageHourlyUsd, kind)) return { status: "reused", volume, budget };
    if (volume) return { status: "budget_exceeded", budget };
    // A legacy full-model volume on this machine is better than a new runtime one.
    if (kind === "runtime" && availableVastModelVolumes(owned, profile).some(row => row.machineId === machineId))
      return { status: "busy", budget };
    const label = kind === "runtime" ? vastRuntimeVolumeLabel(machineId) : vastModelVolumeLabel(profile, machineId);
    const { size: sizeGb, hostDisk } = vastStorageRequirement(profile, kind);
    if (kind === "runtime") {
      // Rollout limit on how many software volumes may exist at once
      // (VAST_RUNTIME_VOLUMES_MAX, default 1 for the single-machine trial).
      const raw = Number(process.env.VAST_RUNTIME_VOLUMES_MAX ?? 1);
      const maximum = Number.isSafeInteger(raw) && raw >= 0 ? raw : 1;
      const existing = new Set(owned.map(row => String(row.label ?? row.name ?? "")).filter(name => name.startsWith(VAST_RUNTIME_VOLUME_PREFIX)));
      for (const [name, reservation] of Object.entries(state.reservations)) if (reservation.kind === "runtime") existing.add(name);
      if (existing.size >= maximum) return { status: "limit_reached", budget };
    }
    if (owned.some(row => (row.label ?? row.name) === label)) return { status: "busy", budget };
    if (Object.values(state.known).some(row => row.label === label && row.machineId === machineId))
      return { status: "unconfirmed", budget };
    if (state.reservations[label]?.requestMayHaveStarted) return { status: "unconfirmed", budget };
    const results = await vastStorageRequest("volumes/search/", "POST", { machine_id: { eq: machineId }, external: { eq: false },
      disk_space: { gte: hostDisk }, allocated_storage: sizeGb, limit: 100, order: [["storage_cost", "asc"]] });
    if (!Array.isArray(results.offers)) throw new Error("Volume quotes unavailable");
    const quotes = (results.offers as Record<string, unknown>[]).flatMap(row => {
      const rate = volumeBudgetAmount(row.storage_cost), total = volumeBudgetAmount(row.storage_total_cost), id = Number(row.id);
      if (Number(row.machine_id) !== machineId || !Number.isSafeInteger(id) || id <= 0 ||
          !Number.isFinite(Number(row.disk_space)) || Number(row.disk_space) < hostDisk || rate === null) return [];
      const hourlyUsd = Math.max(rate * sizeGb / VAST_VOLUME_QUOTE_HOURS, total ?? 0);
      return [{ machineId, sizeGb, hourlyUsd, volumeOfferId: id }];
    }).sort((a, b) => a.hourlyUsd - b.hourlyUsd);
    const quote = quotes[0];
    if (!quote) return { status: "unsupported", budget };
    if (!affordableVastStorage(quote.hourlyUsd, kind)) return { status: "budget_exceeded", budget, quote };
    const reservation = { profile, machineId, label, sizeGb, hourlyUsd: quote.hourlyUsd,
      requestedAt: Date.now(), requestMayHaveStarted: false, ...(kind === "runtime" ? { kind } : {}) };
    if (!reserveVastModelVolume(state, reservation, limit)) {
      if (create) await audit(profile, "model_volume_budget_skipped", { machine_id: machineId, ...budget,
        proposed_hourly_usd: quote.hourlyUsd });
      return { status: "budget_exceeded", budget, quote };
    }
    if (!create) return { status: "preview", budget, quote };
    await save();
    await audit(profile, "model_volume_create_intent", { machine_id: machineId, volume_label: label, size_gb: sizeGb, kind,
      quoted_hourly_usd: quote.hourlyUsd, ...summarizeVastVolumeBudget(state, limit) });
    if (!await ownsLease()) throw new Error("Volume budget lease lost");
    reservation.requestMayHaveStarted = true;
    await save();
    if (!await ownsLease()) throw new Error("Volume budget lease lost");
    attempted = true;
    await vastStorageRequest("volumes/", "PUT", { id: quote.volumeOfferId, size: sizeGb, name: label });
    owned = await readVastOwnedVolumes();
    state = reconcileLiveVastStorageBudget(state, owned, await readVastOwnedInstances(), Date.now());
    budget = summarizeVastVolumeBudget(state, limit);
    await save();
    const allocated = available(owned).find(row => row.machineId === machineId);
    if (!allocated) return { status: "unconfirmed", budget, quote };
    await audit(profile, "model_volume_created", { machine_id: machineId, volume_id: allocated.id, kind,
      size_gb: sizeGb, storage_hourly_usd: allocated.storageHourlyUsd, populated: false, ...budget });
    return { status: "created", volume: allocated, budget, quote };
  } catch {
    console.warn("Vast volume allocation deferred; budget reservations remain protected");
    return { status: attempted ? "unconfirmed" : "unavailable" };
  } finally {
    await admin.from(TABLE).update({ lease_token: null, lease_until: new Date(0).toISOString() })
      .eq("id", "models").eq("lease_token", token);
  }
}

// New caches live on separate volumes. Only already enrolled legacy instance
// disks remain protected during migration; never enroll another stopped disk.
// Container deletion never deletes the independent model volume.
export async function parkVastModelInstances(profile: VastModelProfile, workerLabelPrefix: string) {
  const result = { retained: [] as number[], destroyed: [] as number[], deferred: [] as number[], unavailable: false };
  // Check before claiming the shared storage lease as well as before mutations.
  if (!await profileMaintenanceReleased(profile)) return { ...result, unavailable: true };
  const admin = adminClient(), token = crypto.randomUUID(), now = Date.now();
  const claim = await admin.from(TABLE).update({ lease_token: token, lease_until: new Date(now + LEASE_MS).toISOString() })
    .eq("id", "models").lt("lease_until", new Date(now).toISOString()).select("state,budget_usd").maybeSingle();
  if (claim.error || !claim.data) return { ...result, unavailable: true };
  try {
    const [owned, instances] = await Promise.all([readVastOwnedVolumes(), readVastOwnedInstances()]);
    const state = reconcileLiveVastStorageBudget(parseVastVolumeBudgetState(claim.data.state), owned, instances, Date.now(), true);
    const save = async () => {
      const saved = await admin.from(TABLE).update({ state, updated_at: new Date().toISOString(),
        lease_until: new Date(Date.now() + LEASE_MS).toISOString() }).eq("id", "models").eq("lease_token", token)
        .select("id").maybeSingle();
      if (saved.error || !saved.data) throw new Error("Storage budget lease lost");
    };
    const allowed = async () => {
      const [lease, jobs, maintenanceReleased] = await Promise.all([
        admin.from(TABLE).select("lease_token,lease_until").eq("id", "models").single(),
        admin.from("comfyTR_render_jobs").select("id").is("gpu_rental_id",null).in("status", ["submitting", "queued", "running"]).limit(1),
        profileMaintenanceReleased(profile),
      ]);
      return !lease.error && lease.data?.lease_token === token && Date.parse(lease.data.lease_until) > Date.now() + 20_000 &&
        !jobs.error && !jobs.data?.length && maintenanceReleased;
    };
    await save();
    // Keep committed caches first. New ones are admitted in provider ID order.
    const candidates = instances.filter(row => String(row.label ?? "").startsWith(workerLabelPrefix))
      .sort((a, b) => Number(!!state.instances?.[String(b.id)]?.retained) - Number(!!state.instances?.[String(a.id)]?.retained) || Number(a.id) - Number(b.id));
    for (const observed of candidates) {
      const id = Number(observed.id);
      try {
        const detail = await vastStorageRequest(`instances/${id}/`), latest = detail.instances as Record<string, unknown> | null;
        if (!latest || Number(latest.id) !== id || latest.machine_id !== observed.machine_id ||
            latest.label !== observed.label || !await allowed()) { result.deferred.push(id); continue; }
        const keep = !!state.instances?.[String(id)]?.retained;
        if (keep) retainVastModelInstance(state, latest, Date.now(), Number(claim.data.budget_usd));
        // Persist the storage commitment before asking the provider to stop.
        await save();
        if (!await allowed()) { result.deferred.push(id); continue; }
        if (keep) {
          await vastStorageRequest(`instances/${id}/`, "PUT", { state: "stopped" });
          result.retained.push(id);
          await audit(profile, "model_instance_retained", { instance_id: id, machine_id: latest.machine_id,
            ...summarizeVastVolumeBudget(state, Number(claim.data.budget_usd)) });
        } else {
          // Only uncommitted container disks may be deleted. Unknown outcomes
          // keep their cost in the ledger; DELETE never targets separate volumes.
          await vastStorageRequest(`instances/${id}/`, "DELETE");
          delete state.instances?.[String(id)];
          await save();
          result.destroyed.push(id);
          await audit(profile, "model_instance_container_removed", { instance_id: id, machine_id: latest.machine_id,
            reason: "separate_volume_policy" });
        }
      } catch { result.deferred.push(id); }
    }
    return { ...result, budget: summarizeVastVolumeBudget(state, Number(claim.data.budget_usd)) };
  } catch {
    console.warn("Vast cache retention deferred; existing model disks are protected");
    return { ...result, unavailable: true };
  } finally {
    await admin.from(TABLE).update({ lease_token: null, lease_until: new Date(0).toISOString() })
      .eq("id", "models").eq("lease_token", token);
  }
}
