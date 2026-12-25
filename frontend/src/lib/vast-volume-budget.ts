import { vastModelVolumeLabel, vastRuntimeVolumeLabel, type VastModelProfile, type VastStorageKind } from "./vast-model-volume-policy.ts";

export const VAST_VOLUME_MONTHLY_BUDGET_USD = 10;
// Vast quotes GB/month using 720 hours. Reserve a full 31-day calendar month.
export const VAST_VOLUME_BUDGET_HOURS = 744;
export const VAST_VOLUME_QUOTE_HOURS = 720;
export const VAST_VOLUME_SETTLEMENT_GRACE_MS = 120_000;
type Row = Record<string, unknown>;
export type VastVolumeReservation = {
  profile: VastModelProfile; machineId: number; label: string; sizeGb: number;
  hourlyUsd: number; requestedAt: number; requestMayHaveStarted: boolean; volumeId?: number;
  /** Absent for legacy full-model reservations. */
  kind?: VastStorageKind;
};
export type VastVolumeBudgetState = {
  version: 1;
  known: Record<string, { hourlyUsd: number; lastSeenAt: number; label?: string; machineId?: number }>;
  reservations: Record<string, VastVolumeReservation>;
  // Optional for compatibility with ledgers written before disk retention.
  instances?: Record<string, { hourlyUsd: number; lastSeenAt: number; machineId: number;
    sizeGb: number; label: string; retained: boolean }>;
};
export const volumeBudgetAmount = (value: unknown): number | null => {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const positive = (n: unknown) => Number.isSafeInteger(Number(n)) && Number(n) > 0;
const record = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const monthlyMicros = (hourly: number) => Math.ceil(hourly * VAST_VOLUME_BUDGET_HOURS * 1e6 - 1e-7);

export function parseVastVolumeBudgetState(input: unknown): VastVolumeBudgetState {
  if (!record(input) || input.version !== 1 || !record(input.known) || !record(input.reservations))
    throw new Error("Volume budget state unavailable");
  for (const [id, row] of Object.entries(input.known))
    if (!positive(id) || !record(row) || volumeBudgetAmount(row.hourlyUsd) === null || volumeBudgetAmount(row.lastSeenAt) === null ||
        row.label !== undefined && typeof row.label !== "string" || row.machineId !== undefined && !positive(row.machineId))
      throw new Error("Invalid known volume pricing");
  if (input.instances !== undefined && !record(input.instances)) throw new Error("Invalid retained-instance state");
  for (const [id, row] of Object.entries(input.instances ?? {}))
    if (!positive(id) || !record(row) || volumeBudgetAmount(row.hourlyUsd) === null ||
        volumeBudgetAmount(row.lastSeenAt) === null || !positive(row.machineId) ||
        volumeBudgetAmount(row.sizeGb) === null || Number(row.sizeGb) <= 0 ||
        typeof row.label !== "string" || typeof row.retained !== "boolean")
      throw new Error("Invalid retained-instance pricing");
  for (const [label, row] of Object.entries(input.reservations)) {
    if (!record(row) || !["standard", "enhanced"].includes(String(row.profile)) || !positive(row.machineId) ||
        row.kind !== undefined && !["models", "runtime"].includes(String(row.kind)) ||
        row.label !== label || label !== (row.kind === "runtime" ? vastRuntimeVolumeLabel(Number(row.machineId))
          : vastModelVolumeLabel(row.profile as VastModelProfile, Number(row.machineId))) ||
        !positive(row.sizeGb) || volumeBudgetAmount(row.hourlyUsd) === null || volumeBudgetAmount(row.requestedAt) === null ||
        typeof row.requestMayHaveStarted !== "boolean" || row.volumeId !== undefined && !positive(row.volumeId))
      throw new Error("Invalid volume reservation");
  }
  return structuredClone(input) as VastVolumeBudgetState;
}

export function reconcileVastVolumeBudget(input: VastVolumeBudgetState, owned: Row[], now: number, releaseUnattempted = false) {
  const state = parseVastVolumeBudgetState(input), ids = new Set<number>();
  for (const row of owned) {
    const id = Number(row.id), hourlyUsd = volumeBudgetAmount(row.storage_total_cost);
    if (!positive(id) || ids.has(id) || hourlyUsd === null) throw new Error("Incomplete owned-volume pricing");
    ids.add(id);
    const label = row.label ?? row.name;
    state.known[String(id)] = { hourlyUsd, lastSeenAt: now,
      ...(typeof label === "string" ? { label } : {}), ...(positive(row.machine_id) ? { machineId: Number(row.machine_id) } : {}) };
  }
  for (const [label, reservation] of Object.entries(state.reservations)) {
    const matching = owned.filter(row => (row.label ?? row.name) === label && Number(row.machine_id) === reservation.machineId &&
      Number(row.disk_space ?? row.size) >= reservation.sizeGb);
    if (matching.length > 1) throw new Error("Ambiguous volume allocation");
    if (matching.length === 1) {
      reservation.volumeId = Number(matching[0].id);
      reservation.requestMayHaveStarted = true;
    } else if (releaseUnattempted && !reservation.requestMayHaveStarted) delete state.reservations[label];
  }
  // A missing row is not proof that a previously billed contract was deleted.
  // Retain its last known rate until an operator reconciles the disappearance.
  return state;
}

export function vastInstanceStorageQuote(row: Row, now: number) {
  const rate = volumeBudgetAmount(row.storage_cost), total = volumeBudgetAmount(row.storage_total_cost);
  const sizeGb = volumeBudgetAmount(row.disk_space);
  if (!positive(row.id) || !positive(row.machine_id) || sizeGb === null || sizeGb <= 0 ||
      typeof row.label !== "string" || rate === null && total === null)
    throw new Error("Incomplete instance-storage pricing");
  return { hourlyUsd: Math.max((rate ?? 0) * sizeGb / VAST_VOLUME_QUOTE_HOURS, total ?? 0),
    lastSeenAt: now, machineId: Number(row.machine_id), sizeGb, label: row.label, retained: false };
}

export function reconcileVastInstanceStorage(input: VastVolumeBudgetState, owned: Row[], now: number) {
  const state = parseVastVolumeBudgetState(input), ids = new Set<number>();
  state.instances ??= {};
  for (const row of owned) {
    const id = Number(row.id);
    if (!positive(id) || ids.has(id)) throw new Error("Incomplete instance inventory");
    ids.add(id);
    const previous = state.instances[String(id)];
    // Account for every stopped disk, including other applications. A retained
    // cache keeps its commitment while running, so waking cannot free allowance.
    if (!previous && !["exited", "stopped"].includes(String(row.actual_status))) continue;
    const quote = vastInstanceStorageQuote(row, now);
    if (previous && previous.machineId !== quote.machineId) throw new Error("Retained instance identity changed");
    state.instances[String(id)] = { ...quote, retained: previous?.retained ?? false };
  }
  // Missing contracts retain their last known cost until confirmed deletion.
  return state;
}

/** Complete live API snapshots determine holdings; only uncertain purchases remain reserved. */
export function reconcileLiveVastStorageBudget(input: VastVolumeBudgetState, volumes: Row[], instances: Row[], now: number, releaseUnattempted = false) {
  const state = parseVastVolumeBudgetState(input), ownedIds = new Set(instances.map(row => String(row.id)));
  state.known = {};
  state.instances = Object.fromEntries(Object.entries(state.instances ?? {}).filter(([id]) => ownedIds.has(id)));
  const live = reconcileVastVolumeBudget(state, volumes, now, releaseUnattempted);
  // Briefly keep a settled receipt across provider visibility lag, then retire
  // it. Unknown outcomes stay reserved until an actual volume is observed.
  for (const [label, reservation] of Object.entries(live.reservations))
    if (reservation.volumeId && now - reservation.requestedAt >= VAST_VOLUME_SETTLEMENT_GRACE_MS) delete live.reservations[label];
  return reconcileVastInstanceStorage(live, instances, now);
}

export function retainVastModelInstance(state: VastVolumeBudgetState, row: Row, now: number,
  limit = VAST_VOLUME_MONTHLY_BUDGET_USD) {
  const quote = vastInstanceStorageQuote(row, now), id = String(row.id), previous = state.instances?.[id];
  if (previous && previous.machineId !== quote.machineId) throw new Error("Retained instance identity changed");
  const candidate = parseVastVolumeBudgetState(state);
  candidate.instances ??= {};
  candidate.instances[id] = { ...quote, retained: true };
  const budget = summarizeVastVolumeBudget(candidate, limit);
  // A price change must not silently destroy an already promised cache.
  if (!previous?.retained && budget.projected_monthly_usd > limit) return false;
  state.instances = candidate.instances;
  return true;
}

export function summarizeVastVolumeBudget(state: VastVolumeBudgetState, configuredLimit: number = VAST_VOLUME_MONTHLY_BUDGET_USD) {
  if (!Number.isFinite(configuredLimit) || configuredLimit < 0 || configuredLimit > VAST_VOLUME_MONTHLY_BUDGET_USD)
    throw new Error("Invalid volume budget limit");
  let known = 0, disks = 0, reserved = 0, pending = 0;
  for (const volume of Object.values(state.known)) known += monthlyMicros(volume.hourlyUsd);
  for (const instance of Object.values(state.instances ?? {})) disks += monthlyMicros(instance.hourlyUsd);
  for (const reservation of Object.values(state.reservations)) {
    if (reservation.volumeId && state.known[String(reservation.volumeId)]) continue;
    reserved += monthlyMicros(reservation.hourlyUsd); pending++;
  }
  const limit = Math.floor(configuredLimit * 1e6);
  return { limit_usd: configuredLimit, period_hours: VAST_VOLUME_BUDGET_HOURS,
    known_monthly_usd: known / 1e6, reserved_monthly_usd: reserved / 1e6,
    instance_monthly_usd: disks / 1e6,
    retained_instances: Object.values(state.instances ?? {}).filter(row => row.retained).length,
    projected_monthly_usd: (known + disks + reserved) / 1e6,
    remaining_monthly_usd: Math.max(0, limit - known - disks - reserved) / 1e6,
    known_volumes: Object.keys(state.known).length, pending_allocations: pending };
}

export function reserveVastModelVolume(state: VastVolumeBudgetState, reservation: VastVolumeReservation, limit = VAST_VOLUME_MONTHLY_BUDGET_USD) {
  parseVastVolumeBudgetState({ version: 1, known: {}, reservations: { [reservation.label]: reservation } });
  if (state.reservations[reservation.label]) return false;
  const budget = summarizeVastVolumeBudget(state, limit);
  if (Math.round(budget.projected_monthly_usd * 1e6) + monthlyMicros(reservation.hourlyUsd) > Math.floor(limit * 1e6)) return false;
  state.reservations[reservation.label] = reservation;
  return true;
}

export type VastVolumeBudgetSummary = ReturnType<typeof summarizeVastVolumeBudget>;
