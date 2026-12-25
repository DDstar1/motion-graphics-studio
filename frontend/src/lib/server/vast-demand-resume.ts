import "server-only";
import { adminClient } from "./admin.ts";
import { logVastWorkerEvent } from "./vast-worker-events.ts";
import { VAST_WATCHDOG_TABLE, type VastWatchdogState } from "./vast-startup-watchdog.ts";
import { vastStartupWorkers, resumeStoppedVastWorker, replaceFailedVastResume, replaceUnavailableVastStandby,
  updateStartupHostExclusions, type RenderProfile } from "./vast-render.ts";
import { confirmVastStandbyMissing } from "./vast-standby-inspection.ts";
import { commitReplacementBudget, demandResumeAction, releaseReplacementBudget, reserveReplacementBudget,
  replacementBudgetUntil, resetReplacementBudget, stoppedForDemand,
  VAST_RESUME_RETRY_MS, type DemandResume } from "../vast-demand-resume-policy.ts";
import { safeVastOperationError } from "../vast-operation-error.ts";
import { VAST_STARTUP_TIMEOUT_MS } from "../vast-queue-policy.ts";
import { STARTUP_HOST_COOLDOWN_MS } from "../vast-startup-policy.ts";

export type DemandResumeResult = { status: string; recruitmentBlocked?: boolean; resume?: { instanceId: number; startedAt: number } };

