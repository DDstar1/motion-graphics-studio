import { enqueueDialogue } from "@/lib/server/dialogue-jobs";
import { logRouteCall } from "@/lib/server/debug-log";
import { applyDefaultSubtitles } from "@/lib/server/subtitles";
import { z } from "zod";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { verifyRenderDeliveryToken, matchesRenderAttempt } from "@/lib/server/render-delivery";
import { downloadVideo, isR2Video, videoObjectKey, videoSize } from "@/lib/server/video-storage";
import { inspectMp4, renderVideoProblem } from "@/lib/mp4-inspect";
import { recordUsage } from "@/lib/server/generation-usage";
import { cleanupAfterVideoChange } from "@/lib/server/video-cleanup";
import { after } from "next/server";
import { driveStoryRun } from "@/lib/server/story-runner";
import { calculateVastCharge } from "@/lib/server/vast-pricing";
import { vastProfitCentsForOwner } from "@/lib/server/waitlist-pricing";
import { applyClipNarration } from "@/lib/server/apply-narration";
import { callbackErrorResponse } from "@/lib/server/callback-errors";

export const runtime = "nodejs";
export const maxDuration = 300;
// Renders are a few MB; skip content inspection only for implausibly large files.
const INSPECT_MAX_BYTES = 300 * 1024 * 1024;

/**
 * Why the delivered render is unusable, or null. Inspection failures (network,
 * storage) never block a render: only a file proven to lack video is rejected.
 */
