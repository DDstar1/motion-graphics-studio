import "server-only";
import { isPlatformAdmin } from "./billing-access.ts";
import { debugLog } from "./debug-log.ts";
import { vastFailureReason } from "../vast-liveness-policy.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { createRenderDeliveryToken } from "@/lib/server/render-delivery";
import { getRenderPayload, deleteRenderPayload, r2VideoPath, signedVideoUpload, signedMediaUrl } from "@/lib/server/video-storage";
import { routeVastJobWorker, routeDedicatedGpu, startVastRender, restoreVastIdleTimeout, vastWorkerFor, assignedVastWorkerStopped, vastStartupWorkers, type RenderProfile } from "@/lib/server/vast-render";
import { resumeVastForDemand, recordVastDemandReady } from "./vast-demand-resume.ts";
import { vastStartupTiming } from "../vast-host-ranking.ts";
import { internalRenderHeaders } from "@/lib/server/internal-render";
import { checkVastStartup, cachedVastStartupProgress, cachedVastStartupProgressByInstance } from "@/lib/server/vast-startup-watchdog";
import { queuedHandoffProgress, queuedAllocationFailureProgress } from "../startup-progress.ts";
import { vastFundingFailureMessage } from "../vast-operation-error.ts";
import { assertVastActivationFunding, usesManagedVastVolumeWorkers } from "./vast-render.ts";

// Hands queued Vast jobs to ready workers. Used by the render route (submit and
// status polls) and by the self-renewing background dispatcher.

import { vastQueueAction, hasRecentVastStartupProgress, VAST_QUEUE_TIMEOUT_MS, VAST_STARTUP_TIMEOUT_MS } from "../vast-queue-policy.ts";
import { quarantinedVastWorkerIds, quarantineVastWorker } from "./vast-worker-recovery.ts";
import { logVastWorkerEvent } from "./vast-worker-events.ts";
import { vastQueueTurn } from "./vast-queue-order.ts";
import { accountGpuGenerationEnabled } from "../account-gpu-policy.ts";
import { ensureAccountGpuRental, accountGpuStartupProgress } from "./account-gpu-rental.ts";
import type { RenderProgress } from "../render-progress.ts";

const JOBS = "comfyTR_render_jobs";
// Vast router requests are created with a 60 s replay window.
const VAST_REQUEST_REUSE_MS = 50 * 1000;

// Stage deadlines and stop confirmation use real progress and separate liveness.
export async function failStalledVastJob(candidate: { id: string; status: string; runpod_job_id?: string | null }) {
  if (!["queued", "running"].includes(candidate.status) || !String(candidate.runpod_job_id).startsWith("vast:") || /^vast:(waiting|dispatching):/.test(String(candidate.runpod_job_id))) return false;
  const admin = adminClient();
  const { data: job, error: readError } = await admin.from(JOBS).select("id,status,runpod_job_id,updated_at,heartbeat_at,progress,worker_metadata").eq("id", candidate.id).maybeSingle();
  if (readError) throw readError;
  if (!job || !["queued", "running"].includes(job.status)) return false;
  const metadata = job.worker_metadata ?? {};
  const instanceId = Number(metadata.vast_worker?.instance_id);
  // A known expired progress deadline needs no provider call. In particular a
  // slow or unreachable provider must not prevent the independent stall sweep.
  const progressReason = vastFailureReason(job, metadata.vast_assigned_at, undefined, false);
  const stopped = !progressReason && Number.isInteger(instanceId) && instanceId > 0
    ? await assignedVastWorkerStopped(instanceId, job.id).catch(() => false) : false;
  const now = new Date().toISOString();
  const stoppedSince = stopped ? metadata.vast_stopped_since ?? now : undefined;
  const reason = progressReason ?? vastFailureReason(job, metadata.vast_assigned_at, stoppedSince, stopped);
  if (!reason) {
    if (metadata.vast_stopped_since !== stoppedSince) await admin.from(JOBS)
      .update({ worker_metadata: { ...metadata, vast_stopped_since: stoppedSince ?? null } })
      .eq("id", job.id).eq("updated_at", job.updated_at).in("status", ["queued", "running"]);
    return false;
  }
  const messages: Record<string, string> = {
    worker_stopped: "The assigned GPU was confirmed stopped before your video finished.",
    heartbeat_lost: "The render stopped reporting activity before your video finished.",
    stage_stalled: "The render is alive but made no progress within this stage's time limit.",
    render_deadline: "The render exceeded its 90-minute processing limit.",
  };
  const { data: failed, error } = await admin.rpc("comfyTR_fail_vast_render_if_unchanged", {
    job_uuid: job.id, expected_updated_at: job.updated_at, expected_heartbeat_at: job.heartbeat_at,
    failure_message: `${messages[reason]} Your reserved credit has been released. Please try again.`,
    evidence: { reason, instance_id: instanceId || null, observed_at: now, stopped, stopped_since: stoppedSince ?? null,
      last_progress_at: job.progress?.updated_at ?? null, last_heartbeat_at: job.heartbeat_at, stage: job.progress?.stage ?? null },
  });
  if (error) throw error;
  if (!failed) return false;
  await deleteRenderPayload(job.id).catch(() => undefined);
  return true;
}

