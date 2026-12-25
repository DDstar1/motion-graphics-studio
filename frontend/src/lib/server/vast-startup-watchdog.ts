import "server-only";
import { logVastWorkerEvent } from "./vast-worker-events.ts";
import { adminClient } from "./admin.ts";
import { failedVastContainerCreation, STARTUP_MAX_REPLACEMENTS, observeStartup, startupAction, STARTUP_HOST_COOLDOWN_MS, type StartupObservation } from "../vast-startup-policy.ts";
import { vastStartupWorkers, vastStartupLogs, updateStartupHostExclusions, replaceLoadingVastWorker, type RenderProfile } from "./vast-render.ts";

import { workerStartupProgress } from "../startup-progress.ts";
import { imageLayerSizes } from "./image-layer-sizes.ts";
import type { RenderProgress } from "../render-progress.ts";
import { reserveReplacementBudget, releaseReplacementBudget, commitReplacementBudget, replacementBudgetUntil, resetReplacementBudget, type ReplacementBudget, type DemandResume,
  type DemandReplacementBudget, type ReplacementBudgetReservation } from "../vast-demand-resume-policy.ts";
import { confirmVastStandbyMissing } from "./vast-standby-inspection.ts";
import type { StandbyReplacementPending } from "../vast-standby-policy.ts";
export const VAST_WATCHDOG_TABLE = "comfyTR_vast_startup_watchdog";
const TABLE = VAST_WATCHDOG_TABLE;
export type VastWatchdogState = ReplacementBudget & {
  progress?: RenderProgress | null;
  progressInstanceId?: number;
  progressByInstance?: Record<string, RenderProgress>;
  observations?: Record<string, StartupObservation>;
  blocked?: Record<string, number>;
  attempts?: number;
  resetAt?: number;
  exhaustedUntil?: number;
  pending?: { instanceId: number; machineId: number; terminal?: boolean;
    budgetScope?: "demand" | "standby"; budgetReservation?: ReplacementBudgetReservation;
    removalMayHaveStarted?: boolean; lastDeleteAt?: number };
  demandResumes?: Record<string, DemandResume>;
  demandReplacementBudget?: DemandReplacementBudget;
  demandPending?: { instanceId: number; machineId?: number; requestedAt?: number;
    budgetReservation?: ReplacementBudgetReservation; removalMayHaveStarted?: boolean; lastDeleteAt?: number;
    lastPreflightAt?: number; hostExcluded?: boolean };
  demandRecruitmentPending?: { startedAt: number };
  demandPreparationStartedAt?: number;
  standbyReplacementPending?: StandbyReplacementPending;
  standbyRecruitingAt?: number;
  standbyPreparationStartedAt?: number;
  standbyWorkers?: Record<string, { firstSeen: number; failures: number; preparing?: boolean;
    preparationStartedAt?: number; readyAt?: number; ready?: boolean }>;
};