async function deliveredVideoProblem(admin: SupabaseClient, clipId: string, path: string, bytes: number) {
  if (bytes > INSPECT_MAX_BYTES) return null;
  try {
    const { data: clip } = await admin.from("comfyTR_clips").select("duration").eq("id", clipId).maybeSingle();
    const planned = Number(clip?.duration) > 0 ? Number(clip!.duration) : 10;
    return renderVideoProblem(inspectMp4(await downloadVideo(admin, path)), planned);
  } catch (error) {
    console.warn("[ClipWeave] Render output inspection deferred", error instanceof Error ? error.message : error);
    return null;
  }
}
async function finishNarration(owner: string, project: string, clip: string) {
  try { await applyClipNarration(owner, project, clip); await applyDefaultSubtitles(owner, clip); }
  catch { throw new Error("NARRATION_DELIVERY_PENDING"); }
}
const inputSchema = z.object({
  subtitles: z.object({status:z.enum(["ready","failed","skipped"]), words:z.array(z.object({text:z.string().max(200),start:z.number().finite().nonnegative().max(600),end:z.number().finite().nonnegative().max(600)})).max(2000)}).optional(),
  jobId: z.uuid(), path: z.string().min(1).max(1024), filename: z.string().min(1).max(255),
  attempt_id: z.uuid().optional(),
  bytes: z.number().int().positive(), executionMs: z.number().int().nonnegative().optional(), queueAndColdBootMs: z.number().int().nonnegative().optional(), expiresAt: z.number().int(), token: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

async function handlePost(request: Request) {
  try {
    const input = inputSchema.parse(await request.json());
    if (!verifyRenderDeliveryToken(input.jobId, input.path, input.expiresAt, input.token, input.attempt_id))
      return Response.json({ error: "Invalid completion token." }, { status: 401 });
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_KEY;
    if (!url || !key) throw new Error("Supabase delivery is not configured.");
    const admin = createClient(url, key, { auth: { persistSession: false } });
    const { data: job, error: jobError } = await admin.from("comfyTR_render_jobs")
      .select("id,project_id,clip_id,owner_id,status,runpod_job_id,worker_metadata,created_at,attempt_id").eq("id", input.jobId).maybeSingle();
    if (jobError || !job) return Response.json({ error: "Render job not found." }, { status: 404 });
    if (!matchesRenderAttempt(job, input.attempt_id))
      return Response.json({ error: "Stale render attempt." }, { status: 409 });
    if (job.status === "completed") {
      await finishNarration(job.owner_id, job.project_id, job.clip_id);
      after(() => driveStoryRun(job.owner_id, job.project_id).catch((error) => console.error("Story advance failed", error)));
      return Response.json({ status: "completed" });
    }
    if (!['submitting', 'queued', 'running'].includes(job.status))
      return Response.json({ error: "Render job is no longer active." }, { status: 409 });
    let waitingMs: number | null = null;
    if (job.runpod_job_id && !job.runpod_job_id.startsWith("vast:") && process.env.RUNPOD_MINIMAX_ENDPOINT_ID && process.env.RUNPOD_MINIMAX_ENDPOINT_API_KEY) {
      try {
        const provider = await fetch(`https://api.runpod.ai/v2/${process.env.RUNPOD_MINIMAX_ENDPOINT_ID}/status/${encodeURIComponent(job.runpod_job_id)}`, {
          headers: { Authorization: `Bearer ${process.env.RUNPOD_MINIMAX_ENDPOINT_API_KEY}` }, cache: "no-store",
        });
        const providerResult = await provider.json().catch(() => ({}));
        const delay = Number(providerResult.delayTime);
        if (provider.ok && Number.isFinite(delay) && delay >= 0) waitingMs = delay;
      } catch { /* timing telemetry must not block video delivery */ }
    }
    const queueAndColdBootMs = input.queueAndColdBootMs ?? null;
    const coldBootMs = queueAndColdBootMs !== null && waitingMs !== null
      ? Math.max(0, queueAndColdBootMs - waitingMs) : null;
    const requiredPrefix = `${job.owner_id}/${job.project_id}/${job.clip_id}/`;
    if (!videoObjectKey(input.path).startsWith(requiredPrefix)) return Response.json({ error: "Invalid video path." }, { status: 403 });
    if (isR2Video(input.path) && await videoSize(input.path) !== input.bytes)
      return Response.json({ error: "The uploaded video is missing or incomplete." }, { status: 409 });
    if (String(job.runpod_job_id ?? "").startsWith("vast:")) {
      if (!isR2Video(input.path)) return Response.json({ error: "Vast videos must use private R2." }, { status: 409 });
      // A worker can upload a file with no usable video (one render saved
      // 0.02 s of audio only). Never publish, validate or charge for that.
      const problem = await deliveredVideoProblem(admin, job.clip_id, input.path, input.bytes);
      if (problem) {
        const { error: failError } = await admin.rpc("comfyTR_fail_vast_attempt", {
          job_uuid: job.id, expected_attempt: input.attempt_id ?? null,
          failure_message: `${problem} Your reserved credit has been released. Please generate this clip again.`,
        });
        if (failError) throw failError;
        await recordUsage({ id: job.id, external_id: job.id, owner_id: job.owner_id,
          project_id: job.project_id, provider: "vast", action: "render", status: "failed",
          created_at: job.created_at, completed_at: new Date().toISOString(),
          estimated_cost_cents: null, rate_snapshot: { rejected_output: problem },
        });
        console.error("[ClipWeave] Rejected render output", JSON.stringify({ jobId: job.id, bytes: input.bytes, problem }));
        after(() => driveStoryRun(job.owner_id, job.project_id).catch((error) => console.error("Story advance failed", error)));
        return Response.json({ error: problem, status: "failed" }, { status: 422 });
      }
      const runtimeMs = input.executionMs ?? 0;
      // Charge the rendering host's real hourly price for its boot and render
      // time, plus the member's applicable margin. The RPC caps this at the
      // $0.50 hold and refunds the rest.
      const metadata = (job.worker_metadata && typeof job.worker_metadata === "object" ? job.worker_metadata : {}) as Record<string, unknown>;
      const hostRate = Number(metadata.vast_rate_cents_per_hour);
      const fallbackRate = Number(process.env.VAST_GPU_COST_CENTS_PER_HOUR ?? 30);
      const hourlyCents = Number.isFinite(hostRate) && hostRate > 0 ? hostRate : fallbackRate;
      const coldBootMs = Number(metadata.cold_boot_ms);
      const profitCents = await vastProfitCentsForOwner(admin, job.owner_id);
      const pricing = calculateVastCharge({ runtimeMs, coldBootMs, hourlyCents, profitCents });
      const { error: publishError } = await admin.rpc("comfyTR_complete_vast_attempt", {
        job_uuid: job.id, object_path: input.path, original_filename: input.filename,
        content_bytes: input.bytes, execution_ms: runtimeMs, charge_amount: pricing.chargeCents,
        expected_attempt: input.attempt_id ?? null, subtitle_data: input.subtitles ?? null,
      });
      if (publishError) throw publishError;
      await recordUsage({ id: job.id, external_id: job.id, owner_id: job.owner_id,
        project_id: job.project_id, provider: "vast", action: "render", status: "completed",
        created_at: job.created_at, completed_at: new Date().toISOString(), runtime_ms: runtimeMs,
        estimated_cost_cents: pricing.gpuCents,
        rate_snapshot: { cents_per_hour: hourlyCents, host_rate_known: hourlyCents === hostRate,
          cold_boot_ms: pricing.billableMs - runtimeMs, includes_cold_boot: true },
      });
      await cleanupAfterVideoChange(admin, job.owner_id, job.project_id, [job.clip_id]);
      await enqueueDialogue(job.id, job.clip_id, input.path).catch(() => console.warn("Dialogue enqueue failed", { jobId: job.id }));
      await finishNarration(job.owner_id, job.project_id, job.clip_id);
      after(() => driveStoryRun(job.owner_id, job.project_id).catch((error) => console.error("Story advance failed", error)));
      return Response.json({ status: "completed" });
    }
    const { error: assetError } = await admin.from("comfyTR_clip_video_assets")
      .insert({ project_id: job.project_id, clip_id: job.clip_id, render_job_id: job.id, owner_id: job.owner_id,
        storage_path: input.path, filename: input.filename, mime_type: "video/mp4", byte_size: input.bytes });
    if (assetError) throw assetError;
    const { error: clipError } = await admin.from("comfyTR_clips")
      .update({ video_url: input.path, status: "validated", updated_at: new Date().toISOString() }).eq("id", job.clip_id);
    if (clipError) throw clipError;
    const { error: updateError } = await admin.from("comfyTR_render_jobs")
      .update({ status: "completed", completed_at: new Date().toISOString(), updated_at: new Date().toISOString(), runtime_ms: input.executionMs ?? null,
        worker_metadata: { ...(job.worker_metadata && typeof job.worker_metadata === "object" ? job.worker_metadata : {}),
          waiting_ms: waitingMs, cold_boot_ms: coldBootMs, execution_ms: input.executionMs ?? null,
          ...(input.subtitles ? { subtitles: input.subtitles, subtitle_source: input.path } : {}) }, error_message: null }).eq("id", job.id);
    if (updateError) throw updateError;
    console.info("[ClipWeave] Render timing", JSON.stringify({
      jobId: job.id,
      waitingMs,
      coldBootMs,
      executionMs: input.executionMs ?? null,
      queueAndColdBootMs,
    }));
    await cleanupAfterVideoChange(admin, job.owner_id, job.project_id, [job.clip_id]);
    await enqueueDialogue(job.id, job.clip_id, input.path).catch(() => console.warn("Dialogue enqueue failed", { jobId: job.id }));
    await finishNarration(job.owner_id, job.project_id, job.clip_id);
    after(() => driveStoryRun(job.owner_id, job.project_id).catch((error) => console.error("Story advance failed", error)));
    return Response.json({ status: "completed" });
  } catch (error) {
    if (error instanceof Error && error.message === "NARRATION_DELIVERY_PENDING")
      return Response.json({ error: "The video is saved, but audio and subtitle delivery is still pending. Retrying delivery will reuse the saved video and audio." }, { status: 503 });
    return callbackErrorResponse("render complete", error, "Could not publish render.");
  }
}

export async function POST(request: Request) {
  return logRouteCall("render-callback", "complete", request, handlePost,
    (b) => ({ jobId: b.jobId, attemptId: b.attempt_id ?? null }));
}
