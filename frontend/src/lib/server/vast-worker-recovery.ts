import "server-only";
import { adminClient } from "./admin.ts";
import { clipweaveWorkerRequest } from "../clipweave-worker-client.ts";
import { readVastOwnedInstances, vastStorageRequest } from "./vast-model-volumes.ts";
import { logVastWorkerEvent } from "./vast-worker-events.ts";

// Provider/JSONB objects are validated at each destructive boundary below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Profile = "standard" | "enhanced";
export const VAST_RECOVERY_TABLE = "comfyTR_vast_worker_recovery";
const JOBS = "comfyTR_render_jobs", POOL = "comfyTR_vast_startup_watchdog";
const ACTIVE = ["submitting", "queued", "running"], TERMINAL = ["failed", "cancelled", "completed"];
const RECOVERY_WINDOW_MS = 60 * 60_000, MAX_RECOVERIES = 3, CANCEL_GRACE_MS = 60_000;
const UNHEALTHY_GRACE_MS = 120_000, REMOVE_RETRY_MS = 30_000, MAX_REMOVE_REQUESTS = 3;
const RECOVERING_GRACE_MS = 15 * 60_000;

const profileOf = (job: Row): Profile => job.worker_metadata?.worker_profile === "enhanced" || job.render_profile === "enhanced" ? "enhanced" : "standard";
const directUrl = (worker: Row) => {
  const port = worker.ports?.["18290/tcp"]?.[0]?.HostPort;
  return worker.public_ipaddr && port ? `https://${worker.public_ipaddr}:${port}` : null;
};
const matchesWorker = (job: Row, id: number) => Number(job.worker_metadata?.vast_worker?.instance_id) === id;
const attemptOf = (job: Row) => job.attempt_id ?? job.worker_metadata?.vast_attempt_id ?? null;
const terminalRecoverable = (job: Row) => TERMINAL.includes(job.status) &&
  (job.status !== "completed" || Number.isFinite(Date.parse(job.updated_at)) && Date.now() - Date.parse(job.updated_at) >= 5 * 60_000);
function workerPrefix(profile: Profile) {
  const endpoint = profile === "enhanced" ? process.env.VAST_BF16_ENDPOINT_ID : process.env.VAST_INT8_ENDPOINT_ID ?? process.env.VAST_ENDPOINT_ID ?? "48853";
  const name = profile === "enhanced" ? process.env.VAST_BF16_ENDPOINT_NAME : process.env.VAST_INT8_ENDPOINT_NAME ?? process.env.VAST_ENDPOINT_NAME ?? "clipweave-minimax-h3";
  return `${name}:${endpoint}:`;
}

/** Idempotent fallback for callbacks; the stall-failure RPC inserts this atomically. */
export async function quarantineVastWorker(job: Row, reason = "stage_stalled") {
  const worker = job.worker_metadata?.vast_worker;
  const id = Number(worker?.instance_id);
  if (!Number.isSafeInteger(id) || id <= 0 || !job.id) return;
  const admin = adminClient();
  const next = {
    instance_id: id, profile: profileOf(job), machine_id: worker?.machine_id ?? null,
    worker_label: worker?.label ?? null, job_id: job.id, attempt_id: attemptOf(job), reason,
  };
  const { error } = await admin.from(VAST_RECOVERY_TABLE).upsert(next, { onConflict: "instance_id", ignoreDuplicates: true });
  if (error) throw error;
  // A successfully cancelled/restarted instance can serve later attempts. Reopen
  // only a completed recovery; concurrent active intents keep their identity.
  const reopened = await admin.from(VAST_RECOVERY_TABLE).update({ ...next, status: "quarantined", requested_at: new Date().toISOString(),
    updated_at: new Date().toISOString(), cancel_requested_at: null, removal_started_at: null,
    removal_attempts: 0, removal_requested_at: null, first_unhealthy_at: null, unhealthy_checks: 0,
    unknown_active_seen: false, last_authenticated_at: null })
    .eq("instance_id", id).eq("status", "recovered").lt("lease_until", new Date().toISOString());
  if (reopened.error) throw reopened.error;
}

