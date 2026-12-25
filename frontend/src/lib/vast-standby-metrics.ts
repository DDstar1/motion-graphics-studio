export const STANDBY_INTERVAL_MS = 10 * 60_000;
export type WorkerEvent = {
  event: string; occurred_at?: string; instance_id?: number | null;
  profile?: string;
  duration_ms?: number | null; estimated_cost_usd?: number | null;
  observed_seconds?: number | null; unpriced_seconds?: number | null;
  details?: Record<string, unknown>;
};
export type CostSample = { at: number; status: string; standby: boolean; hourly: number | null };
export type ProviderWorkerPrice = {
  gpu_hourly_usd: number | null; storage_hourly_usd: number | null; total_hourly_usd: number | null;
};

const amount = (value: unknown): number | null => {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};

export function standbyCostSample(worker: Record<string, unknown>, standby: boolean, now: number,
  storageMonthlyPerGb?: string, providerPrice?: ProviderWorkerPrice): CostSample {
  const status = String(worker.actual_status);
  let hourly: number | null = null;
  const rate = Number(worker.dph_total);
  if (["running", "loading"].includes(status) && worker.dph_total != null && Number.isFinite(rate) && rate >= 0) hourly = rate;
  if (["stopped", "exited"].includes(status) && storageMonthlyPerGb?.trim()) {
    const storage = Number(storageMonthlyPerGb), disk = Number(worker.disk_space);
    if (Number.isFinite(storage) && storage >= 0 && Number.isFinite(disk) && disk > 0) hourly = storage * disk / 730;
  }
  // The instance endpoint's current-state prices include stopped disk charges;
  // dph_total is a running quote and must never stand in for sleeping storage.
  const current = worker.instance && typeof worker.instance === "object" ? worker.instance as Record<string, unknown> : undefined;
  const providerHourly = amount(providerPrice?.total_hourly_usd ?? current?.discountedTotalPerHour ?? current?.totalHour);
  if (providerHourly !== null && ["running", "loading", "stopped", "exited"].includes(status)) hourly = providerHourly;
  return { at: now, status, standby, hourly };
}

export function estimateStandbyInterval(previous: CostSample | undefined, current: CostSample) {
  const elapsed = previous ? Math.max(0, (current.at - previous.at) / 1000) : 0;
  // Do not extrapolate through scheduler outages, status transitions or rendering.
  const covered = !!previous && elapsed <= STANDBY_INTERVAL_MS / 1000 * 2 &&
    previous.standby && current.standby && previous.status === current.status && previous.hourly !== null;
  return { estimated_cost_usd: covered ? previous.hourly! * elapsed / 3600 : null,
    observed_seconds: covered ? elapsed : 0,
    unpriced_seconds: current.standby && previous?.standby && !covered ? elapsed : 0 };
}

