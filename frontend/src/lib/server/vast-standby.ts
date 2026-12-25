import "server-only";
import { adminClient } from "./admin.ts";
import { ensureVastStandbyCapacity, probeVastStandby, resumeVastStandby, setVastStandbyPreparation,
  sleepVastStandby, vastStandbyEnabled, vastStartupWorkers, replaceUnavailableVastStandby,
  updateStartupHostExclusions, safeVastOperationError } from "./vast-render.ts";
import { confirmVastStandbyMissing, inspectVastStandby, inspectVastCachedModels, reconcileVastCharges,
  type VastStandbyInspection } from "./vast-standby-inspection.ts";
import { expectedVastModels, MODEL_INVENTORY_VERSION, type VastGpuIdentity } from "../vast-passive-inspection.ts";
import { logVastWorkerEvent } from "./vast-worker-events.ts";
import { standbyIdleReady } from "../vast-standby-readiness.ts";
import { STANDBY_INTERVAL_MS, standbyCostSample, estimateStandbyInterval, type CostSample } from "../vast-standby-metrics.ts";
import { observeUnavailable, standbyUnavailableEligible, type StandbyUnavailableStreak,
  type StandbyReplacementPending } from "../vast-standby-policy.ts";
import { reserveReplacementBudget, releaseReplacementBudget, commitReplacementBudget,
  replacementBudgetUntil, resetReplacementBudget } from "../vast-demand-resume-policy.ts";
import { STARTUP_HOST_COOLDOWN_MS } from "../vast-startup-policy.ts";
import { renderedWorkerStillWarm } from "../vast-idle-policy.ts";

const TABLE = "comfyTR_vast_startup_watchdog";
const GRACE = 90 * 60_000, INVENTORY_INTERVAL = 24 * 60 * 60_000;
type Observation = {
  firstSeen: number; failures: number; readyAt?: number; ready?: boolean;
  preparing?: boolean; preparationStartedAt?: number; preparationResumes?: number;
  inventoryAt?: number; inventoryVersion?: string; inventoryState?: string;
  identity?: VastGpuIdentity; sample?: CostSample;
  unavailableStreak?: StandbyUnavailableStreak;
};
type ReplacementPending = StandbyReplacementPending & { identity?: VastGpuIdentity; recruitAttempts?: number };