/** A quarantine is admission control, not permission to exceed the worker cap. */
export async function quarantinedVastWorkerIds(profile: Profile) {
  const { data, error } = await adminClient().from(VAST_RECOVERY_TABLE).select("instance_id")
    .eq("profile", profile).neq("status", "recovered");
  if (error) throw error;
  return new Set<number>((data ?? []).map(row => Number(row.instance_id)));
}

export async function runtimeRecoveryBudget(profile: Profile) {
  const { data, error } = await adminClient().from(VAST_RECOVERY_TABLE).select("instance_id,machine_id")
    .eq("profile", profile).gte("removal_started_at", new Date(Date.now() - RECOVERY_WINDOW_MS).toISOString());
  if (error) throw error;
  return { blocked: (data?.length ?? 0) >= MAX_RECOVERIES,
    blockedMachines: new Set<number>((data ?? []).map(row => Number(row.machine_id)).filter(Number.isSafeInteger)) };
}

/** Pure safety decision, also used by deterministic multi-user regression tests. */
export function orphanedVastWorkerDecision(intent: Row, worker: Row, health: Row | null, jobs: Row[], assigned: Row[]) {
  const id = Number(intent.instance_id);
  if (Number(worker.id) !== id || !Number.isSafeInteger(Number(worker.machine_id)) || Number(worker.machine_id) <= 0 ||
      intent.machine_id != null && Number(worker.machine_id) !== Number(intent.machine_id) ||
      intent.worker_label && worker.label !== intent.worker_label) return "protected";
  // A hand-off that never reached the worker: its job was already put back in
  // the queue and routing skips quarantined workers, so an unassigned job that
  // is mid-dispatch cannot be heading to this worker. Without this the waiting
  // job and the recovery protected each other forever.
  const undelivered = intent.reason === "handoff_undelivered" && !!intent.worker_label && Number(intent.machine_id) > 0;
  if (assigned.some(job => ACTIVE.includes(job.status) && (matchesWorker(job, id) ||
      !undelivered && String(job.runpod_job_id).startsWith("vast:dispatching:") && !job.worker_metadata?.vast_worker))) return "protected";
  const idleRecovery = intent.job_id == null && !!intent.worker_label && Number(intent.machine_id) > 0 &&
    ((intent.reason === "idle_worker_unresponsive" && Number.isFinite(Date.parse(intent.last_authenticated_at))) ||
     intent.reason === "idle_worker_recovering");
  const original = jobs.find(job => job.id === intent.job_id);
  if (!idleRecovery && !undelivered && (!original || !terminalRecoverable(original) || !matchesWorker(original, id) ||
      intent.attempt_id && attemptOf(original) !== intent.attempt_id)) return "protected";
  // A provider-stopped process cannot still execute. Identity and DB proof above
  // are still mandatory; a missing listing alone never establishes termination.
  if (["stopped", "exited", "destroyed"].includes(String(worker.actual_status))) return "remove";
  if (!health || !Array.isArray(health.active_job_ids)) {
    // Fully dead health cannot protect a proven terminal assignment forever.
    // Prior unknown work remains protected until authenticated reconciliation.
    return !intent.unknown_active_seen && Number(intent.unhealthy_checks) >= 2 &&
      Number.isFinite(Date.parse(intent.first_unhealthy_at)) && Date.now() - Date.parse(intent.first_unhealthy_at) >= UNHEALTHY_GRACE_MS ? "remove" : "protected";
  }
  if (health.active_job_ids.length === 0) {
    if (health.busy !== false) return "protected";
    // Its network already failed a hand-off; a passing health check would only
    // send the next clip into the same failure, so replace it.
    if (undelivered) return "remove";
    return health.ready === true && !health.recovering ? "recovered" : "remove";
  }
  for (const activeId of health.active_job_ids) {
    const job = jobs.find(row => row.id === activeId);
    if (!job || !terminalRecoverable(job) || !matchesWorker(job, id)) return "protected";
    const remote = Array.isArray(health.active_attempts) ? health.active_attempts.find((row: Row) => row.job_id === activeId) : null;
    if (activeId === intent.job_id && intent.attempt_id && !remote?.attempt_id) return "protected";
    if (remote?.attempt_id && remote.attempt_id !== attemptOf(job)) return "protected";
  }
  if (intent.attempt_id && Array.isArray(health.capabilities) && health.capabilities.includes("cancel") &&
      health.active_job_ids.length === 1 && health.active_job_ids[0] === intent.job_id) return "cancel";
  return "remove";
}

