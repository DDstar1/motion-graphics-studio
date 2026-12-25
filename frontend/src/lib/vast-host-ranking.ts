export const VAST_HOST_RANKING_VERSION = 9;

type Row = Record<string, unknown>;
type Profile = "standard" | "enhanced";
export type VastHostHistory = {
  completedRenders: number;
  lastSuccessAt: number;
  startupFailures: number;
  lastStartupFailureAt: number;
  successfulResumes: number;
  failedResumes: number;
  coldStartMs: number[];
  resumeMs: number[];
};

export type VastStartupTiming = { kind: "cold_start" | "resume"; instance_id: number; machine_id: number;
  started_at_ms: number; ready_at_ms: number; duration_ms: number; source: "provider_allocation" | "demand_resume" };

const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const id = (value: unknown): number | null => {
  const n = typeof value === "number" || typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const amount = (value: unknown): number | null => {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const at = (value: unknown) => typeof value === "string" ? Date.parse(value) : NaN;
const STARTUP_LIMIT_MS = 90 * 60_000;
export function medianVastStartup(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function vastStartupTiming(worker: { instance_id: number; machine_id: number | null; allocated_at_ms?: number },
  queuedAt: string, resume: { instanceId?: number; startedAt?: number } | undefined, now: number): VastStartupTiming | null {
  if (!id(worker.instance_id) || !id(worker.machine_id)) return null;
  const waking = resume?.instanceId === worker.instance_id && typeof resume.startedAt === "number";
  const started = waking ? resume!.startedAt : worker.allocated_at_ms;
  // An old warm worker's rental age is not its startup time. Only a new rental
  // belonging to this request or this exact instance's wake cycle is measurable.
  if (typeof started !== "number" || !Number.isFinite(started) || started <= 0 ||
      (!waking && (!Number.isFinite(at(queuedAt)) || started < at(queuedAt) - 10_000)) ||
      started >= now || now - started > STARTUP_LIMIT_MS) return null;
  return { kind: waking ? "resume" : "cold_start", instance_id: worker.instance_id, machine_id: worker.machine_id!,
    started_at_ms: started, ready_at_ms: now, duration_ms: now - started,
    source: waking ? "demand_resume" : "provider_allocation" };
}

// Worker-recovery records that point at the host rather than the job or the
// owner. They count like startup failures until the machine completes a render,
// and only for a week so a machine that is never chosen again can return.
export const VAST_HOST_FAULT_REASONS = ["idle_worker_unresponsive", "failed", "heartbeat_lost", "stage_stalled", "handoff_undelivered"];
export const VAST_HOST_FAULT_WINDOW_MS = 7 * 24 * 60 * 60_000;
export function recoveryFaultEvents(rows: Row[], now: number): Row[] {
  return rows.flatMap(row => {
    const machine = id(row.machine_id), instance = id(row.instance_id), time = at(row.requested_at);
    if (!machine || !instance || !VAST_HOST_FAULT_REASONS.includes(String(row.reason)) ||
        !Number.isFinite(time) || time <= 0 || now - time > VAST_HOST_FAULT_WINDOW_MS) return [];
    return [{ event: "startup_failure_detected", event_key: `recovery:${instance}:${row.reason}`, instance_id: instance,
      occurred_at: row.requested_at, details: { machine_id: machine, reason: row.reason, source: "worker_recovery" } }];
  });
}

// Only completed deliveries prove rendering worked. Polls, ready health checks,
// cancellations, and provider/API errors are not completed renders or host faults.
export function buildVastHostHistory(jobs: Row[], events: Row[], profile: Profile, now: number) {
  const history = new Map<number, VastHostHistory>(), instances = new Map<number, number>();
  const validTime = (time: number) => Number.isFinite(time) && time > 0 && time <= now + 60_000;
  const entry = (machine: number) => {
    let value = history.get(machine);
    if (!value) {
      value = { completedRenders: 0, lastSuccessAt: 0, startupFailures: 0, lastStartupFailureAt: 0,
        successfulResumes: 0, failedResumes: 0, coldStartMs: [], resumeMs: [] };
      history.set(machine, value);
    }
    return value;
  };
  const seenJobs = new Set<unknown>();
  const startupSamples = new Map<string, { machine: number; kind: string; duration: number }>();
  for (const job of jobs) {
    if (job.status !== "completed" || job.render_profile !== profile || !validTime(at(job.completed_at))) continue;
    const worker = record(record(job.worker_metadata).vast_worker);
    const machine = id(worker.machine_id), instance = id(worker.instance_id);
    if (!machine) continue;
    if (instance) instances.set(instance, machine);
    if (!job.id || seenJobs.has(job.id)) continue;
    seenJobs.add(job.id);
    const value = entry(machine);
    value.completedRenders++;
    value.lastSuccessAt = Math.max(value.lastSuccessAt, at(job.completed_at));
    const timing = record(record(job.worker_metadata).vast_startup_timing);
    const duration = amount(timing.duration_ms), began = amount(timing.started_at_ms), ready = amount(timing.ready_at_ms);
    const cold = timing.kind === "cold_start" && timing.source === "provider_allocation";
    const wake = timing.kind === "resume" && timing.source === "demand_resume";
    if (instance && id(timing.instance_id) === instance && id(timing.machine_id) === machine && (cold || wake) &&
        duration !== null && duration > 0 && duration <= STARTUP_LIMIT_MS && began !== null && ready !== null &&
        Math.abs(ready - began - duration) < 1 && ready <= at(job.completed_at) && validTime(ready)) {
      const key = `${instance}:${cold ? "cold" : began}`;
      const previous = startupSamples.get(key);
      if (!previous || duration < previous.duration) startupSamples.set(key, { machine, kind: String(timing.kind), duration });
    }
  }
  for (const sample of startupSamples.values())
    (sample.kind === "cold_start" ? entry(sample.machine).coldStartMs : entry(sample.machine).resumeMs).push(sample.duration);
  // Legacy availability observations provide instance-to-machine identity only;
  // an available/rentable observation is never a successful wake or render.
  for (const event of events) {
    if (!validTime(at(event.occurred_at))) continue;
    const details = record(event.details), identity = record(details.identity);
    const machine = id(details.machine_id) ?? id(identity.machineId), instance = id(event.instance_id);
    if (machine && instance && !instances.has(instance)) instances.set(instance, machine);
  }
  const failedInstances = new Set<number>(), failedResumes = new Set<number>(), wakeEvents = new Set<unknown>();
  for (const event of events) {
    const time = at(event.occurred_at);
    if (!validTime(time)) continue;
    const details = record(event.details), instance = id(event.instance_id);
    const machine = id(details.machine_id) ?? (instance ? instances.get(instance) : undefined);
    if (!machine) continue;
    const value = entry(machine);
    if (["startup_failure_detected", "startup_worker_removed"].includes(String(event.event))) {
      value.lastStartupFailureAt = Math.max(value.lastStartupFailureAt, time);
      if (instance && !failedInstances.has(instance)) { value.startupFailures++; failedInstances.add(instance); }
    }
    if (event.event === "worker_ready" && details.kind === "resume" && event.event_key && !wakeEvents.has(event.event_key)) {
      value.successfulResumes++;
      wakeEvents.add(event.event_key);
    }
    if (event.event === "worker_removed" && details.purpose === "failed_demand_resume" && instance && !failedResumes.has(instance)) {
      value.failedResumes++;
      failedResumes.add(instance);
    }
  }
  return history;
}

export function rankVastOffers(offers: Row[], history: Map<number, VastHostHistory>, options: {
  now: number; modelBytes: number; diskGb: number; modelVolumeMachines?: ReadonlySet<number>; modelVolumeContainerGb?: number;
  /** Machines with a reusable 12 GB software volume; they keep full temporary disk. */
  runtimeVolumeMachines?: ReadonlySet<number>;
  modelVolumeMonthlyUsd?: ReadonlyMap<number, number>; nonDatacenterOnly?: boolean; costFirst?: boolean;
}) {
  const ranked = offers.flatMap(offer => {
    const datacenter = offer.datacenter === true || Number(offer.hosting_type) === 1;
    if (options.nonDatacenterOnly && datacenter) return [];
    const machineId = id(offer.machine_id), hourlyUsd = amount(offer.dph_total);
    if (!machineId || hourlyUsd === null || hourlyUsd <= 0) return [];
    const previous = history.get(machineId);
    const lastSuccess = previous?.lastSuccessAt ?? 0;
    // Evidence never ages out. A completed render after the latest startup
    // fault resolves that fault; elapsed time by itself does not resolve it.
    const proven = (previous?.completedRenders ?? 0) > 0 ? 1 : 0;
    const unresolvedStartupFailure = !!previous && previous.lastStartupFailureAt > lastSuccess;
    const verified = offer.verified === true || offer.verification === "verified";
    const verification = verified ? (offer.datacenter === true || Number(offer.hosting_type) === 1 ? 3 : 2)
      : offer.verification === "deverified" ? 0 : 1;
    const reliability = amount(offer.reliability);
    const downloadRate = amount(offer.inet_down_cost), storageRate = amount(offer.storage_cost);
    // dph_total already includes the quote's allocated storage. Do not add that
    // storage twice. This comparison assumes one running hour plus a fresh model
    // transfer, not an invoice or a promise about a particular render duration.
    const firstHourUsd = downloadRate === null ? null : hourlyUsd + downloadRate * options.modelBytes / 1e9;
    const fullModelVolume = options.modelVolumeMachines?.has(machineId) === true;
    const retainedModelVolume = fullModelVolume || options.runtimeVolumeMachines?.has(machineId) === true;
    const containerDiskGb = fullModelVolume ? options.modelVolumeContainerGb ?? options.diskGb : options.diskGb;
    const storageMonthlyUsd = storageRate === null ? null : storageRate * containerDiskGb;
    const modelStorageMonthlyUsd = options.modelVolumeMonthlyUsd?.get(machineId) ?? null;
    return [{ offer, machineId, proven, unresolvedStartupFailure, retainedModelVolume, verification,
      reliabilityBand: reliability !== null && reliability <= 1 ? Math.floor(reliability * 100) : 0,
      hourlyUsd, firstHourUsd, storageMonthlyUsd, modelStorageMonthlyUsd, containerDiskGb, completedRenders: previous?.completedRenders ?? 0,
      coldStartMedianMs: medianVastStartup(previous?.coldStartMs ?? []), coldStartSamples: previous?.coldStartMs.length ?? 0,
      resumeMedianMs: medianVastStartup(previous?.resumeMs ?? []), resumeSamples: previous?.resumeMs.length ?? 0,
      successfulResumes: previous?.successfulResumes ?? 0, failedResumes: previous?.failedResumes ?? 0 }];
  });
  const price = (a: number | null, b: number | null) => a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b;
  // Owner rule (2026-12-24): hosts with a persistent model volume rank first
  // (they skip the ~20 min model download), then verified before unverified,
  // then cheapest hourly rate. Unresolved startup faults go last.
  return ranked.sort((a, b) => Number(a.unresolvedStartupFailure) - Number(b.unresolvedStartupFailure) ||
    Number(b.retainedModelVolume) - Number(a.retainedModelVolume) ||
    (options.costFirst ? price(a.firstHourUsd, b.firstHourUsd) || a.hourlyUsd - b.hourlyUsd || price(a.storageMonthlyUsd, b.storageMonthlyUsd) :
      Number(b.verification >= 2) - Number(a.verification >= 2) || a.hourlyUsd - b.hourlyUsd) ||
    b.proven - a.proven || b.verification - a.verification ||
    price(a.modelStorageMonthlyUsd, b.modelStorageMonthlyUsd) ||
    (a.proven && b.proven ? price(a.coldStartMedianMs, b.coldStartMedianMs) : 0) ||
    b.reliabilityBand - a.reliabilityBand ||
    (options.costFirst ? 0 : price(a.firstHourUsd, b.firstHourUsd) || a.hourlyUsd - b.hourlyUsd || price(a.storageMonthlyUsd, b.storageMonthlyUsd)) ||
    b.successfulResumes - a.successfulResumes || a.failedResumes - b.failedResumes ||
    (a.proven && b.proven ? price(a.resumeMedianMs, b.resumeMedianMs) : 0) ||
    (amount(b.offer.inet_down) ?? 0) - (amount(a.offer.inet_down) ?? 0) ||
    (amount(b.offer.disk_bw) ?? 0) - (amount(a.offer.disk_bw) ?? 0) ||
    (id(a.offer.id) ?? a.machineId) - (id(b.offer.id) ?? b.machineId));
}