// Resume state belongs to the pool, not to a single user's job. Overlapping jobs
// share bounded wake retries and an uncapped replacement audit ledger.
export async function resumeVastForDemand(profile: RenderProfile, jobId: string): Promise<DemandResumeResult> {
  const admin = adminClient(), token = crypto.randomUUID(), now = Date.now();
  const { error: insertError } = await admin.from(VAST_WATCHDOG_TABLE).upsert({ profile }, { onConflict: "profile", ignoreDuplicates: true });
  if (insertError) throw insertError;
  const { data, error } = await admin.from(VAST_WATCHDOG_TABLE).update({ lease_token: token,
    lease_until: new Date(now + 120_000).toISOString() }).eq("profile", profile)
    .lt("lease_until", new Date(now).toISOString()).select("state").maybeSingle();
  if (error) throw error;
  if (!data) return { status: "maintenance" };
  const state = (data.state ?? {}) as VastWatchdogState;
  const demandBudget = state.demandReplacementBudget ??= { scope: "demand" };
  const save = async () => {
    const result = await admin.from(VAST_WATCHDOG_TABLE).update({ state, lease_until: new Date(Date.now() + 120_000).toISOString() })
      .eq("profile", profile).eq("lease_token", token).select("profile").maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) throw new Error("Vast demand-resume lease was lost.");
  };
  const ownsLease = async () => {
    const lease = await admin.from(VAST_WATCHDOG_TABLE).select("lease_token,lease_until").eq("profile", profile).maybeSingle();
    if (lease.error) throw lease.error;
    return lease.data?.lease_token === token && Date.parse(lease.data.lease_until) > Date.now() + 20_000;
  };
  const allowed = async () => {
    if (!await ownsLease()) return false;
    const caller = await admin.from("comfyTR_render_jobs").select("id,status,runpod_job_id,worker_metadata,heartbeat_at")
      .eq("id", jobId).maybeSingle();
    if (caller.error) throw caller.error;
    const unassignedCaller = (job: NonNullable<typeof caller.data>) => job.id === jobId && job.status === "queued" &&
      job.runpod_job_id === `vast:dispatching:${jobId}` && !job.worker_metadata?.vast_assigned_at &&
      !job.worker_metadata?.vast_worker?.instance_id && !job.heartbeat_at;
    if (!caller.data || !unassignedCaller(caller.data)) return false;
    const jobs = await admin.from("comfyTR_render_jobs").select("id,status,runpod_job_id,worker_metadata,heartbeat_at")
      .in("status", ["queued", "running"]).like("runpod_job_id", "vast:%")
      .or(`render_profile.eq.${profile},worker_metadata->>worker_profile.eq.${profile}`);
    if (jobs.error) throw jobs.error;
    const target = state.demandPending?.instanceId ??
      (state.standbyReplacementPending?.phase === "remove" ? state.standbyReplacementPending.instanceId : undefined);
    const protectedJob = (jobs.data ?? []).some(job => {
      if (unassignedCaller(job)) return false;
      if (String(job.runpod_job_id).startsWith("vast:dispatching:")) return true;
      const instanceId = Number(job.worker_metadata?.vast_worker?.instance_id);
      const assigned = job.status === "running" || job.worker_metadata?.vast_assigned_at || job.heartbeat_at ||
        Number.isSafeInteger(instanceId) && instanceId > 0;
      // Progress callbacks may have an assignment but no instance identity.
      // Treat that live render as protecting the pool rather than guessing.
      return !!assigned && (!Number.isSafeInteger(instanceId) || instanceId <= 0 || instanceId === target);
    });
    // A slow database read can outlive the lease checked above. The final
    // provider mutation gets a fresh token/expiry check with a timeout margin.
    return !protectedJob && await ownsLease();
  };
  const finishDemandReplacement = async (): Promise<DemandResumeResult> => {
    const pending = state.demandPending!;
    const startedAt = pending.requestedAt ?? now;
    // Old deployments saved charged intents without a receipt or deletion
    // marker. Replay those conservatively without charging a second time.
    const alreadyStarted = pending.removalMayHaveStarted ?? !pending.budgetReservation;
    const cancelUnattempted = async () => {
      if (alreadyStarted) return;
      const released = releaseReplacementBudget(demandBudget, pending.budgetReservation, Date.now());
      state.demandPending = undefined;
      await logVastWorkerEvent({ event: "replacement_cancelled", profile, instance_id: pending.instanceId,
        details: { purpose: "failed_demand_resume", replacement_budget_scope: "demand",
          replacement_budget_released: released, reason: "worker_or_render_protected" } });
    };
    if (!await allowed()) {
      await cancelUnattempted(); await save();
      return { status: alreadyStarted ? "maintenance" : "protected", recruitmentBlocked: true };
    }
    let result: "replaced" | "gone" | "protected" = "gone";
    const missing = await confirmVastStandbyMissing(pending.instanceId);
    const deleteDue = !missing && (!pending.lastDeleteAt || Date.now() - pending.lastDeleteAt >= VAST_RESUME_RETRY_MS);
    let removalRequested = false;
    if (deleteDue || pending.machineId && !pending.hostExcluded) {
      if (pending.lastPreflightAt !== undefined && Date.now() - pending.lastPreflightAt < VAST_RESUME_RETRY_MS) {
        await save(); return { status: "maintenance", recruitmentBlocked: true };
      }
      // Provider failures before the DELETE marker (for example updating host
      // filters) also need a durable backoff across dispatcher invocations.
      pending.lastPreflightAt = Date.now(); await save();
      if (pending.machineId) {
        state.blocked ??= {};
        state.blocked[String(pending.machineId)] = Math.max(state.blocked[String(pending.machineId)] ?? 0,
          Date.now() + STARTUP_HOST_COOLDOWN_MS);
        await save();
        await updateStartupHostExclusions(profile, Object.entries(state.blocked)
          .filter(([, until]) => until > Date.now()).map(([id]) => Number(id)), []);
        pending.hostExcluded = true; await save();
      }
      if (deleteDue) result = await replaceFailedVastResume(profile, pending.instanceId, allowed, async () => {
        pending.removalMayHaveStarted = true; pending.lastDeleteAt = Date.now(); await save();
      });
      if (result === "protected") {
        await cancelUnattempted(); await save();
        return { status: alreadyStarted ? "maintenance" : "protected", recruitmentBlocked: true };
      }
      if (result === "replaced") {
        removalRequested = true;
        commitReplacementBudget(demandBudget, pending.budgetReservation, Date.now()); await save();
      }
    }
    // Neither DELETE acceptance nor a missing list row proves disappearance.
    // Keep the same charged intent until an individual provider lookup does.
    if (!missing && (!removalRequested || !await confirmVastStandbyMissing(pending.instanceId))) {
      await save(); return { status: "maintenance", recruitmentBlocked: true };
    }
    commitReplacementBudget(demandBudget, pending.budgetReservation, Date.now());
    await logVastWorkerEvent({ event: "worker_removed", profile, instance_id: pending.instanceId,
      event_key: `demand-removed:${profile}:${pending.instanceId}:${startedAt}`,
      details: { machine_id: pending.machineId, purpose: "failed_demand_resume", provider_confirmed: true, replacement_budget_scope: "demand" } });
    delete state.demandResumes![String(pending.instanceId)];
    if (state.standbyWorkers) delete state.standbyWorkers[String(pending.instanceId)];
    state.demandPreparationStartedAt = startedAt;
    state.demandRecruitmentPending = { startedAt };
    state.demandPending = undefined;
    await save();
    return { status: result, recruitmentBlocked: Date.now() - startedAt >= VAST_STARTUP_TIMEOUT_MS };
  };
  try {
    resetReplacementBudget(state, now, Boolean(state.pending || state.demandPending || state.standbyReplacementPending));
    resetReplacementBudget(demandBudget, now, Boolean(state.demandPending));
    state.demandResumes ??= {};
    // The startup supervisor owns its persisted DELETE until provider-confirmed
    // disappearance; another dispatcher must not recruit in parallel.
    if (state.pending) { await save(); return { status: "maintenance", recruitmentBlocked: true }; }
    if (state.standbyReplacementPending?.phase === "remove") {
      const pending = state.standbyReplacementPending;
      if (state.demandPending?.instanceId === pending.instanceId)
        state.demandPending = undefined;
      if (!pending.removalMayHaveStarted) {
        // Submitted work takes priority over an unattempted idle replacement.
        // The shared lease makes cancellation visible before any wake/handoff.
        const released = releaseReplacementBudget(state, pending.budgetReservation, now);
        delete state.standbyReplacementPending;
        delete state.demandResumes[String(pending.instanceId)];
        await save();
        await logVastWorkerEvent({ event: "replacement_cancelled", profile, instance_id: pending.instanceId,
          details: { reason: "render_demand_before_removal", replacement_budget_released: released,
            replacement_budget_retained: !released, replacements_today: state.replacementsToday } });
      } else {
        // A persisted pre-DELETE decision may already be in flight. Complete
        // that same charged operation under the demand lease; queued unassigned
        // jobs must not deadlock it behind the supervisor's global idle guard.
        state.blocked ??= {};
        state.blocked[String(pending.machineId)] = Math.max(state.blocked[String(pending.machineId)] ?? 0,
          now + STARTUP_HOST_COOLDOWN_MS);
        await save();
        await updateStartupHostExclusions(profile, Object.entries(state.blocked)
          .filter(([, until]) => until > now).map(([id]) => Number(id)), []);
        const removal = await replaceUnavailableVastStandby(pending.instanceId, allowed, {
          instanceId: pending.instanceId, machineId: pending.machineId, gpuIds: pending.gpuIds, binding: "captured",
        });
        if (removal === "protected") { await save(); return { status: "maintenance", recruitmentBlocked: true }; }
        if (removal === "removed") {
          commitReplacementBudget(state, pending.budgetReservation, now);
          await save();
        }
        if (!await confirmVastStandbyMissing(pending.instanceId)) {
          await save(); return { status: "maintenance", recruitmentBlocked: true };
        }
        commitReplacementBudget(state, pending.budgetReservation, now);
        await logVastWorkerEvent({ event: "worker_removed", profile, instance_id: pending.instanceId,
          event_key: `standby-removed:${pending.instanceId}:${pending.requestedAt}`,
          details: { purpose: "unavailable_gpu", provider_confirmed: true } });
        pending.phase = "recruit"; pending.removedAt ??= Date.now();
        state.standbyRecruitingAt = pending.removedAt; state.standbyPreparationStartedAt = pending.removedAt;
        state.demandPreparationStartedAt = pending.removedAt;
        state.demandRecruitmentPending = { startedAt: pending.removedAt };
        if (state.standbyWorkers) delete state.standbyWorkers[String(pending.instanceId)];
        delete state.demandResumes[String(pending.instanceId)];
        await save();
        return { status: "requesting_capacity", recruitmentBlocked: false };
      }
    }
    // Replay the charged intent if an earlier invocation died during DELETE.
    if (state.demandPending) return await finishDemandReplacement();
    const workers = await vastStartupWorkers(profile);
    if (workers.length || (state.demandRecruitmentPending && now - state.demandRecruitmentPending.startedAt >= VAST_STARTUP_TIMEOUT_MS))
      state.demandRecruitmentPending = undefined;
    const ids = new Set(workers.map(worker => String(worker.id)));
    for (const id of Object.keys(state.demandResumes)) if (!ids.has(id)) {
      // A temporarily absent list row cannot discard the retained wake target
      // and authorize a new rental while its individual contract still exists.
      if (!await confirmVastStandbyMissing(Number(id))) {
        await save(); return { status: "maintenance", recruitmentBlocked: true };
      }
      delete state.demandResumes[id];
    }
    // An allocated container gets its original preparation deadline. Never kill
    // running/downloading workers because an API-only availability hint changed.
    const active = workers.find(worker => ["running", "loading", "creating", "initializing"].includes(String(worker.actual_status)));
    if (active) {
      const previous = state.demandResumes[String(active.id)];
      await save();
      return { status: "already_starting", recruitmentBlocked: replacementBudgetUntil(demandBudget, now) > now,
        ...(previous ? { resume: { instanceId: Number(active.id), startedAt: previous.firstRequestedAt } } : {}) };
    }
    const worker = workers.find(stoppedForDemand);
    if (!worker) {
      const blocked = replacementBudgetUntil(demandBudget, now) > now && !state.demandRecruitmentPending;
      if (!blocked && (!state.demandPreparationStartedAt || now - state.demandPreparationStartedAt >= VAST_STARTUP_TIMEOUT_MS))
        state.demandPreparationStartedAt = now;
      await save(); return { status: blocked ? "exhausted" : "requesting_capacity", recruitmentBlocked: blocked };
    }
    const id = Number(worker.id), key = String(id);
    let previous: DemandResume | undefined = state.demandResumes[key];
    if (previous) {
      // Readiness logging can lose a lease race after a successful handoff. The
      // durable accepted job assignment still proves that the old wake worked.
      // Reconcile it before treating a later ordinary idle sleep as a failure.
      const assigned = await admin.from("comfyTR_render_jobs").select("worker_metadata")
        .eq("worker_metadata->vast_worker->>instance_id", String(id))
        .gte("worker_metadata->>vast_assigned_at", new Date(previous.firstRequestedAt).toISOString()).limit(1);
      if (assigned.error) throw assigned.error;
      const proof = (assigned.data ?? []).map(job => job.worker_metadata)
        .find(metadata => Number(metadata?.vast_worker?.instance_id) === id &&
          Date.parse(String(metadata?.vast_assigned_at)) >= previous!.firstRequestedAt);
      if (proof) {
        const readyAt = Date.parse(String(proof.vast_assigned_at));
        await logVastWorkerEvent({ event: "worker_ready", profile, instance_id: id,
          event_key: `demand-ready:${profile}:${id}:${previous.firstRequestedAt}`,
          occurred_at: new Date(readyAt).toISOString(), duration_ms: Math.max(0, readyAt - previous.firstRequestedAt),
          details: { kind: "resume", purpose: "user_render", timing: "recovered_handoff" } });
        delete state.demandResumes[key]; previous = undefined;
        delete state.demandPreparationStartedAt;
        delete state.demandRecruitmentPending;
      }
    }
    if (previous && now - (previous.lastObservedAt ?? previous.firstRequestedAt) >= VAST_RESUME_RETRY_MS) {
      previous.failedObservations += 1; previous.lastObservedAt = now;
    }
    const action = demandResumeAction(previous, now);
    if (action === "replace") {
      if (previous!.lastReplacementCheckAt !== undefined && now - previous!.lastReplacementCheckAt < VAST_RESUME_RETRY_MS) {
        await save(); return { status: "resume_waiting", recruitmentBlocked: true };
      }
      // A transient provider/assignment veto must not turn queue polling into
      // repeated reservation, host-update and deletion-preflight requests.
      previous!.lastReplacementCheckAt = now;
      // Check all assigned target jobs and other in-flight dispatchers before
      // charging. Jobs arriving after this lease wait at the admission barrier.
      const machineId = Number(worker.machine_id);
      if (!Number.isSafeInteger(machineId) || machineId <= 0) {
        await save(); return { status: "resume_waiting", recruitmentBlocked: true };
      }
      state.demandPending = { instanceId: id, machineId, requestedAt: now };
      if (!await allowed()) { state.demandPending = undefined; await save(); return { status: "protected" }; }
      const receipt = reserveReplacementBudget(demandBudget, now, `demand:${profile}:${id}:${crypto.randomUUID()}`);
      if (!receipt) {
        state.demandPending = undefined;
        await logVastWorkerEvent({ event: "replacement_budget_exhausted", profile, instance_id: id,
          details: { purpose: "failed_demand_resume", replacement_budget_scope: "demand", attempts: demandBudget.attempts,
            exhausted_until: new Date(replacementBudgetUntil(demandBudget, now)).toISOString() } });
        await save(); return { status: "exhausted", recruitmentBlocked: true };
      }
      state.demandPending.budgetReservation = receipt;
      await save();
      return await finishDemandReplacement();
    }
    if (action !== "resume") {
      await save(); return { status: "resume_waiting", recruitmentBlocked: true, resume: { instanceId: id, startedAt: previous!.firstRequestedAt } };
    }
    const observation: DemandResume = previous ?? { firstRequestedAt: now, lastRequestedAt: now, attempts: 0, accepted: 0,
      failedObservations: 0, lastObservedAt: now };
    observation.attempts += 1; observation.lastRequestedAt = now;
    state.demandResumes[key] = observation;
    await save(); // A crash cannot produce an uncounted extra PUT.
    await logVastWorkerEvent({ event: "resume_requested", profile, instance_id: id,
      event_key: `demand-resume:${profile}:${id}:${observation.firstRequestedAt}:${observation.attempts}`,
      details: { purpose: "user_render", job_id: jobId, attempt: observation.attempts } });
    if (observation.attempts > 1) await logVastWorkerEvent({ event: "demand_resume_retry", profile, instance_id: id,
      details: { job_id: jobId, attempt: observation.attempts } });
    try {
      const result = await resumeStoppedVastWorker(profile, id, ownsLease);
      if (result === "resuming") {
        observation.accepted += 1; observation.firstAcceptedAt ??= Date.now();
        await save();
      }
      return { status: result, recruitmentBlocked: true, resume: { instanceId: id, startedAt: observation.firstRequestedAt } };
    } catch (error) {
      await logVastWorkerEvent({ event: "resume_failed", profile, instance_id: id,
        details: { purpose: "user_render", job_id: jobId, attempt: observation.attempts,
          ...safeVastOperationError(error) } });
      await save(); return { status: "resume_failed", recruitmentBlocked: true, resume: { instanceId: id, startedAt: observation.firstRequestedAt } };
    }
  } finally {
    await admin.from(VAST_WATCHDOG_TABLE).update({ lease_until: new Date(0).toISOString(), lease_token: null })
      .eq("profile", profile).eq("lease_token", token);
  }
}