type RecoveryRuntime = {
  inventory?: typeof readVastOwnedInstances;
  provider?: typeof vastStorageRequest;
  health?: typeof clipweaveWorkerRequest;
};

// A previously authenticated idle worker may lose its launcher before receiving
// any job. Persist its exact ready identity; initial boots never supply this proof.
async function observeIdleWorker(profile: Profile, worker: Row, health: Row | null) {
  const admin = adminClient(), id = Number(worker.id), stamp = new Date().toISOString();
  const { data: previous, error } = await admin.from(VAST_RECOVERY_TABLE).select("*").eq("instance_id", id).maybeSingle();
  if (error) throw error;
  const readyIdle = health?.profile === profile && health.ready === true && health.busy === false &&
    !health.recovering && Array.isArray(health.active_job_ids) && health.active_job_ids.length === 0;
  if (readyIdle && !previous) {
    const inserted = await admin.from(VAST_RECOVERY_TABLE).upsert({ instance_id: id, profile,
      machine_id: Number(worker.machine_id), worker_label: String(worker.label), job_id: null,
      reason: "idle_worker_unresponsive", status: "recovered", last_authenticated_at: stamp,
    }, { onConflict: "instance_id", ignoreDuplicates: true });
    if (inserted.error) throw inserted.error;
    return;
  }
  if (!previous || previous.job_id != null || previous.status !== "recovered" ||
      previous.reason !== "idle_worker_unresponsive" || Number(previous.machine_id) !== Number(worker.machine_id) ||
      previous.worker_label !== worker.label || !Number.isFinite(Date.parse(previous.last_authenticated_at))) return;
  // A busy/unknown response must not become evidence of idle execution.
  if (health && (!Array.isArray(health.active_job_ids) || health.active_job_ids.length || health.busy !== false)) {
    const protectedObservation = await admin.from(VAST_RECOVERY_TABLE).update({ unknown_active_seen: true, first_unhealthy_at: null,
      unhealthy_checks: 0, updated_at: stamp }).eq("instance_id", id).eq("status", "recovered").is("job_id", null)
      .eq("updated_at", previous.updated_at).lt("lease_until", stamp);
    if (protectedObservation.error) throw protectedObservation.error;
    return;
  }
  if (!readyIdle && previous.unknown_active_seen) return;
  const first = readyIdle ? null : previous.first_unhealthy_at ?? stamp;
  const checks = readyIdle ? 0 : Number(previous.unhealthy_checks ?? 0) + 1;
  const patch: Row = { updated_at: stamp, first_unhealthy_at: first, unhealthy_checks: checks,
    ...(readyIdle ? { last_authenticated_at: stamp, unknown_active_seen: false } : {}) };
  // Admission is denied only after two spaced failures of a proven idle identity.
  if (!readyIdle && checks >= 2 && Date.now() - Date.parse(first!) >= UNHEALTHY_GRACE_MS) patch.status = "quarantined";
  const saved = await admin.from(VAST_RECOVERY_TABLE).update(patch).eq("instance_id", id).eq("status", "recovered")
    .is("job_id", null).eq("updated_at", previous.updated_at).lt("lease_until", stamp);
  if (saved.error) throw saved.error;
}

