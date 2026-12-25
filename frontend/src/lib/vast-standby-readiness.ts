export function standbyIdleReady(health: Record<string, unknown>) {
  return health.ready === true && health.busy === false && health.profile === "standard" &&
    health.protocol === 1 && Array.isArray(health.active_job_ids) && health.active_job_ids.length === 0;
}

// Recheck admission after health and after the audit write: a user may submit a
// render while either request is in flight. Dispatch also observes this lease.
export async function sleepCheckedStandby(deps: {
  health: () => Promise<Record<string, unknown>>;
  allowed: () => Promise<boolean>;
  releasePreparation: () => Promise<void>;
  recordIntent: () => Promise<void>;
  stop: () => Promise<void>;
  recordRequested: () => Promise<void>;
}) {
  if (!standbyIdleReady(await deps.health())) return "protected";
  if (!(await deps.allowed())) return "protected";
  await deps.releasePreparation();
  await deps.recordIntent();
  if (!(await deps.allowed())) return "protected";
  await deps.stop();
  await deps.recordRequested();
  return "sleep_requested";
}

// A bounded poll inside one cron HTTP request, not a background scheduler.
export async function waitForStandbyReady(deps: {
  observe: () => Promise<Record<string, unknown> | null>;
  allowed: () => Promise<boolean>;
  now: () => number;
  pause: () => Promise<void>;
}, timeoutMs = 60_000) {
  const deadline = deps.now() + timeoutMs;
  while (deps.now() < deadline) {
    if (!(await deps.allowed())) return "protected";
    const health = await deps.observe();
    if (health?.busy === true || (Array.isArray(health?.active_job_ids) && health.active_job_ids.length)) return "protected";
    if (health && standbyIdleReady(health)) return "ready";
    await deps.pause();
  }
  return "waking";
}