export type RenderJobRow = {
  fixed_charge_cents?: number | null;
  id: string;
  project_id: string;
  clip_id: string;
  [key: string]: unknown;
};

// One-use upload URL and signed callback targets for a worker.
export async function prepareRenderDelivery(client: SupabaseClient, job: RenderJobRow, attemptId?: string) {
  const { data: narrationProject, error: narrationProjectError } = await client.from("comfyTR_projects").select("project_kind,default_narrator_voice").eq("id",job.project_id).eq("owner_id",String(job.owner_id)).single();
  if(narrationProjectError)throw narrationProjectError;
  const useElevenTiming = narrationProject.project_kind === "narration" && narrationProject.default_narrator_voice?.engine === "elevenlabs";
  const deliveryPath = r2VideoPath(`${String(job.owner_id)}/${job.project_id}/${job.clip_id}/${crypto.randomUUID()}.mp4`);
  const uploadUrl = await signedVideoUpload(deliveryPath.slice(3));
  const deliveryToken = createRenderDeliveryToken(job.id, deliveryPath, attemptId);
  // The bare domain redirects to www, and workers do not follow redirects.
  const callbackOrigin = process.env.RENDER_CALLBACK_ORIGIN ?? "https://www.weavemotion.xyz";
  if (!/^https:\/\//i.test(callbackOrigin)) return undefined;
  return {
    upload_url: uploadUrl,
    subtitle_engine: useElevenTiming ? "elevenlabs" : "whisperx",
    completion_url: new URL("/api/renders/complete", callbackOrigin).toString(),
    failure_url: new URL("/api/renders/fail", callbackOrigin).toString(),
    progress_url: new URL("/api/renders/progress", callbackOrigin).toString(),
    job_id: job.id, storage_path: deliveryPath,
    ...(attemptId ? { attempt_id: attemptId } : {}),
    expires_at: deliveryToken.expiresAt, token: deliveryToken.token,
  };
}

// Hands one queued Vast job to a ready worker, if there is one. Safe to call
// from overlapping requests: the job is claimed atomically first, and a claim
// abandoned mid-way (a crashed request) is retaken after two minutes.
export async function dispatchVastJob(jobId: string) {
  const admin = adminClient();
  const staleClaim = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: claimed, error: claimError } = await admin.from(JOBS)
    .update({ runpod_job_id: `vast:dispatching:${jobId}`, updated_at: new Date().toISOString() })
    .eq("id", jobId).eq("status", "queued")
    .or(`runpod_job_id.eq.vast:waiting:${jobId},and(runpod_job_id.eq.vast:dispatching:${jobId},updated_at.lt.${staleClaim})`)
    .select("id,project_id,clip_id,owner_id,worker_metadata,created_at,render_profile,gpu_rental_id,gpu_upgrade_pending");
  if (claimError) throw claimError;
  const job = claimed?.[0];
  if (!job) return;
  const metadata = (job.worker_metadata && typeof job.worker_metadata === "object" ? job.worker_metadata : {}) as Record<string, unknown>;
  // Dispatch re-runs every few seconds while a job waits, so a pass is logged
  // only when its outcome differs from the previous pass.
  const requeue = async (extra: Record<string, unknown> = {}, outcome = "requeued") => {
    if (metadata.dispatch_outcome !== outcome) {
      debugLog("render-dispatch", "outcome_changed", {
        jobId, outcome, previous: metadata.dispatch_outcome ?? null, profile: job.render_profile,
        queuePosition: extra.vast_queue_position ?? metadata.vast_queue_position ?? null,
        diagnostic: extra.vast_handoff_diagnostic ?? null, startupStatus: extra.vast_startup_status ?? null,
      }, outcome.startsWith("dispatch_error") ? "error" : "info");
    }
    extra = { ...extra, dispatch_outcome: outcome };
    // Maintenance and recovery waits also need the current pool download
    // progress; otherwise they retain an old image stage or 0% indefinitely.
    const progress = "startup_progress" in extra ? extra.startup_progress
      : accountGpuGenerationEnabled() ? metadata.startup_progress ?? null
      : await cachedVastStartupProgress(job.render_profile === "enhanced" ? "enhanced" : "standard")
        .catch(() => metadata.startup_progress ?? null);
    return admin.from(JOBS).update({
      runpod_job_id: `vast:waiting:${jobId}`, worker_metadata: { ...metadata, startup_progress: progress, ...extra },
      updated_at: new Date().toISOString(),
    }).eq("id", jobId).eq("runpod_job_id", `vast:dispatching:${jobId}`);
  };
  let started = false;
  try {
    const accountGpu = accountGpuGenerationEnabled();
    if (accountGpu && !job.gpu_rental_id) {
      let fast = metadata.generation_speed === "fast";
      if (fast) {
        const { data, error } = await admin.auth.admin.getUserById(job.owner_id);
        if (error) throw error;
        fast = !!data.user && isPlatformAdmin(data.user);
      }
      try {
        job.gpu_rental_id = await ensureAccountGpuRental(job.owner_id,jobId,
          job.render_profile === "enhanced" ? "enhanced" : "standard",fast);
        job.gpu_upgrade_pending = false;
        delete metadata.vast_wait_seconds;
        delete metadata.vast_wait_at;
        delete metadata.vast_wait_after_setup;
        delete metadata.vast_wait_overrun;
        metadata.vast_queue_position = 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Your GPU could not be assigned.";
        if (/INSUFFICIENT_FUNDS|spending limit/.test(message) || Date.now()-Date.parse(String(job.created_at))>=VAST_QUEUE_TIMEOUT_MS) {
          const failure = /INSUFFICIENT_FUNDS|spending limit/.test(message) ? message
            : "No GPU became available for your account within the startup deadline. Please retry later.";
          const failed=await admin.rpc("comfyTR_fail_vast_render",{job_uuid:jobId,failure_message:failure});
          if(failed.error)throw failed.error;
          await deleteRenderPayload(jobId).catch(()=>undefined);
          return;
        }
        await requeue({vast_queue_position:1,vast_wait_seconds:null,vast_wait_at:null,vast_wait_after_setup:false,
          vast_wait_overrun:false,startup_progress:null,account_gpu_message:message},"waiting_for_account_gpu");
        return;
      }
    }
    let dedicated;
    let sharedWonUpgrade=false;
    if(!accountGpu && job.gpu_upgrade_pending && await (await import("./vast-render.ts")).sharedGpuReadyForUpgrade(
      job.render_profile==="enhanced"?"enhanced":"standard").catch(()=>false)){
      const turn=await vastQueueTurn(jobId);
      sharedWonUpgrade=turn.turn;
      if(sharedWonUpgrade)metadata.generation_speed="slow";
    }
    if(job.gpu_rental_id && !sharedWonUpgrade){
      const readRental=()=>admin.from("comfyTR_gpu_rentals").select("id,status,profile,fast,current_job,choice")
        .eq("owner_id",job.owner_id).eq("id",job.gpu_rental_id).single();
      let rental=await readRental();
      if(rental.error)throw rental.error;
      if(rental.data?.current_job!==jobId){
        try{
          await (await import("./gpu-rentals.ts")).attachGpuRental(job.owner_id,job.gpu_rental_id,jobId);
        }catch(error){
          const message=error instanceof Error?error.message:"Rental unavailable.";
          if(/INSUFFICIENT_FUNDS|expired|spending limit/.test(message)){
            const failed=await admin.rpc("comfyTR_fail_vast_render",{job_uuid:jobId,failure_message:message});
            if(failed.error)throw failed.error;
            return;
          }
          throw error;
        }
        rental=await readRental();
        if(rental.error)throw rental.error;
        if(rental.data?.current_job!==jobId){await requeue({},"waiting_for_dedicated_gpu");return;}
      }
      if(rental.data?.status!=="active")throw new Error("Rental is unavailable.");
      dedicated=rental.data;
    }
    if (dedicated) metadata.generation_speed = dedicated.fast ? "fast" : "slow";
    if (accountGpu && !dedicated) throw new Error("An account-specific GPU is required before rendering.");
    // Older queued jobs may still have a Fast setting saved before it was restricted.
    if (!dedicated && metadata.generation_speed === "fast") {
      const { data, error } = await admin.auth.admin.getUserById(job.owner_id);
      if (error) throw error;
      if (!data.user || !isPlatformAdmin(data.user)) metadata.generation_speed = "slow";
    }
    // A router request lives for its 60 s replay window. Reuse it inside the
    // window so polls do not pile up requests, but start a fresh one after it,
    // or Vast stops seeing any demand and never wakes a worker.
    const requestAge = Date.now() - Number(metadata.vast_request_at ?? 0);
    const reuse = requestAge < VAST_REQUEST_REUSE_MS ? Number(metadata.vast_request_idx) || 0 : 0;
    const renderProfile: RenderProfile = job.render_profile === "enhanced" ? "enhanced" : "standard";
    // Render rows exist before dispatch. An existing row protects the worker
    // from maintenance; a newly submitted row waits for an in-flight sleep to
    // finish, preventing admission between the last idle check and provider stop.
    const maintenance = await admin.from("comfyTR_vast_startup_watchdog").select("lease_until")
      .eq("profile", renderProfile).maybeSingle();
    if (maintenance.error) throw maintenance.error;
    if (maintenance.data && Date.parse(maintenance.data.lease_until) > Date.now()) {
      await requeue({}, "maintenance_lease");
      return;
    }
    // Only the admitted render recruits shared capacity. A render waiting behind live work is not short of
    // GPU capacity, so its queue deadline starts when its turn comes.
    const turn = (dedicated || metadata.generation_speed === "fast") ? {turn:true,position:1,waitSeconds:0,afterSetup:false,overrun:false} : await vastQueueTurn(jobId);
    if (!turn.turn) {
      metadata.vast_queue_turn_at = null;
      await requeue({ vast_queue_position: turn.position, vast_wait_seconds: turn.waitSeconds, vast_wait_after_setup: turn.afterSetup, vast_wait_overrun: turn.overrun, vast_wait_at: new Date().toISOString() }, "waiting_for_turn");
      return;
    }
    metadata.vast_queue_turn_at ??= new Date().toISOString();
    metadata.vast_queue_position = turn.position;
    const queueStartedAt = new Date(Math.max(Date.parse(String(job.created_at)), Date.parse(String(metadata.vast_queue_turn_at)) || 0)).toISOString();
    // Confirm allocation at the queue deadline before calling this a capacity failure.
    // A running container can still be downloading its models without a heartbeat.
    const queueExpired = Date.now() - Date.parse(queueStartedAt) >= VAST_QUEUE_TIMEOUT_MS;
    const workers = queueExpired ? await vastStartupWorkers(renderProfile) : [];
    const quarantined = queueExpired ? await quarantinedVastWorkerIds(renderProfile) : new Set<number>();
    const startupByInstance = queueExpired ? await cachedVastStartupProgressByInstance(renderProfile) : {};
    const workerStarting = workers.some(worker => !quarantined.has(Number(worker.id)) && ["loading", "running"].includes(String(worker.actual_status))
      && hasRecentVastStartupProgress(startupByInstance[String(worker.id)]));
    const action = vastQueueAction(queueStartedAt, Boolean(metadata.vast_recovery_attempted_at), Date.now(), workerStarting);
    if (action === "timeout") {
      debugLog("render-dispatch", "queue_timeout", { jobId, workerStarting, queueStartedAt, profile: renderProfile }, "error");
      const { error } = await admin.rpc("comfyTR_fail_vast_render", { job_uuid: jobId,
        failure_message: workerStarting
          ? "A GPU was allocated, but worker startup did not finish within 90 minutes. Your reserved credit has been released."
          : `No GPU became available within ${VAST_QUEUE_TIMEOUT_MS / 60_000} minutes. Your reserved credit has been released. Please retry later.` });
      if (error) throw error;
      await deleteRenderPayload(jobId).catch(() => undefined);
      return;
    }
    if (!dedicated && !usesManagedVastVolumeWorkers()) await assertVastActivationFunding(renderProfile);
    const startup = dedicated ? "account_gpu" : await checkVastStartup(renderProfile).catch(error => {
        console.error("Vast startup check deferred", error instanceof Error ? error.message : error);
        return "check_failed";
    });
    const workerDemand = 1;
    // Submitted work wakes immediately. Retries live in the shared leased pool
    // state rather than a one-shot job flag that could strand a failed resume.
    const recovery = dedicated || usesManagedVastVolumeWorkers()
      ? { status: "managed_volume", recruitmentBlocked: false, resume: undefined }
      : await resumeVastForDemand(renderProfile, jobId);
    metadata.vast_recovery_status = recovery.status;
    if (recovery.resume) metadata.vast_demand_resume = recovery.resume;
    if (recovery.status === "maintenance" || recovery.status === "protected") { await requeue({}, `recovery_${recovery.status}`); return; }
    const fallbackReuse = Date.now() - Number(metadata.vast_fallback_request_at ?? 0) < VAST_REQUEST_REUSE_MS
      ? Number(metadata.vast_fallback_request_idx) || 0 : 0;
    const route = dedicated ? await routeDedicatedGpu(dedicated, metadata.job_mode === "fl2va" ? "fl2va" : "ref2va") : await routeVastJobWorker(renderProfile, reuse, fallbackReuse, workerDemand,
      recovery.recruitmentBlocked, metadata.job_mode === "fl2va" ? "fl2va" : "ref2va", metadata.generation_speed === "fast");
    if (dedicated && ["offer_unavailable","worker_launch_failed","worker_launch_retry_limit"].includes(route.diagnostic?.reason ?? "")) {
      const released=await admin.rpc("comfyTR_unavailable_rental",{rental_uuid:dedicated.id,job_uuid:jobId,provider_failure:true});
      if(released.error) throw released.error;
      await requeue({generation_speed:"slow"},"rental_unavailable_returned_to_queue");
      return;
    }
    if (route.diagnostic?.reason === "worker_launch_retry_limit") {
      debugLog("render-dispatch", "launch_retry_limit", { jobId, profile: renderProfile }, "error");
      const { error } = await admin.rpc("comfyTR_fail_vast_render", { job_uuid: jobId,
        failure_message: "GPU launch failed on three recovery attempts within one hour. Automatic retries stopped and your reserved credit was released. Please retry later." });
      if (error) throw error;
      await deleteRenderPayload(jobId).catch(() => undefined);
      return;
    }
    if (!route.grant) {
      const accountProgress = dedicated ? await accountGpuStartupProgress(dedicated.id,
        metadata.startup_progress as RenderProgress | null, metadata.account_gpu_instance_id).catch(()=>null) : null;
      if (dedicated) metadata.account_gpu_instance_id = accountProgress?.instanceId ?? null;
      let startupProgress = dedicated ? accountProgress?.progress ?? null : await cachedVastStartupProgress(renderProfile).catch(() => null);
      if (renderProfile === "standard" && route.fallbackRequestIndex && !startupProgress) {
        await checkVastStartup("enhanced").catch(() => undefined);
        startupProgress = await cachedVastStartupProgress("enhanced").catch(() => null);
      }
      await requeue({
        vast_startup_status: startup,
        vast_handoff_diagnostic: { ...route.diagnostic, checked_at: new Date().toISOString() },
        startup_progress: queuedHandoffProgress(startupProgress, route.diagnostic),
        vast_request_idx: route.requestIndex,
        vast_request_at: reuse && metadata.vast_request_at ? metadata.vast_request_at : Date.now(),
        vast_fallback_request_idx: route.fallbackRequestIndex,
        vast_fallback_request_at: fallbackReuse && metadata.vast_fallback_request_at ? metadata.vast_fallback_request_at : Date.now(),
      }, `no_worker:${route.diagnostic?.reason ?? "unknown"}`);
      return;
    }
    const payload = await getRenderPayload(jobId);
    // AI Edit sources are private; the worker gets a one-hour read link at handoff.
    const aiEdit = payload.ai_edit as Record<string, unknown> | undefined;
    if (aiEdit && typeof aiEdit.source_path === "string")
      payload.ai_edit = { ...aiEdit, source_url: await signedMediaUrl(aiEdit.source_path) };
    const worker = route.worker ?? await vastWorkerFor(route.workerProfile, String(route.grant.url));
    const attemptId = route.grant.supportsAttemptFencing === true ? crypto.randomUUID() : undefined;
    const delivery = await prepareRenderDelivery(admin, job as RenderJobRow, attemptId);
    if (!delivery) throw new Error("Vast requires private R2 video delivery.");
    // A maintenance lease may have begun while routing/preparing delivery.
    // Recheck admission immediately before handing the worker a signed job.
    const admission = await admin.from("comfyTR_vast_startup_watchdog").select("lease_until")
      .eq("profile", route.workerProfile).maybeSingle();
    if (admission.error) throw admission.error;
    if (admission.data && Date.parse(admission.data.lease_until) > Date.now()) { await requeue({}, "maintenance_lease"); return; }
    if (worker && (await quarantinedVastWorkerIds(route.workerProfile)).has(worker.instance_id)) { await requeue({}, "worker_quarantined"); return; }
    // Record identity before sending: a worker may callback immediately, and a
    // lost HTTP acknowledgement must not launch a second copy of the render.
    const assignedAt = new Date().toISOString();
    const rateCents = worker?.dollars_per_hour ? worker.dollars_per_hour * 100 : null;
    const waitingMs = Math.max(0, Date.now() - Date.parse(String(job.created_at)));
    const market = metadata.vast_market as { workers_running?: number } | undefined;
    const coldBootMs = market ? (market.workers_running ? 0 : waitingMs) : null;
    const assignedMetadata = { ...metadata, vast_worker: worker, vast_assigned_at: assignedAt,
      vast_attempt_id: attemptId ?? null, vast_delivery_path: delivery.storage_path,
      vast_rate_cents_per_hour: rateCents, waiting_ms: waitingMs, cold_boot_ms: coldBootMs,
      render_profile: renderProfile, worker_profile: route.workerProfile };
    const tracked = await admin.from(JOBS).update({
      runpod_job_id: `vast:assigned:${jobId}`, attempt_id: attemptId ?? null,
      worker_metadata: assignedMetadata, updated_at: assignedAt,
      progress: { stage: "starting", started_at: assignedAt, updated_at: assignedAt },
    }).eq("id", jobId).eq("status", "queued").eq("runpod_job_id", `vast:dispatching:${jobId}`).select("id");
    if (tracked.error) throw tracked.error;
    if (!tracked.data?.length) return;
    // Treat an ambiguous submit as potentially accepted. The bounded watchdog
    // reconciles it; no blind requeue or second submission is safe here.
    started = true;
    debugLog("render-dispatch", "assigned", {
      jobId, workerProfile: route.workerProfile, waitingMs, coldBootMs,
      worker: worker ? { instance_id: worker.instance_id, machine_id: worker.machine_id, gpu: worker.gpu_name, dph: worker.dollars_per_hour } : null,
      direct: Boolean(route.grant.direct_url), attemptId: attemptId ?? null,
    });
    let providerJobId: string;
    try {
      providerJobId = await startVastRender(route.key, route.grant, { ...payload, delivery });
    } catch (error) {
      if (error instanceof Error && "workerRejectedSubmission" in error && error.workerRejectedSubmission === true) {
        debugLog("render-dispatch", "worker_rejected_busy", { jobId, instance: worker?.instance_id ?? null }, "warn");
        // Two users may observe the same idle worker. A proven pre-admission
        // busy rejection is safe to requeue; a lost acknowledgement is not.
        const rejected = await admin.from(JOBS).update({ runpod_job_id: `vast:waiting:${jobId}`,
          attempt_id: null, progress: null, heartbeat_at: null, updated_at: new Date().toISOString(),
          worker_metadata: { ...metadata, startup_progress: queuedHandoffProgress(null, { reason: "worker_busy" }) },
        }).eq("id", jobId).eq("status", "queued").eq("runpod_job_id", `vast:assigned:${jobId}`);
        if (rejected.error) throw rejected.error;
        return;
      }
      if (error instanceof Error && "requestUndelivered" in error && error.requestUndelivered === true) {
        // The request never fully reached the worker (e.g. a host with a
        // stalling network), so it cannot be rendering. Put the job back in the
        // queue at once, keep this worker out of admission and mark its machine.
        debugLog("render-dispatch", "handoff_undelivered", { jobId, instance: worker?.instance_id ?? null,
          machine: worker?.machine_id ?? null, error: error.message }, "error");
        const requeued = await admin.from(JOBS).update({ runpod_job_id: `vast:waiting:${jobId}`,
          attempt_id: null, progress: null, heartbeat_at: null, updated_at: new Date().toISOString(),
          worker_metadata: { ...metadata, startup_progress: queuedHandoffProgress(null, { reason: "worker_unreachable" }) },
        }).eq("id", jobId).eq("status", "queued").eq("runpod_job_id", `vast:assigned:${jobId}`);
        if (requeued.error) throw requeued.error;
        await quarantineVastWorker({ id: jobId, status: "queued", render_profile: renderProfile, worker_metadata: assignedMetadata },
          "handoff_undelivered").catch(() => console.warn("Unreachable worker quarantine deferred"));
        if (worker?.machine_id) await logVastWorkerEvent({ event_key: `handoff-undelivered:${worker.instance_id}`,
          event: "startup_failure_detected", profile: route.workerProfile, instance_id: worker.instance_id,
          details: { machine_id: worker.machine_id, reason: "handoff_undelivered", container_started: true } })
          .catch(() => console.warn("Unreachable worker history deferred"));
        return;
      }
      throw error;
    }
    // Authenticated routing already identified this exact worker. Keep that
    // proof even if a later optional provider telemetry lookup would fail.
    const resumed = metadata.vast_demand_resume as { instanceId?: number; startedAt?: number } | undefined;
    if (worker && route.grant.direct_url)
      await recordVastDemandReady(route.workerProfile, worker.instance_id,
        worker.instance_id === resumed?.instanceId ? resumed.startedAt : undefined)
        .catch(() => console.warn("Vast resume readiness logging deferred"));
    // Time from submission to a worker taking the job. When no worker was
    // running as the render queued, that time was spent booting or resuming one.
    const { error: acceptError } = await admin.from(JOBS).update({
      runpod_job_id: providerJobId, updated_at: new Date().toISOString(),
      worker_metadata: {
        ...assignedMetadata, vast_handoff_diagnostic: null, vast_request_idx: null, vast_request_at: null, vast_rate_cents_per_hour: rateCents,
        waiting_ms: waitingMs, cold_boot_ms: coldBootMs,
        vast_startup_timing: worker ? vastStartupTiming(worker, String(job.created_at), resumed, Date.now()) : null,
        render_profile: renderProfile, worker_profile: route.workerProfile, vast_worker: worker,
        vast_fallback_request_idx: null, vast_fallback_request_at: null,
      },
    }).eq("id", jobId).in("status", ["queued", "running"]).eq("runpod_job_id", `vast:assigned:${jobId}`);
    if (acceptError) throw acceptError;
    try {
      // A real signed session now protects the active render; return to normal idle sleep.
      const remainingQueue = await admin.from(JOBS).select("id", { count: "exact", head: true })
        .eq("status", "queued").neq("id", jobId).like("runpod_job_id", "vast:%")
        .or(`render_profile.eq.${route.workerProfile},worker_metadata->>worker_profile.eq.${route.workerProfile}`);
      if (!remainingQueue.error && remainingQueue.count === 0)
        await restoreVastIdleTimeout(route.workerProfile).catch(() => console.warn("Vast idle-timeout restoration deferred"));
    } catch { console.warn("Vast idle-timeout restoration deferred"); }
    await deleteRenderPayload(jobId).catch(() => undefined);
    debugLog("render-dispatch", "accepted", { jobId, providerJobId, rateCents, waitingMs, gpu: worker?.gpu_name ?? null });
  } catch (error) {
    // Once the worker has the job, retrying would render it twice; its
    // completion or failure callback settles the job either way.
    if (started) debugLog("render-dispatch", "started_but_tracking_failed", { jobId, error: error instanceof Error ? error.message : String(error) }, "error");
    else {
      const fundingMessage = vastFundingFailureMessage(error);
      if (fundingMessage) {
        debugLog("render-dispatch", "funding_failure", { jobId, message: fundingMessage }, "error");
        const { error: failError } = await admin.rpc("comfyTR_fail_vast_render", {
          job_uuid: jobId, failure_message: fundingMessage,
        });
        if (failError) throw failError;
        await deleteRenderPayload(jobId).catch(() => undefined);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      console.error("Vast dispatch deferred", jobId, message);
      const blocker = queuedAllocationFailureProgress(error, String(job.created_at));
      await requeue(blocker ? { startup_progress: blocker } : {}, `dispatch_error:${message.slice(0, 160)}`);
    }
  }
}

// Retries the hand-off every five seconds until the job leaves the queue or
// the deadline passes.
export async function keepDispatching(jobId: string, deadline: number) {
  const admin = adminClient();
  while (Date.now() < deadline) {
    const { data } = await admin.from(JOBS).select("status,runpod_job_id").eq("id", jobId).maybeSingle();
    if (!data || data.status !== "queued" || !/^vast:(waiting|dispatching):/.test(String(data.runpod_job_id))) return;
    await dispatchVastJob(jobId).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

// A queued job gets no worker until Vast has booted one, which can take 10-30
// minutes, and Vast only keeps booting while it sees fresh router requests.
// This keeps asking for three minutes, then hands the next window to a fresh
// server invocation, until assigned or its capacity/startup deadline is reached.
// It needs no open page.
export async function dispatchUntilAssigned(jobId: string, ownerId: string) {
  try {
    // Well inside the route's 300 s limit, so the renewal below always runs.
    await keepDispatching(jobId, Date.now() + 180_000);
  } finally {
    const { data } = await adminClient().from(JOBS).select("status,runpod_job_id,created_at,worker_metadata").eq("id", jobId).maybeSingle();
    const waiting = data?.status === "queued" && /^vast:(waiting|dispatching):/.test(String(data.runpod_job_id));
    if (waiting && (!data?.worker_metadata?.vast_queue_turn_at || Date.now() - Date.parse(data.worker_metadata.vast_queue_turn_at) <= VAST_STARTUP_TIMEOUT_MS)) {
      const origin = process.env.RENDER_CALLBACK_ORIGIN ?? "https://www.weavemotion.xyz";
      await fetch(new URL("/api/renders/dispatch", origin), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...internalRenderHeaders(ownerId) },
        body: JSON.stringify({ jobId }),
        signal: AbortSignal.timeout(10_000),
      }).catch((error) => console.error("Vast dispatch renewal failed", jobId, error));
    }
  }
}