// Backfill existing orphans and callback-loss cases using authenticated worker
// IDs. Unknown jobs never become deletion authority.
async function discoverOrphans(profile: Profile, workers: Row[], runtime: RecoveryRuntime, deadline: number) {
  for (const worker of workers) {
    if (Date.now() >= deadline) break;
    const url = directUrl(worker);
    if (!url || worker.actual_status !== "running") continue;
    try {
      const health = await (runtime.health ?? clipweaveWorkerRequest)(`${url}/clipweave/health`).catch(() => null);
      await observeIdleWorker(profile, worker, health);
      // A worker stuck in recovering state with no active jobs cannot serve new jobs
      // and blocks the worker cap. Register it for timed removal so a fresh GPU can boot.
      if (health?.recovering === true && Array.isArray(health.active_job_ids) && health.active_job_ids.length === 0) {
        const stamp = new Date().toISOString();
        const instanceId = Number(worker.id);
        const inserted = await adminClient().from(VAST_RECOVERY_TABLE).upsert({
          instance_id: instanceId, profile,
          machine_id: Number(worker.machine_id), worker_label: String(worker.label),
          job_id: null, reason: "idle_worker_recovering", status: "quarantined",
          first_unhealthy_at: stamp, requested_at: stamp,
        }, { onConflict: "instance_id", ignoreDuplicates: true });
        if (inserted.error) throw inserted.error;
        // Re-quarantine a stale "recovered" entry for this instance so the loop picks it up.
        const reopened = await adminClient().from(VAST_RECOVERY_TABLE)
          .update({ machine_id: Number(worker.machine_id), worker_label: String(worker.label),
            job_id: null, reason: "idle_worker_recovering", status: "quarantined",
            first_unhealthy_at: stamp, requested_at: stamp, removal_started_at: null,
            removal_attempts: 0, removal_requested_at: null, cancel_requested_at: null,
            unknown_active_seen: false, last_authenticated_at: null, updated_at: stamp,
            lease_until: new Date(0).toISOString() })
          .eq("instance_id", instanceId).eq("status", "recovered");
        if (reopened.error) throw reopened.error;
      }
      if (!health || Array.isArray(health.active_job_ids) && health.active_job_ids.length === 0) continue;
      if (!Array.isArray(health.active_job_ids) || !health.active_job_ids.length || health.active_job_ids.length > 20) continue;
      const { data, error } = await adminClient().from(JOBS).select("id,status,updated_at,render_profile,attempt_id,worker_metadata")
        .in("id", health.active_job_ids);
      if (error) throw error;
      const orphan = (data ?? []).find(job => terminalRecoverable(job) && matchesWorker(job, Number(worker.id)));
      if (orphan) await quarantineVastWorker(orphan, "terminal_attempt_active");
    } catch { /* An unavailable health/DB endpoint is not destructive evidence. */ }
  }
}