// Called only after the authenticated router/health handoff proves readiness.
// Clear the old wake cycle so a later normal idle sleep starts fresh retries.
export async function recordVastDemandReady(profile: RenderProfile, instanceId: number, startedAt?: number) {
  const admin = adminClient(), token = crypto.randomUUID(), now = Date.now();
  const claim = await admin.from(VAST_WATCHDOG_TABLE).update({ lease_token: token,
    lease_until: new Date(now + 120_000).toISOString() }).eq("profile", profile)
    .lt("lease_until", new Date(now).toISOString()).select("state").maybeSingle();
  if (claim.error) throw claim.error;
  if (!claim.data) return;
  try {
    const state = (claim.data.state ?? {}) as VastWatchdogState;
    const previous = state.demandResumes?.[String(instanceId)];
    const observation = state.standbyWorkers?.[String(instanceId)];
    const resume = previous && previous.firstRequestedAt === startedAt;
    const coldStartedAt = !observation?.readyAt
      ? state.demandPreparationStartedAt ?? (observation?.preparing || (!observation && state.standbyRecruitingAt)
        ? observation?.preparationStartedAt ?? state.standbyPreparationStartedAt ?? observation?.firstSeen : undefined) : undefined;
    const beganAt = resume ? startedAt : coldStartedAt;
    if (!beganAt) return;
    await logVastWorkerEvent({ event: "worker_ready", profile, instance_id: instanceId,
      event_key: `demand-ready:${profile}:${instanceId}:${beganAt}`,
      duration_ms: Math.max(0, now - beganAt),
      details: { kind: resume ? "resume" : "cold_start", purpose: "user_render" } });
    if (resume) delete state.demandResumes![String(instanceId)];
    delete state.demandPreparationStartedAt;
    delete state.demandRecruitmentPending;
    if (observation || coldStartedAt) {
      state.standbyWorkers ??= {};
      state.standbyWorkers[String(instanceId)] = { ...observation, firstSeen: observation?.firstSeen ?? beganAt,
        readyAt: now, ready: true, failures: 0, preparing: false };
    }
    const saved = await admin.from(VAST_WATCHDOG_TABLE).update({ state }).eq("profile", profile).eq("lease_token", token);
    if (saved.error) throw saved.error;
  } finally {
    await admin.from(VAST_WATCHDOG_TABLE).update({ lease_until: new Date(0).toISOString(), lease_token: null })
      .eq("profile", profile).eq("lease_token", token);
  }
}