export function summarizeStandbyEvents(events: WorkerEvent[], days: number) {
  const startups = events.filter(e => e.event === "worker_ready" && e.details?.kind === "cold_start" && e.duration_ms != null);
  const resumes = events.filter(e => e.event === "worker_ready" && e.details?.kind === "resume" && e.duration_ms != null);
  const replacements = events.filter(e => e.event === "worker_removed" || e.event === "startup_worker_removed");
  const sum = (field: "estimated_cost_usd" | "observed_seconds" | "unpriced_seconds") =>
    events.filter(e => e.event === "worker_sample").reduce((total, e) => total + Number(e[field] ?? 0), 0);
  const cost = sum("estimated_cost_usd"), observed = sum("observed_seconds");
  const checkTimes = events.filter(e => ["check_started", "check_completed"].includes(e.event))
    .map(e => Date.parse(e.occurred_at ?? "")).filter(Number.isFinite);
  const historyDays = checkTimes.length > 1 ? (Math.max(...checkTimes) - Math.min(...checkTimes)) / 86400_000 : 0;
  const mean = (rows: WorkerEvent[]) => rows.length ? rows.reduce((n, e) => n + Number(e.duration_ms), 0) / rows.length / 1000 : null;
  const timestamp = (event: WorkerEvent) => Date.parse(event.occurred_at ?? "") || 0;
  const latest = (rows: WorkerEvent[]) => rows.reduce<WorkerEvent | undefined>((last, event) =>
    !last || timestamp(event) > timestamp(last) ? event : last, undefined);
  const workerIds = [...new Set(events.flatMap(event => event.instance_id == null ? [] : [event.instance_id]))];
  const workers = workerIds.flatMap(instanceId => {
    const rows = events.filter(event => event.instance_id === instanceId);
    const observed = latest(rows.filter(event => ["worker_sample", "passive_availability", "worker_check", "worker_price"].includes(event.event)));
    const removed = latest(rows.filter(event => ["worker_removed", "startup_worker_removed"].includes(event.event) ||
      (event.event === "worker_missing" && event.details?.reason === "confirmed_gone")));
    if (removed && (!observed || timestamp(removed) >= timestamp(observed))) return [];
    const availability = latest(rows.filter(event => event.event === "passive_availability"));
    const inventory = latest(rows.filter(event => event.event === "model_inventory"));
    const price = latest(rows.filter(event => event.event === "worker_price"));
    const sample = latest(rows.filter(event => event.event === "worker_sample"));
    const check = latest(rows.filter(event => event.event === "worker_check"));
    const missing = latest(rows.filter(event => event.event === "worker_missing" && event.details?.reason === "listing_missing_unconfirmed"));
    const listingMissing = !!missing && (!observed || timestamp(missing) > timestamp(observed));
    const runtimeTimes = rows.flatMap(event => {
      const value = event.event === "worker_ready" ? event.occurred_at :
        event.event === "worker_check" ? event.details?.last_runtime_verified_at : undefined;
      return typeof value === "string" && Number.isFinite(Date.parse(value)) ? [value] : [];
    });
    const runtimeReadyAt = runtimeTimes.reduce<string | null>((last, value) => !last || Date.parse(value) > Date.parse(last) ? value : last, null);
    const inventoryState = String(inventory?.details?.state ?? "unknown");
    const availabilityState = String(availability?.details?.availability ?? "unknown");
    return [{ instance_id: instanceId, profile: observed?.profile ?? "standard",
      observed_at: listingMissing ? missing.occurred_at ?? null : observed?.occurred_at ?? null,
      status: listingMissing ? "listing_missing_unconfirmed" : String(price?.details?.status ?? sample?.details?.status ?? check?.details?.result ?? "unknown"),
      availability: !listingMissing && ["available", "unavailable"].includes(availabilityState) ? availabilityState : "unknown",
      availability_at: listingMissing ? missing.occurred_at ?? null : availability?.occurred_at ?? null,
      availability_reason: listingMissing ? "provider_listing_missing" : String(availability?.details?.reason ?? "not_checked"),
      inventory_state: ["present", "missing"].includes(inventoryState) ? inventoryState : "unknown",
      inventory_at: inventory?.occurred_at ?? null, present_files: amount(inventory?.details?.present_files),
      expected_files: amount(inventory?.details?.expected_files), model_bytes: amount(inventory?.details?.bytes),
      last_runtime_ready_at: runtimeReadyAt,
      storage_hourly_usd: amount(price?.details?.storage_hourly_usd),
      gpu_hourly_usd: amount(price?.details?.gpu_hourly_usd),
      total_hourly_usd: amount(price?.details?.total_hourly_usd), price_at: price?.occurred_at ?? null }];
  }).sort((a, b) => b.instance_id - a.instance_id);

  // A provider snapshot is cumulative for one worker/day. Repeated polling
  // replaces that snapshot rather than counting the same charges again.
  const billed = new Map<string, WorkerEvent>();
  for (const event of events) {
    const day = event.details?.day;
    if (event.event !== "billing_snapshot" || event.instance_id == null || typeof day !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) || amount(event.details?.total_usd) === null) continue;
    const key = `${event.instance_id}:${day}`, previous = billed.get(key);
    if (!previous || timestamp(event) > timestamp(previous)) billed.set(key, event);
  }
  const billing = [...billed.values()];
  const billedSum = (field: string) => billing.length ? billing.reduce((total, event) => total + (amount(event.details?.[field]) ?? 0), 0) : null;
  const billingTimes = billing.map(event => timestamp(event)).filter(Boolean);
  return { days, checks: events.filter(e => e.event === "check_started").length,
    checks_skipped: events.filter(e => e.event === "check_skipped").length,
    resume_retries: events.filter(e => ["resume_retry", "resume_retry_requested", "demand_resume_retry"].includes(e.event)).length,
    resume_requests: events.filter(e => e.event === "resume_requested").length,
    replacement_requests: events.filter(e => ["replacement_requested", "startup_replacement_requested"].includes(e.event)).length,
    replacements: replacements.length, replacements_per_day: historyDays > 0 ? replacements.length / historyDays : null,
    measured_history_days: historyDays,
    cold_starts_measured: startups.length, average_cold_start_seconds: mean(startups),
    resumes_measured: resumes.length, average_resume_seconds: mean(resumes),
    estimated_standby_cost_usd: cost,
    average_cost_per_observed_standby_hour_usd: observed ? cost / (observed / 3600) : null,
    observed_standby_seconds: observed, unpriced_standby_seconds: sum("unpriced_seconds"),
    workers,
    provider_billed_total_usd: billedSum("total_usd"), provider_billed_gpu_usd: billedSum("gpu_usd"),
    provider_billed_storage_usd: billedSum("storage_usd"), provider_billed_network_usd: billedSum("network_usd"),
    provider_billing_worker_days: billing.length,
    provider_billing_incomplete_worker_days: billing.filter(event => event.details?.complete !== true).length,
    provider_billing_reported_at: billingTimes.length ? new Date(Math.max(...billingTimes)).toISOString() : null,
    cost_note: "Standby spend is a sampled estimate excluding rendering, bandwidth and separate retained model volumes. Volume storage prices appear in enrollment and recruitment events. Provider current-state prices include sleeping instance storage when available. State changes and polling gaps are unpriced; preparation timings may have ten-minute resolution.",
    billing_note: "Provider charges cover the whole worker, including rendering and network traffic, for reported UTC days. Separate retained model volumes are billed independently. These charges are separate from standby estimates, may be rounded or delayed, and are not a final invoice. The first reported day may begin before the selected period.",
  };
}
