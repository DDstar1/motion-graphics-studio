import { maintainGpuRentals, resumeFundedStories } from "@/lib/server/gpu-rentals";
import { adminClient } from "@/lib/server/admin";
import { parkVastWorkers, isRenderProfileConfigured } from "@/lib/server/vast-render";
import { checkVastStartup } from "@/lib/server/vast-startup-watchdog";
import { parkVastVoiceWorkers } from "@/lib/server/vast-voice";
import { internalRenderHeaders } from "@/lib/server/internal-render";
import { failStalledVastJob, dispatchVastJob } from "@/lib/server/vast-dispatch";
import { VAST_RENDER_IDLE_MS } from "@/lib/vast-idle-policy";
import { recoverVastWorkers } from "@/lib/server/vast-worker-recovery";
import { destroyIdleMotionWorkers } from "@/lib/server/motion-graphics-worker";
import { processProviderCleanup } from "@/lib/server/eleven-cleanup";

export const runtime = "nodejs";
export const maxDuration = 300;

// A stopped Vast worker keeps its image and models on disk, so the next render
// can reuse downloaded files on the next render. After this idle period the GPU
// stops; useful disks remain within the shared retained-storage budget.
const DEFAULT_IDLE_MINUTES = VAST_RENDER_IDLE_MS / 60_000;
const IDLE_MINUTES = Math.max(DEFAULT_IDLE_MINUTES, Number(process.env.VAST_COLD_WORKER_IDLE_MINUTES) || DEFAULT_IDLE_MINUTES);
const ACTIVE_STATUSES = ["submitting", "queued", "running"];
const VOICE_ACTIVE_FOR_MS = 45 * 60 * 1000;