export async function checkVastStartup(profile: RenderProfile) {
  const admin = adminClient();
  const now = Date.now(), token = crypto.randomUUID();
  const { error: insertError } = await admin.from(TABLE).upsert({ profile }, { onConflict: "profile", ignoreDuplicates: true });
  if (insertError) throw insertError;
  // CAS lease shared by all jobs in a pool. Check at most once a minute.
  const { data, error } = await admin.from(TABLE).update({ lease_token: token,
    lease_until: new Date(now + 120_000).toISOString(), checked_at: new Date(now).toISOString() })
    .eq("profile", profile).lt("lease_until", new Date(now).toISOString())
    .lt("checked_at", new Date(now - 60_000).toISOString()).select("state").maybeSingle();
  if (error) throw error;
  if (!data) {
    const { data: current, error } = await admin.from(TABLE).select("state").eq("profile", profile).maybeSingle();
    if (error) throw error;
    return Number(current?.state?.exhaustedUntil) > now ? "exhausted" : "checking";
  }
  const state = (data.state ?? {}) as VastWatchdogState;
  const save = async () => {
    const { data: saved, error } = await admin.from(TABLE).update({ state,
      lease_until: new Date(Date.now() + 120_000).toISOString() })
      .eq("profile", profile).eq("lease_token", token).select("profile").maybeSingle();
    if (error) throw error;
    if (!saved) throw new Error("Vast startup watchdog lease was lost.");
  };
  try {
    state.blocked ??= {};
    state.observations ??= {};
    state.progressByInstance ??= {};
    // Preserve the pre-upgrade selected worker's observation when introducing
    // per-instance history. Other workers must never inherit its timestamps.
    if (state.progress && state.progressInstanceId && !state.progressByInstance[String(state.progressInstanceId)])
      state.progressByInstance[String(state.progressInstanceId)] = state.progress;
    const standbyPending = state.standbyReplacementPending;
    const pendingHost = standbyPending && ["remove", "recruit"].includes(standbyPending.phase) &&
      Number.isSafeInteger(standbyPending.machineId) && standbyPending.machineId > 0 ? standbyPending.machineId : null;
    if (pendingHost) state.blocked[String(pendingHost)] = Math.max(state.blocked[String(pendingHost)] ?? 0,
      now + STARTUP_HOST_COOLDOWN_MS);
    const expired = Object.entries(state.blocked).filter(([, until]) => until <= now).map(([id]) => Number(id));
    const blocked = Object.entries(state.blocked).filter(([, until]) => until > now).map(([id]) => Number(id));
    if (expired.length || pendingHost) {
      await updateStartupHostExclusions(profile, blocked, expired);
      for (const id of expired) delete state.blocked[String(id)];
    }
    const readJobs = async () => {
      const jobs = await admin.from("comfyTR_render_jobs")
        .select("id,status,runpod_job_id,worker_metadata,heartbeat_at")
        .in("status", ["queued", "running"]).like("runpod_job_id", "vast:%")
        .or(`render_profile.eq.${profile},worker_metadata->>worker_profile.eq.${profile}`);
      if (jobs.error) throw jobs.error;
      return jobs.data ?? [];
    };
    type Job = Awaited<ReturnType<typeof readJobs>>[number];
    const assigned = (job: Job) => job.status === "running" || !!job.heartbeat_at ||
      !!job.worker_metadata?.vast_assigned_at || !!job.worker_metadata?.vast_worker?.instance_id;
    const waiting = (job: Job) => job.status === "queued" && !assigned(job);
    const demand = (await readJobs()).some(waiting);
    const demandBudget = state.demandReplacementBudget ??= { scope: "demand" };
    resetReplacementBudget(state, now, Boolean(state.pending || state.demandPending || state.standbyReplacementPending));
    resetReplacementBudget(demandBudget, now, Boolean(state.pending?.budgetScope === "demand" || state.demandPending));
    const budget = demand ? demandBudget : state;
    if (!state.pending && replacementBudgetUntil(budget, now) > now) { await save(); return "exhausted"; }

    const ownsLease = async () => {
      const lease = await admin.from(TABLE).select("lease_token,lease_until").eq("profile", profile).maybeSingle();
      if (lease.error) throw lease.error;
      return lease.data?.lease_token === token && Date.parse(lease.data.lease_until) > Date.now() + 20_000;
    };
    const finishPending = async () => {
      const pending = state.pending!;
      const pendingBudget = pending.budgetScope === "demand" ? demandBudget : state;
      const allowed = async () => {
        if (!await ownsLease()) return false;
        const jobs = await readJobs();
        if (pending.budgetScope === "demand" && !jobs.some(waiting)) return false;
        const protectedJob = jobs.some(job => {
          if (!assigned(job)) return false;
          const id = Number(job.worker_metadata?.vast_worker?.instance_id);
          return !Number.isSafeInteger(id) || id <= 0 || id === pending.instanceId;
        });
        return !protectedJob && await ownsLease();
      };
      if (await confirmVastStandbyMissing(pending.instanceId)) {
        commitReplacementBudget(pendingBudget, pending.budgetReservation, Date.now());
        await logVastWorkerEvent({ event: "startup_worker_removed", profile, instance_id: pending.instanceId,
          details: { provider_confirmed: true, replacement_budget_scope: pending.budgetScope ?? "standby" } });
        state.pending = undefined; state.progress = null; state.progressInstanceId = undefined;
        await save(); return "replaced";
      }
      if (pending.lastDeleteAt && Date.now() - pending.lastDeleteAt < 60_000) { await save(); return "replacement_pending"; }
      await save();
      await updateStartupHostExclusions(profile, Object.keys(state.blocked!).map(Number), []);
      const result = await replaceLoadingVastWorker(profile, pending.instanceId, !!pending.terminal && !demand, allowed, async () => {
        pending.removalMayHaveStarted = true; pending.lastDeleteAt = Date.now();
        commitReplacementBudget(pendingBudget, pending.budgetReservation, Date.now());
        await save();
      });
      if (result === "protected") {
        if (pending.removalMayHaveStarted) {
          const current = (await vastStartupWorkers(profile)).find(worker => Number(worker.id) === pending.instanceId);
          // An ambiguous retry must retain an already attempted removal. A
          // fresh running contract can safely retire it without another DELETE.
          if (!current || current.actual_status !== "running" || Number(current.machine_id) !== pending.machineId) {
            await save(); return "replacement_pending";
          }
        }
        if (!pending.removalMayHaveStarted) releaseReplacementBudget(pendingBudget, pending.budgetReservation, Date.now());
        state.pending = undefined; await save(); return "protected";
      }
      if (!await confirmVastStandbyMissing(pending.instanceId)) { await save(); return "replacement_pending"; }
      commitReplacementBudget(pendingBudget, pending.budgetReservation, Date.now());
      await logVastWorkerEvent({ event: "startup_worker_removed", profile, instance_id: pending.instanceId,
        details: { machine_id: pending.machineId, provider_confirmed: true, replacement_budget_scope: pending.budgetScope ?? "standby" } });
      delete state.progressByInstance?.[String(pending.instanceId)];
      state.pending = undefined; state.progress = null; state.progressInstanceId = undefined;
      await save(); return "replaced";
    };

    // A previous invocation may have died between saving its intent and the
    // provider mutation. Repeat that same operation instead of charging a new attempt.
    if (state.pending) {
      if (standbyPending?.phase === "remove" && standbyPending.instanceId === state.pending.instanceId) {
        state.pending = undefined;
        await save();
        return "standby_replacement_pending";
      }
      return await finishPending();
    }

    const workers = await vastStartupWorkers(profile);
    const ids = new Set(workers.map(row => String(row.id)));
    for (const id of Object.keys(state.observations)) if (!ids.has(id)) delete state.observations[id];
    for (const id of Object.keys(state.progressByInstance)) if (!ids.has(id)) delete state.progressByInstance[id];
    let status = "progressing";
    state.progress = null;
    state.progressInstanceId = undefined;
    for (const worker of workers) {
      const creationFailed = failedVastContainerCreation(String(worker.actual_status), String(worker.status_msg ?? ""));
      if (!["loading", "running"].includes(String(worker.actual_status)) && !creationFailed) continue;
      const id = String(worker.id);
      const logs = creationFailed ? null : await vastStartupLogs(Number(worker.id), worker.actual_status === "loading").catch(() => null);
      // Persist only the fixed listener markers. Vast logs can contain private startup data.
      const listener = logs?.match(/\[Weavemotion HTTPS\] (listening|skipped:no_credentials|failed:(?:configuration|tls|bind|serve))(?=\r?$)/gm);
      for (const marker of new Set(listener ?? [])) {
        const outcome = marker.slice("[Weavemotion HTTPS] ".length);
        await logVastWorkerEvent({ event: "worker_https_startup", profile, instance_id: Number(worker.id),
          event_key: `worker-https:${id}:${outcome}`, details: { outcome, container_port: 18290 } }).catch(() => {});
      }
      const previousProgress = state.progressByInstance[id];
      // Layer sizes turn the image pull into a whole-image percentage.
      const layerSizes = worker.actual_status === "loading" && logs !== null
        ? await imageLayerSizes(typeof worker.image_uuid === "string" ? worker.image_uuid : null) : null;
      // Missing/unreadable logs are not evidence that a download is stalled.
      const progress = workerStartupProgress(logs, String(worker.actual_status),
        previousProgress, now, layerSizes);
      state.progressByInstance[id] = progress;
      // Prefer a worker that can accept the queued job over another still downloading.
      if (!state.progress || progress.stage === "handoff" ||
          (state.progress.stage !== "handoff" && progress.stage === "downloading")) {
        state.progress = progress; state.progressInstanceId = Number(worker.id);
      }
      if (!previousProgress || previousProgress.stage !== progress.stage ||
          previousProgress?.percent !== progress.percent) {
        await logVastWorkerEvent({ event: "startup_progress", profile, instance_id: Number(worker.id),
          details: { stage: progress.stage, percent: progress.percent ?? null, provider_status: String(worker.actual_status) } });
      }
      if (!creationFailed && logs === null && !/no space left on device|(?:disk|filesystem) (?:is )?full|ENOSPC/i.test(String(worker.status_msg ?? ""))) { status = "logs_unavailable"; continue; }
      if (worker.actual_status !== "loading" && !creationFailed) continue;
      if (standbyPending?.phase === "remove" && standbyPending.instanceId === Number(worker.id)) {
        status = "standby_replacement_pending";
        continue;
      }
      const previousImageRate = state.observations[id]?.imageBytesPerSecond;
      const observation = observeStartup(state.observations[id], logs ?? "", now, String(worker.status_msg ?? ""));
      state.observations[id] = observation;
      if (observation.imageBytesPerSecond && observation.imageBytesPerSecond !== previousImageRate) {
        await logVastWorkerEvent({ event: "startup_progress", profile, instance_id: Number(worker.id),
          details: { machine_id: worker.machine_id, stage: "image", bytes_per_second: observation.imageBytesPerSecond } });
      }
      const action = creationFailed ? (demand || (state.attempts ?? 0) < STARTUP_MAX_REPLACEMENTS ? "replace" : "exhausted")
        : startupAction(String(worker.actual_status), observation, demand ? 0 : state.attempts ?? 0, now);
      status = action;
      if (action !== "replace" && action !== "exhausted") continue;
      const machineId = Number(worker.machine_id);
      if (!Number.isInteger(machineId) || machineId <= 0) { status = "host_unknown"; continue; }
      if (creationFailed || observation.diskFull) await logVastWorkerEvent({ event: "startup_failure_detected", profile, instance_id: Number(worker.id),
        details: { machine_id: machineId, reason: creationFailed ? "container_creation_failed" : "disk_full", replacement_budget_scope: demand ? "demand" : "standby" } });
      const receipt = reserveReplacementBudget(budget, now, `startup:${profile}:${worker.id}:${crypto.randomUUID()}`);
      if (!receipt) {
        await logVastWorkerEvent({ event: "replacement_budget_exhausted", profile, instance_id: Number(worker.id),
          details: { attempts: budget.attempts, replacements_today: budget.replacementsToday,
            replacement_budget_scope: demand ? "demand" : "standby",
            exhausted_until: new Date(replacementBudgetUntil(budget, now)).toISOString() } });
        await save();
        return "exhausted";
      }
      state.blocked[String(machineId)] = now + STARTUP_HOST_COOLDOWN_MS;
      state.pending = { instanceId: Number(worker.id), machineId, budgetScope: demand ? "demand" : "standby", budgetReservation: receipt };
      await save(); // Intent and audit receipt durable before any deletion.
      return await finishPending();
    }
    await save();
    return status;
  } finally {
    await admin.from(TABLE).update({ lease_until: new Date(0).toISOString(), lease_token: null })
      .eq("profile", profile).eq("lease_token", token);
  }
}

export async function cachedVastStartupProgress(profile: RenderProfile) {
  const { data, error } = await adminClient().from(TABLE).select("state,checked_at").eq("profile", profile).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const progress = (data.state as VastWatchdogState)?.progress;
  if (!progress) return null;
  return Date.now() - Date.parse(data.checked_at) > 150_000
    ? { ...progress, stale: true, percent: undefined } : progress;
}

// Admission deadlines need evidence from the same instance being considered,
// rather than whichever worker currently owns the pool's display label.
export async function cachedVastStartupProgressByInstance(profile: RenderProfile): Promise<Record<string, RenderProgress>> {
  const { data, error } = await adminClient().from(TABLE).select("state,checked_at").eq("profile", profile).maybeSingle();
  if (error) throw error;
  if (!data) return {};
  const state = data.state as VastWatchdogState;
  const values = { ...state.progressByInstance };
  if (state.progress && state.progressInstanceId && !values[String(state.progressInstanceId)])
    values[String(state.progressInstanceId)] = state.progress;
  if (Date.now() - Date.parse(data.checked_at) > 150_000)
    for (const id of Object.keys(values)) values[id] = { ...values[id], stale: true, percent: undefined };
  return values;
}