export async function maintainVastStandby() {
  if (!vastStandbyEnabled()) return { status: "disabled" };
  if (process.env.CLIPWEAVE_WORKER_AUTH !== "true" || !process.env.CLIPWEAVE_WORKER_SECRET ||
      !process.env.CLIPWEAVE_WORKER_TLS_CERT) throw new Error("Authenticated worker health must be configured for standby.");
  const admin = adminClient(), token = crypto.randomUUID(), now = Date.now();
  const { error: insertError } = await admin.from(TABLE).upsert({ profile: "standard" }, { onConflict: "profile", ignoreDuplicates: true });
  if (insertError) throw insertError;
  const { data, error } = await admin.from(TABLE).update({ lease_token: token,
    lease_until: new Date(now + 300_000).toISOString() }).eq("profile", "standard")
    .lt("lease_until", new Date(now).toISOString()).select("state").maybeSingle();
  if (error) throw error;
  if (!data) {
    await logVastWorkerEvent({ event: "check_skipped", details: { reason: "lease_busy" } });
    return { status: "checking" };
  }
  const state = data.state ?? {};
  const save = async () => {
    const { data: saved, error } = await admin.from(TABLE).update({ state }).eq("profile", "standard")
      .eq("lease_token", token).select("profile").maybeSingle();
    if (error) throw error;
    if (!saved) throw new Error("Vast standby lease was lost.");
  };
  const active = async () => {
    const { data, error } = await admin.from("comfyTR_render_jobs").select("id")
      .in("status", ["submitting", "queued", "running"]).limit(1);
    if (error) throw error;
    return !!data?.length;
  };
  const mayMutate = async () => {
    const { data: lease, error } = await admin.from(TABLE).select("lease_token,lease_until")
      .eq("profile", "standard").eq("lease_token", token).maybeSingle();
    if (error) throw error;
    return !(await active()) && lease?.lease_token === token && Date.parse(lease.lease_until) > Date.now() + 45_000;
  };
  const recentlyRendered = async (instanceId: number) => {
    const jobs = await admin.from("comfyTR_render_jobs").select("completed_at,updated_at")
      .eq("worker_metadata->vast_worker->>instance_id", String(instanceId))
      .in("status", ["completed", "failed", "cancelled"]).order("updated_at", { ascending: false }).limit(1);
    if (jobs.error) throw jobs.error;
    const last = jobs.data?.[0];
    return renderedWorkerStillWarm(last?.completed_at ?? last?.updated_at, Date.now());
  };
  let operation = "starting_check", operationInstance: number | undefined;
  const cancelUnstartedReplacement = async (reason: string) => {
    const pending = state.standbyReplacementPending as ReplacementPending | undefined;
    if (!pending || pending.phase !== "remove" || pending.removalMayHaveStarted) return false;
    const released = releaseReplacementBudget(state, pending.budgetReservation, Date.now());
    delete state.standbyReplacementPending;
    await save();
    await logVastWorkerEvent({ event: "replacement_cancelled", instance_id: pending.instanceId,
      details: { reason, replacement_budget_released: released,
        replacement_budget_retained: !released, replacements_today: state.replacementsToday } });
    return true;
  };
  try {
    if (Number(state.standbyCheckedAt) > now - STANDBY_INTERVAL_MS + 30_000) {
      await logVastWorkerEvent({ event: "check_skipped", details: { reason: "recent" } });
      return { status: "recent" };
    }
    await logVastWorkerEvent({ event: "check_started", event_key: token, details: { mode: "passive" } });
    const activeRender = await active();
    operation = "listing_workers";
    let workers = await vastStartupWorkers("standard");
    const observations: Record<string, Observation> = state.standbyWorkers ??= {};
    let replacementActivity: string | undefined;
    const processReplacement = async (candidate?: { worker: Record<string, unknown>; inspection: VastStandbyInspection }) => {
      const pending = state.standbyReplacementPending as ReplacementPending | undefined;
      if (!pending) return "none";
      operationInstance = pending.instanceId;
      const expected = pending.identity ?? observations[String(pending.instanceId)]?.identity ?? {
        instanceId: pending.instanceId, machineId: pending.machineId, gpuIds: pending.gpuIds, binding: "captured" as const,
      };
      const excludeOldHost = async () => {
        state.blocked ??= {};
        state.blocked[String(pending.machineId)] = Math.max(Number(state.blocked[String(pending.machineId)]) || 0,
          Date.now() + STARTUP_HOST_COOLDOWN_MS);
        await save();
        operation = "excluding_host";
        await updateStartupHostExclusions("standard", Object.keys(state.blocked).map(Number), []);
      };
      if (pending.phase === "remove") {
        operation = "listing_replacement_target";
        const current = candidate?.worker ?? (await vastStartupWorkers("standard")).find(worker => Number(worker.id) === pending.instanceId);
        if (current) {
          if (!(await mayMutate())) {
            await cancelUnstartedReplacement("render_or_lease_protected");
            return "protected";
          }
          operation = "confirming_gpu_availability";
          // A new candidate already has a fresh observation in this invocation.
          // Replayed intents require a new one; never cache across invocations.
          const inspect = pending.removalMayHaveStarted ? null : candidate?.inspection ?? await inspectVastStandby(current, expected);
          if (inspect?.availability === "available") {
            await cancelUnstartedReplacement("gpu_available_again");
            return "replacement_cancelled";
          }
          if (inspect && (inspect.availability !== "unavailable" || !inspect.identity ||
              !["stopped", "exited"].includes(inspect.providerStatus ?? ""))) {
            await cancelUnstartedReplacement("gpu_confirmation_unknown");
            return "replacement_deferred";
          }
          // Exclude the old host before deletion can release a recruitment slot.
          // Refresh after crashes or delayed retries: preparation can outlast
          // the normal one-hour host exclusion.
          await excludeOldHost();
          if (!(await mayMutate())) {
            await cancelUnstartedReplacement("render_or_lease_protected");
            return "protected";
          }
          // Admission checks are cheap database reads. Repeat the expensive
          // marketplace/ownership census once near DELETE, rather than in
          // every helper callback and exhausting provider request limits.
          const alreadyStarted = pending.removalMayHaveStarted;
          let confirmationVeto = "render_or_worker_protected";
          operation = "removing_worker";
          const removal = await replaceUnavailableVastStandby(pending.instanceId, mayMutate, expected, async () => {
            if (!pending.removalMayHaveStarted) {
              operation = "final_gpu_confirmation";
              const evidence = await inspectVastStandby(current, expected);
              if (evidence.availability !== "unavailable" || !["stopped", "exited"].includes(evidence.providerStatus ?? "") ||
                  evidence.identity?.instanceId !== pending.instanceId || evidence.identity.machineId !== pending.machineId ||
                  JSON.stringify([...evidence.identity.gpuIds].sort((a, b) => a - b)) !==
                    JSON.stringify([...pending.gpuIds].sort((a, b) => a - b))) {
                confirmationVeto = evidence.availability === "available" ? "gpu_available_again" : "gpu_confirmation_unknown";
                return false;
              }
              if (!(await mayMutate())) return false;
            }
            // Configure the native replacement's download window only after
            // final marketplace proof, before DELETE can free its slot.
            operation = "configuring_preparation";
            await setVastStandbyPreparation(true);
            if (!(await mayMutate())) return false;
            pending.removalMayHaveStarted = true;
            await save();
            operation = "removing_worker";
            return true;
          });
          if (removal === "protected") {
            if (!alreadyStarted) {
              delete pending.removalMayHaveStarted;
              await cancelUnstartedReplacement(confirmationVeto);
            }
            return "protected";
          }
          if (removal === "removed") {
            commitReplacementBudget(state, pending.budgetReservation, Date.now());
            await save();
          }
        }
        operation = "confirming_removal";
        if (!(await confirmVastStandbyMissing(pending.instanceId))) {
          // Native recruitment can appear while the old individual lookup is
          // temporarily inconclusive. Preserve its adoption/preparation clock.
          if (!workers.some(worker => Number(worker.id) !== pending.instanceId))
            await cancelUnstartedReplacement("removal_unconfirmed");
          return "removal_pending";
        }
        commitReplacementBudget(state, pending.budgetReservation, Date.now());
        await logVastWorkerEvent({ event: "worker_removed", instance_id: pending.instanceId,
          event_key: `standby-removed:${pending.instanceId}:${pending.requestedAt}`,
          details: { purpose: "unavailable_gpu", provider_confirmed: true } });
        pending.phase = "recruit"; pending.removedAt ??= Date.now();
        state.standbyRecruitingAt = pending.removedAt;
        state.standbyPreparationStartedAt = pending.removedAt;
        state.demandPreparationStartedAt = pending.removedAt;
        // Fulfil this already-charged replacement even if it consumed the last
        // daily budget slot; render demand uses the same durable permission.
        state.demandRecruitmentPending = { startedAt: pending.removedAt };
        delete state.standbyRetryAfter;
        delete observations[String(pending.instanceId)];
        if (state.demandResumes) delete state.demandResumes[String(pending.instanceId)];
        await save();
      }
      const replacementWorkers = (await vastStartupWorkers("standard")).filter(worker => Number(worker.id) !== pending.instanceId);
      if (replacementWorkers.length) {
        const beganAt = Math.min(pending.removedAt ?? pending.requestedAt, ...replacementWorkers.map(worker => {
          const previous = observations[String(worker.id)];
          return previous?.preparationStartedAt ?? previous?.firstSeen ?? Infinity;
        }));
        if (Date.now() - beganAt < GRACE && await mayMutate()) await setVastStandbyPreparation(true);
        state.standbyRecruitingAt = beganAt; state.standbyPreparationStartedAt = beganAt;
        state.demandPreparationStartedAt = beganAt;
        for (const worker of replacementWorkers) {
          const key = String(worker.id), previous = observations[key];
          // Native recruitment can be observed before individual disappearance
          // is confirmed. Hydrate that earlier observation without restarting it.
          const startedAt = Math.min(previous?.preparationStartedAt ?? previous?.firstSeen ?? beganAt, beganAt);
          const expired = previous?.preparing === false && previous.preparationStartedAt !== undefined &&
            Date.now() - previous.preparationStartedAt >= GRACE;
          observations[key] = { ...previous, firstSeen: Math.min(previous?.firstSeen ?? beganAt, beganAt),
            failures: previous?.failures ?? 0, preparing: !previous?.ready && previous?.inventoryState !== "present" && !expired,
            preparationStartedAt: startedAt };
        }
        delete state.standbyReplacementPending; delete state.demandRecruitmentPending;
        await save();
        await logVastWorkerEvent({ event: "replacement_preparing", instance_id: pending.instanceId,
          details: { new_instance_ids: replacementWorkers.map(worker => Number(worker.id)) } });
        return "preparing";
      }
      const elapsed = Date.now() - Number(pending.removedAt ?? pending.requestedAt);
      if (elapsed >= GRACE) {
        await setVastStandbyPreparation(false);
        delete state.standbyReplacementPending; delete state.demandRecruitmentPending;
        state.standbyRetryAfter = Date.now() + 60 * 60_000;
        await save();
        await logVastWorkerEvent({ event: "preparation_timeout", details: { purpose: "replacement", limit_minutes: 90 } });
        return "preparation_timeout";
      }
      if (!(await mayMutate())) return "render_active";
      pending.recruitAttempts = (pending.recruitAttempts ?? 0) + 1;
      await save();
      await logVastWorkerEvent({ event: pending.recruitAttempts === 1 ? "recruitment_started" : "recruitment_retry",
        details: { purpose: "unavailable_gpu", attempt: pending.recruitAttempts } });
      if (await mayMutate()) {
        await excludeOldHost();
        if (await mayMutate()) {
          operation = "recruiting_replacement";
          await ensureVastStandbyCapacity(true);
        }
      }
      return "recruiting";
    };
    if (state.standbyReplacementPending) {
      replacementActivity = await processReplacement();
      workers = await vastStartupWorkers("standard");
    }
    // A missing list row is ambiguous. Confirm each saved contract independently
    // before forgetting it or permitting replacement recruitment.
    for (const id of Object.keys(observations)) if (!workers.some(w => String(w.id) === id)) {
      const gone = await confirmVastStandbyMissing(Number(id)).catch(() => false);
      await logVastWorkerEvent({ event: "worker_missing", instance_id: Number(id),
        details: { reason: gone ? "confirmed_gone" : "listing_missing_unconfirmed" } });
      if (gone) delete observations[id];
    }
    const results: { instanceId: number; status: string; availability?: string }[] = [];
    for (const worker of workers) {
      const id = Number(worker.id), key = String(id), providerStatus = String(worker.actual_status);
      operationInstance = id; operation = "inspecting_worker";
      const knownPreparationStart = Math.max(Number(state.standbyPreparationStartedAt) || 0,
        Number(state.demandPreparationStartedAt) || 0) || undefined;
      // A worker first observed after the deadline still needs expiry enforced.
      // Hydrate only a new observation; a timed-out cached one stays passive.
      const observation = observations[key] ??= { firstSeen: knownPreparationStart ?? now, failures: 0,
        preparing: !!knownPreparationStart, preparationStartedAt: knownPreparationStart };
      const inspection = await inspectVastStandby(worker, observation.identity);
      const providerCold = ["stopped", "exited"].includes(inspection.providerStatus ?? "");
      if (inspection.identity) observation.identity = inspection.identity;
      observation.unavailableStreak = observeUnavailable(observation.unavailableStreak,
        { availability: activeRender || !["stopped", "exited"].includes(providerStatus) || !providerCold ? "unknown" : inspection.availability,
          identity: inspection.identity, at: now });
      await logVastWorkerEvent({ event: "passive_availability", instance_id: id,
        details: { availability: inspection.availability, reason: inspection.reason,
          identity: inspection.identity ?? null, checked_at: inspection.checkedAt } });
      const price = inspection.currentPricing ? {
        gpu_hourly_usd: inspection.currentPricing.gpuHourlyUsd,
        storage_hourly_usd: inspection.currentPricing.storageHourlyUsd,
        total_hourly_usd: inspection.currentPricing.totalHourlyUsd,
      } : undefined;
      const snapshotChanged = inspection.providerStatus !== null && inspection.providerStatus !== providerStatus;
      if (price) await logVastWorkerEvent({ event: "worker_price", instance_id: id,
        details: { ...price, status: inspection.providerStatus ?? providerStatus, source: "provider_current" } });
      // A render can start and finish between two idle samples. Exclude that
      // interval too, rather than charging its GPU time to keeping standby.
      let interveningRender = false;
      if (!activeRender && observation.sample?.standby) {
        const recent = await admin.from("comfyTR_render_jobs").select("id")
          .gt("updated_at", new Date(observation.sample.at).toISOString()).limit(1);
        if (recent.error) throw recent.error;
        interveningRender = !!recent.data?.length;
      }
      const sample = snapshotChanged ? { at: now, status: "transitioning", standby: !activeRender, hourly: null }
        : standbyCostSample(worker, !activeRender && !interveningRender, now, process.env.VAST_STANDBY_STORAGE_USD_PER_GB_MONTH, price);
      await logVastWorkerEvent({ event: "worker_sample", event_key: `${token}:${id}:sample`, instance_id: id,
        ...estimateStandbyInterval(observation.sample, sample),
        details: { status: sample.status, standby: sample.standby, hourly_usd: sample.hourly,
          intervening_render: interveningRender,
          gpu_name: typeof worker.gpu_name === "string" ? worker.gpu_name : null, disk_gb: Number(worker.disk_space) || null } });
      observation.sample = sample;
      const stopped = ["stopped", "exited"].includes(providerStatus);
      const inventoryVersion = `${MODEL_INVENTORY_VERSION}:${String(worker.image_uuid ?? worker.image ?? "unknown")}`;
      if (stopped && (observation.inventoryVersion !== inventoryVersion || !observation.inventoryAt ||
          now - observation.inventoryAt >= INVENTORY_INTERVAL || observation.inventoryState !== "present")) {
        const inventory = await inspectVastCachedModels(worker);
        const expected = new Set(expectedVastModels().map(file => file.path));
        const requiredFiles = inventory.files.filter(file => expected.has(file.path));
        observation.inventoryState = inventory.status === "complete" ? "present" : inventory.status === "missing" ? "missing" : "unknown";
        observation.inventoryAt = now; observation.inventoryVersion = inventoryVersion;
        await logVastWorkerEvent({ event: "model_inventory", instance_id: id,
          details: { state: observation.inventoryState, present_files: requiredFiles.filter(file => file.bytes > 0).length,
            expected_files: inventory.expectedFiles, bytes: requiredFiles.reduce((sum, file) => sum + file.bytes, 0),
            missing_files: inventory.missing, mismatched_files: inventory.mismatched,
            reason: inventory.reason, manifest_version: inventoryVersion,
            validation: "expected_file_sizes_no_checksum" } });
      }
      let result = stopped ? `passive_${inspection.availability}` : "preparing";
      const preparationExpired = observation.preparing && now - Number(observation.preparationStartedAt ?? observation.firstSeen) >= GRACE;
      if (preparationExpired) {
        // No active floor survives expiry, including while unrelated renders run.
        // Releasing a floor does not interrupt an assigned render.
        await setVastStandbyPreparation(false);
        observation.preparing = false;
        result = "preparation_timeout";
        await logVastWorkerEvent({ event: "preparation_timeout", instance_id: id, details: { limit_minutes: 90 } });
      }
      if (stopped && observation.inventoryState === "present") {
        // Existing cached workers remain asleep even if never runtime-verified.
        // File presence is not a CUDA/readiness guarantee; demand verifies that.
        if (observation.preparing) await setVastStandbyPreparation(false);
        observation.preparing = false;
        delete state.standbyRecruitingAt; delete state.standbyPreparationStartedAt;
      } else if (stopped && observation.preparing && !preparationExpired && !activeRender &&
          observation.inventoryState === "missing" && (observation.preparationResumes ?? 0) < 3 && await mayMutate()) {
        observation.preparationResumes = (observation.preparationResumes ?? 0) + 1;
        await save(); // Attempt budget durable before a billable state change.
        await logVastWorkerEvent({ event: "resume_requested", instance_id: id,
          details: { purpose: "initial_preparation", attempt: observation.preparationResumes } });
        if (await mayMutate()) {
          await setVastStandbyPreparation(true);
          if (!(await mayMutate())) { results.push({ instanceId: id, status: "protected", availability: inspection.availability }); continue; }
          await resumeVastStandby(id);
          result = "preparation_resuming";
        } else result = "protected";
      } else if (providerStatus === "running") {
        try {
          const health = await probeVastStandby(worker);
          if (standbyIdleReady(health)) {
            const verifiedAt = Date.now();
            if (!observation.readyAt || observation.preparing) await logVastWorkerEvent({ event: "worker_ready", instance_id: id,
              duration_ms: verifiedAt - (observation.preparationStartedAt ?? observation.firstSeen),
              details: { kind: observation.preparing ? "cold_start" : "already_ready", timing: "observed" } });
            observation.readyAt = verifiedAt; observation.ready = true; observation.failures = 0;
            observation.preparing = false;
            result = activeRender ? "render_active" : await recentlyRendered(id) ? "warm_after_render"
              : await sleepVastStandby(id, async () => await mayMutate() && !await recentlyRendered(id) && await mayMutate());
            if (result === "sleep_requested") {
              observation.sample = { at: Date.now(), status: "transitioning", standby: true, hourly: null };
              delete state.standbyRecruitingAt; delete state.standbyPreparationStartedAt;
            }
          } else if (health.busy === true || (Array.isArray(health.active_job_ids) && health.active_job_ids.length)) result = "busy";
          else result = preparationExpired ? "preparation_timeout" : "not_ready";
        } catch { result = "health_unavailable"; }
      } else if (stopped && !observation.preparing && observation.inventoryState === "missing" && !preparationExpired) {
        result = "cache_incomplete";
      }
      observation.failures = inspection.availability === "unavailable" ? observation.failures + 1 : 0;
      // Unknown snapshots never cause replacement. Confirm an exact negative
      // again in this invocation, before deletion, without waiting another cron.
      if (!state.standbyReplacementPending && stopped && providerCold && !observation.preparing && !activeRender && inspection.identity &&
          standbyUnavailableEligible(observation.unavailableStreak, inspection.identity, now) && await mayMutate()) {
        resetReplacementBudget(state, now, !!(state.pending || state.demandPending));
        const receipt = !state.pending && !state.demandPending
          ? reserveReplacementBudget(state, now, `standby:${id}:${now}`) : null;
        if (receipt) {
          state.blocked ??= {};
          state.blocked[String(inspection.identity.machineId)] = Math.max(Number(state.blocked[String(inspection.identity.machineId)]) || 0,
            now + STARTUP_HOST_COOLDOWN_MS);
          state.standbyReplacementPending = { instanceId: id, machineId: inspection.identity.machineId,
            gpuIds: inspection.identity.gpuIds, identity: inspection.identity, requestedAt: now, phase: "remove",
            budgetReservation: receipt };
          await save();
          await logVastWorkerEvent({ event: "replacement_requested", instance_id: id,
            event_key: `standby-replacement:${id}:${now}`, details: { reason: "gpu_unavailable",
              confirmation: "fresh_exact_gpu_same_check", consecutive_failures: observation.unavailableStreak?.count,
              replacements_today: state.replacementsToday } });
          replacementActivity = result = await processReplacement({ worker, inspection });
        } else {
          result = "replacement_budget_exhausted";
          await logVastWorkerEvent({ event: "replacement_budget_exhausted", instance_id: id,
            details: { exhausted_until: replacementBudgetUntil(state, now) || null } });
        }
      }
      await logVastWorkerEvent({ event: observations[key] ? "worker_check" : "replacement_progress", instance_id: id,
        details: { result, consecutive_failures: observation.failures, last_runtime_verified_at:
          observation.readyAt ? new Date(observation.readyAt).toISOString() : null } });
      results.push({ instanceId: id, status: result, availability: inspection.availability });
    }
    if (replacementActivity) workers = await vastStartupWorkers("standard");
    let status = replacementActivity ?? (workers.length ? "checked" : Object.keys(observations).length ? "unknown" : "recruiting");
    if (!state.standbyReplacementPending && !workers.length && !Object.keys(observations).length) {
      const day = new Date(now).toISOString().slice(0, 10);
      if (state.standbyRecruitmentDay !== day) {
        state.standbyRecruitmentDay = day; state.standbyRecruitmentsToday = 0;
      }
      let expired = state.standbyPreparationStartedAt && now - Number(state.standbyPreparationStartedAt) >= GRACE;
      if (expired) {
        state.standbyRetryAfter ??= now + 60 * 60_000;
        if (now >= Number(state.standbyRetryAfter) && Number(state.standbyRecruitmentsToday) < 3) {
          // A new bounded window after cooldown, never an extension of the
          // expired attempt. At most an initial window plus two retries/day.
          delete state.standbyPreparationStartedAt; delete state.standbyRecruitingAt;
          delete state.standbyRetryAfter; expired = false;
        }
      }
      const recruitmentBudgetExceeded = !state.standbyRecruitingAt && Number(state.standbyRecruitmentsToday) >= 3;
      if (activeRender || Number(state.exhaustedUntil) > now || expired || recruitmentBudgetExceeded) {
        status = activeRender ? "busy" : expired ? "preparation_timeout" : recruitmentBudgetExceeded ? "recruitment_budget_exhausted" : "cooldown";
        await logVastWorkerEvent({ event: "check_skipped", details: { reason: status } });
      } else if (await mayMutate()) {
        const firstRecruitment = !state.standbyRecruitingAt;
        state.standbyRecruitingAt ??= now; state.standbyPreparationStartedAt ??= now;
        if (firstRecruitment) state.standbyRecruitmentsToday = Number(state.standbyRecruitmentsToday) + 1;
        await save();
        if (firstRecruitment) await logVastWorkerEvent({ event: "recruitment_started" });
        if (await mayMutate()) await ensureVastStandbyCapacity(true);
      }
    }
    // Reconcile provider-reported gross charges at most hourly, including the
    // previous UTC day so delayed/rounded charges can settle after midnight.
    if (!state.standbyBillingAt || now - Number(state.standbyBillingAt) >= 60 * 60_000) {
      try {
        const since = new Date(now); since.setUTCHours(0, 0, 0, 0); since.setUTCDate(since.getUTCDate() - 1);
        const historyIds: number[] = [];
        let historyComplete = false;
        for (let offset = 0; offset < 20_000; offset += 1000) {
          const { data: historical, error: historyError } = await admin.from("comfyTR_vast_worker_events")
            .select("id,instance_id").eq("profile", "standard").gte("occurred_at", since.toISOString())
            .not("instance_id", "is", null).order("id", { ascending: true }).range(offset, offset + 999);
          if (historyError) throw historyError;
          historyIds.push(...(historical ?? []).map(row => Number(row.instance_id)));
          if ((historical?.length ?? 0) < 1000) { historyComplete = true; break; }
        }
        if (!historyComplete) await logVastWorkerEvent({ event: "billing_unavailable", details: { reason: "historical_worker_lookup_incomplete" } });
        const ids = [...new Set([...workers.map(w => Number(w.id)), ...Object.keys(observations).map(Number),
          ...historyIds])].filter(id => Number.isSafeInteger(id) && id > 0);
        if (ids.length) {
          // Vast aggregates a contract over the queried range: query each UTC
          // day separately so a two-day total is never labelled as one day.
          for (let start = since.getTime(); start < now; start += 86400_000) {
            const billing = await reconcileVastCharges({ since: Math.floor(start / 1000),
              until: Math.floor(Math.min(start + 86400_000 - 1000, now) / 1000), instanceIds: ids });
            for (const charge of billing.charges) await logVastWorkerEvent({ event: "billing_snapshot", instance_id: charge.instanceId,
              details: { day: charge.day, total_usd: charge.totalUsd, gpu_usd: charge.gpuUsd,
                storage_usd: charge.storageUsd, network_usd: charge.networkUsd, complete: billing.complete && historyComplete,
                reported_at: new Date(now).toISOString() } });
            if (!billing.complete) await logVastWorkerEvent({ event: "billing_unavailable", details: { reason: billing.reason } });
          }
        }
        state.standbyBillingAt = now;
      } catch {
        await logVastWorkerEvent({ event: "billing_unavailable", details: { reason: "provider_report_unavailable" } });
      }
    }
    state.standbyCheckedAt = now;
    await save();
    await logVastWorkerEvent({ event: "check_completed", duration_ms: Date.now() - now,
      details: { status, mode: "passive", active_render: activeRender } });
    return { status, workers: results };
  } catch (error) {
    const failure = { reason: "provider_or_database_error", operation, ...safeVastOperationError(error) };
    // Before the pre-DELETE marker there is no ambiguous external mutation to
    // retain a reservation for. A failed lookup must not consume a whole day.
    await cancelUnstartedReplacement("check_failed_before_removal").catch(() => undefined);
    await logVastWorkerEvent({ event: "check_failed", instance_id: operationInstance, duration_ms: Date.now() - now,
      details: failure });
    throw error;
  } finally {
    await admin.from(TABLE).update({ lease_until: new Date(0).toISOString(), lease_token: null })
      .eq("profile", "standard").eq("lease_token", token);
  }
}