export async function GET() {
  try {
    const admin = adminClient();
    try {
      await maintainGpuRentals();
      await resumeFundedStories();
    } catch (error) { console.error("Rental maintenance deferred",error); }
    const dispatchDeadline = Date.now() + 250_000;
    // Also supervise startup when no browser/dispatcher is currently polling,
    // and restore expired temporary machine exclusions on idle pools.
    await Promise.all((["standard", "enhanced"] as const).filter(isRenderProfileConfigured)
      .map(profile => checkVastStartup(profile).catch(error => {
        console.error("Vast startup cleanup deferred", profile, error instanceof Error ? error.message : error);
      })));
    // Prioritize freeing poisoned capacity over dispatching the backlog that it
    // blocks. Keep each sweep bounded; remaining jobs are picked up next time.
    const staleQueue = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    // Started jobs whose worker went silent (crashed or stopped mid-render) are
    // failed and refunded here too, for pages that are no longer polling.
    const { data: started, error: startedError } = await admin.from("comfyTR_render_jobs")
      .select("id,status,runpod_job_id,updated_at,worker_metadata").in("status", ["queued", "running"]).like("runpod_job_id", "vast:%")
      .not("runpod_job_id", "like", "vast:waiting:%").not("runpod_job_id", "like", "vast:dispatching:%")
      .order("updated_at", { ascending: true }).limit(10);
    if (startedError) throw startedError;
    for (let index = 0; index < (started?.length ?? 0); index += 3) {
      await Promise.all(started!.slice(index, index + 3).map(job => failStalledVastJob(job).catch(error => {
        console.error("Vast render supervision deferred", job.id, error instanceof Error ? error.message : "Supervision unavailable");
      })));
    }
    // Recover terminal attempts that still occupy GPU capacity before any global
    // "busy" return. One worker's failed recovery must not block another pool.
    await Promise.all((["standard", "enhanced"] as const).filter(isRenderProfileConfigured)
      .filter(() => process.env.VAST_RUNTIME_RECOVERY_ENABLED !== "false")
      .map(profile => recoverVastWorkers(profile).catch(error => {
        console.error("Vast runtime recovery deferred", profile, error instanceof Error ? error.message : "Recovery unavailable");
      })));
    // Only after recovery, expire/reconcile a bounded batch of abandoned jobs.
    if (Date.now() < dispatchDeadline) {
      const { data: abandoned, error: abandonedError } = await admin.from("comfyTR_render_jobs")
        .select("id").eq("status", "queued").like("runpod_job_id", "vast:waiting:%").lt("created_at", staleQueue)
        .order("created_at", { ascending: true }).limit(3);
      if (abandonedError) throw abandonedError;
      await Promise.all((abandoned ?? []).map(job => dispatchVastJob(job.id).catch(error => {
        console.error("Vast abandoned dispatch deferred", job.id, error instanceof Error ? error.message : "Dispatch unavailable");
      })));
    }
    // Restart the self-renewing hand-off for any job still waiting, in case its
    // renewal chain was interrupted.
    const { data: waiting, error: waitingError } = await admin.from("comfyTR_render_jobs")
      .select("id,owner_id").eq("status", "queued").like("runpod_job_id", "vast:waiting:%").gte("created_at", staleQueue)
      .order("updated_at", { ascending: true }).limit(10);
    if (waitingError) throw waitingError;
    const origin = process.env.RENDER_CALLBACK_ORIGIN ?? "https://www.weavemotion.xyz";
    for (const job of waiting ?? []) {
      if (Date.now() >= dispatchDeadline) break;
      await fetch(new URL("/api/renders/dispatch", origin), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...internalRenderHeaders(String(job.owner_id)) },
        body: JSON.stringify({ jobId: job.id }),
        signal: AbortSignal.timeout(Math.max(1, Math.min(5000, dispatchDeadline - Date.now()))),
      }).catch(() => undefined);
    }
    // Any active render counts, whatever its provider: a job is inserted before
    // its Vast marker is written, and parking mid-submission would strand it.
    const voiceActiveSince = new Date(Date.now() - VOICE_ACTIVE_FOR_MS).toISOString();
    const [activeRenders, activePlatformVoices, activeUserVoices] = await Promise.all([
      admin.from("comfyTR_render_jobs").select("id").is("gpu_rental_id",null).in("status", ACTIVE_STATUSES).limit(1),
      admin.from("comfyTR_platform_voices").select("id").in("status", ["queued", "running"])
        .gte("created_at", voiceActiveSince).limit(1),
      admin.from("comfyTR_user_voices").select("id").in("status", ["queued", "running"])
        .gte("created_at", voiceActiveSince).limit(1),
    ]);
    for (const result of [activeRenders, activePlatformVoices, activeUserVoices])
      if (result.error) throw result.error;
    if (activeRenders.data?.length || activePlatformVoices.data?.length || activeUserVoices.data?.length)
      return Response.json({ status: "busy" });

    const { data: latest, error: latestError } = await admin.from("comfyTR_render_jobs")
      .select("created_at,updated_at,completed_at").is("gpu_rental_id",null).like("runpod_job_id", "vast:%")
      .order("updated_at", { ascending: false }).limit(1);
    if (latestError) throw latestError;
    const last = latest?.[0];
    const lastActivity = last ? Math.max(...[last.completed_at, last.updated_at, last.created_at]
      .map((value) => (value ? Date.parse(value) : 0))) : 0;
    const idleMinutes = Math.floor((Date.now() - lastActivity) / 60_000);
    if (idleMinutes < IDLE_MINUTES)
      return Response.json({ status: "recent", idleMinutes, parksAfterMinutes: IDLE_MINUTES });

    await destroyIdleMotionWorkers().catch(error => {
      console.error("Motion worker cleanup deferred", error instanceof Error ? error.message : error);
    });

    await processProviderCleanup().catch(error => {
      console.error("ElevenLabs provider cleanup deferred", error instanceof Error ? error.message : error);
    });

    const [videoWorkers, voiceWorkers] = await Promise.all([
      parkVastWorkers(),
      parkVastVoiceWorkers(),
    ]);
    const destroyed = [...videoWorkers.destroyed, ...voiceWorkers];
    const details = { idleMinutes, destroyed, retained: videoWorkers.retained,
      deferred: videoWorkers.deferred, storageBudgetUnavailable: videoWorkers.unavailable };
    console.info("Vast workers parked", JSON.stringify(details));
    return Response.json({ status: "parked", ...details });
  } catch (error) {
    const message = error instanceof Error ? error.message
      : error && typeof error === "object" && "message" in error ? String(error.message) : "Cleanup failed.";
    console.error("Vast cleanup failed", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