/** Recover only proven orphaned instances, never the entire pool or another user. */
export async function recoverVastWorkers(profile: Profile, runtime: RecoveryRuntime = {}) {
  const admin = adminClient(), provider = runtime.provider ?? vastStorageRequest;
  const deadline = Date.now() + 110_000;
  const workers = (await (runtime.inventory ?? readVastOwnedInstances)()).filter(worker => String(worker.label ?? "").startsWith(workerPrefix(profile)));
  await discoverOrphans(profile, workers, runtime, Date.now() + 45_000);
  const { data: intents, error } = await admin.from(VAST_RECOVERY_TABLE).select("*")
    .eq("profile", profile).neq("status", "recovered").order("updated_at").limit(10);
  if (error) throw error;
  const results: { instance_id: number; status: string }[] = [];
  for (const intent of intents ?? []) {
    if (Date.now() >= deadline) break;
    const id = Number(intent.instance_id), token = crypto.randomUUID(), now = new Date();
    const claim = await admin.from(VAST_RECOVERY_TABLE).update({ lease_token: token, lease_until: new Date(Date.now() + 120_000).toISOString() })
      .eq("instance_id", id).lt("lease_until", now.toISOString()).neq("status", "recovered").select("*").maybeSingle();
    if (claim.error) throw claim.error;
    if (!claim.data) continue;
    Object.assign(intent, claim.data);
    // Respect a minimum hold before removing a recovering-state worker with no job,
    // giving ComfyUI a chance to self-recover before we replace the GPU.
    if (intent.reason === "idle_worker_recovering" && !intent.removal_started_at) {
      const firstSeen = Date.parse(intent.first_unhealthy_at ?? "");
      if (!Number.isFinite(firstSeen) || Date.now() - firstSeen < RECOVERING_GRACE_MS) {
        results.push({ instance_id: id, status: "recovering_wait" }); continue;
      }
    }
    let poolClaimed = false;
    const save = async (patch: Row) => {
      const saved = await admin.from(VAST_RECOVERY_TABLE).update({ ...patch, updated_at: new Date().toISOString() })
        .eq("instance_id", id).eq("lease_token", token).gt("lease_until", new Date().toISOString()).select("instance_id").maybeSingle();
      if (saved.error || !saved.data) throw new Error("Worker recovery lease lost.");
      Object.assign(intent, patch);
    };
    try {
      // Dispatch consults this existing profile lease immediately before handoff.
      const pool = await admin.from(POOL).update({ lease_token: token, lease_until: new Date(Date.now() + 120_000).toISOString() })
        .eq("profile", profile).lt("lease_until", now.toISOString()).select("profile").maybeSingle();
      if (pool.error) throw pool.error;
      if (!pool.data) { results.push({ instance_id: id, status: "lease_busy" }); continue; }
      poolClaimed = true;
      const detail = await provider(`instances/${id}/`);
      if (!Object.hasOwn(detail, "instances")) throw new Error("Ambiguous worker detail.");
      const worker = detail.instances as Row | null;
      if (worker === null) {
        await save({ status: "recovered" });
        results.push({ instance_id: id, status: "removed" });
        continue;
      }
      if (!String(worker.label ?? "").startsWith(workerPrefix(profile))) {
        await save({ status: "protected" }); results.push({ instance_id: id, status: "protected" }); continue;
      }
      const url = directUrl(worker);
      let health: Row | null = null;
      if (url) health = await (runtime.health ?? clipweaveWorkerRequest)(`${url}/clipweave/health`).catch(() => null);
      const ids = [...new Set([...(intent.job_id ? [String(intent.job_id)] : []), ...(Array.isArray(health?.active_job_ids) ? health.active_job_ids : [])])];
      const [jobs, assigned] = await Promise.all([
        admin.from(JOBS).select("id,status,updated_at,attempt_id,worker_metadata").in("id", ids),
        admin.from(JOBS).select("id,status,runpod_job_id,worker_metadata").in("status", ACTIVE).like("runpod_job_id", "vast:%")
          .or(`worker_metadata->vast_worker->>instance_id.eq.${id},runpod_job_id.like.vast:dispatching:%`),
      ]);
      if (jobs.error || assigned.error) throw jobs.error ?? assigned.error;
      if (!intent.machine_id || !intent.worker_label) await save({ machine_id: Number(worker.machine_id), worker_label: String(worker.label) });
      if (!health || !Array.isArray(health.active_job_ids)) {
        await save({ first_unhealthy_at: intent.first_unhealthy_at ?? new Date().toISOString(), unhealthy_checks: Number(intent.unhealthy_checks ?? 0) + 1 });
      } else {
        const unknown = health.active_job_ids.some((activeId: unknown) => {
          const job = (jobs.data ?? []).find(row => row.id === activeId);
          const remote = Array.isArray(health.active_attempts) ? health.active_attempts.find((row: Row) => row.job_id === activeId) : null;
          return !job || !terminalRecoverable(job) || !matchesWorker(job, id) ||
            remote?.attempt_id && remote.attempt_id !== attemptOf(job) ||
            activeId === intent.job_id && intent.attempt_id && !remote?.attempt_id;
        }) || health.active_job_ids.length === 0 && health.busy !== false;
        await save({ first_unhealthy_at: null, unhealthy_checks: 0, unknown_active_seen: unknown, last_authenticated_at: new Date().toISOString() });
      }
      const decision = orphanedVastWorkerDecision(intent, worker, health, jobs.data ?? [], assigned.data ?? []);
      if (decision === "protected" || decision === "recovered") {
        await save({ status: decision }); results.push({ instance_id: id, status: decision }); continue;
      }
      if (decision === "cancel" && !intent.cancel_requested_at) {
        await save({ status: "cancelling", cancel_requested_at: new Date().toISOString() });
        // A lost acknowledgement is reconciled from health on the next run.
        await (runtime.health ?? clipweaveWorkerRequest)(`${url}/clipweave/cancel`, { job_id: intent.job_id, attempt_id: intent.attempt_id }).catch(() => undefined);
        results.push({ instance_id: id, status: "cancelling" }); continue;
      }
      if (decision === "cancel" && Date.now() - Date.parse(intent.cancel_requested_at) < CANCEL_GRACE_MS) {
        results.push({ instance_id: id, status: "cancelling" }); continue;
      }
      let requestCount = Number(intent.removal_attempts ?? 0);
      if (requestCount >= MAX_REMOVE_REQUESTS && Date.now() - Date.parse(intent.removal_requested_at) < RECOVERY_WINDOW_MS) {
        await save({ status: "exhausted" }); results.push({ instance_id: id, status: "exhausted" }); continue;
      }
      if (requestCount >= MAX_REMOVE_REQUESTS) requestCount = 0;
      if (intent.removal_requested_at && Date.now() - Date.parse(intent.removal_requested_at) < REMOVE_RETRY_MS) {
        results.push({ instance_id: id, status: "removing" }); continue;
      }
      if (!intent.removal_started_at) {
        if ((await runtimeRecoveryBudget(profile)).blocked) {
          await save({ status: "exhausted" }); results.push({ instance_id: id, status: "exhausted" }); continue;
        }
        // Quarantine is already durable. Audit before the irreversible-operation
        // receipt so an audit outage cannot strand an intent never sent to Vast.
        await logVastWorkerEvent({ event_key: `runtime-recovery:${id}`, event: "runtime_worker_quarantined", profile, instance_id: id,
          details: { reason: intent.reason, machine_id: intent.machine_id, job_id: intent.job_id } });
        await save({ status: "removing", removal_started_at: new Date().toISOString() });
      }
      // Re-read assignments immediately before the provider mutation. Admission
      // was blocked before the earlier snapshot; a pre-existing in-flight handoff
      // must still protect its new owner if it committed in the meantime.
      const latestAssigned = await admin.from(JOBS).select("id,status,runpod_job_id,worker_metadata").in("status", ACTIVE).like("runpod_job_id", "vast:%")
        .or(`worker_metadata->vast_worker->>instance_id.eq.${id},runpod_job_id.like.vast:dispatching:%`);
      if (latestAssigned.error) throw latestAssigned.error;
      if (orphanedVastWorkerDecision(intent, worker, health, jobs.data ?? [], latestAssigned.data ?? []) === "protected") {
        await save({ status: "protected" }); results.push({ instance_id: id, status: "protected" }); continue;
      }
      const stillOwned = await admin.from(POOL).update({ lease_until: new Date(Date.now() + 120_000).toISOString() })
        .eq("profile", profile).eq("lease_token", token).gt("lease_until", new Date().toISOString()).select("profile").maybeSingle();
      if (stillOwned.error || !stillOwned.data) throw new Error("Worker recovery admission lease lost.");
      const freshDetail = await provider(`instances/${id}/`);
      if (!Object.hasOwn(freshDetail, "instances")) throw new Error("Ambiguous worker detail.");
      if (freshDetail.instances === null) {
        await save({ status: "recovered" }); results.push({ instance_id: id, status: "removed" }); continue;
      }
      const freshWorker = freshDetail.instances as Row;
      if (Number(freshWorker.id) !== id || Number(freshWorker.machine_id) !== Number(worker.machine_id) || freshWorker.label !== worker.label) {
        await save({ status: "protected" }); results.push({ instance_id: id, status: "protected" }); continue;
      }
      await save({ status: "removing", removal_attempts: requestCount + 1, removal_requested_at: new Date().toISOString() });
      await provider(`instances/${id}/`, "DELETE");
      // A lost acknowledgement retains the exact intent, but an existing owned
      // contract can receive a bounded retry after fresh safety checks. Neither
      // an uncertain DELETE nor an empty inventory releases a rental slot.
      results.push({ instance_id: id, status: "removing" });
    } catch (error) {
      console.error("Vast worker recovery deferred", id, error instanceof Error ? error.message : "Recovery unavailable");
      results.push({ instance_id: id, status: "deferred" });
    } finally {
      if (poolClaimed) await admin.from(POOL).update({ lease_token: null, lease_until: new Date(0).toISOString() }).eq("profile", profile).eq("lease_token", token);
      await admin.from(VAST_RECOVERY_TABLE).update({ lease_token: null, lease_until: new Date(0).toISOString() }).eq("instance_id", id).eq("lease_token", token);
    }
  }
  return results;
}
