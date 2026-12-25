import { MAX_ENHANCE_SECONDS } from "@/lib/describe-upload";
import { describeSourceError } from "@/lib/server/describe-source";
import { isPaidGenerationEnabled, isPlatformAdmin } from "@/lib/server/billing-access";
import { requestOrigin } from "@/lib/request-origin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { signedMediaUrl, r2VideoPath, signedVideoUpload } from "@/lib/server/video-storage";
import { dispatchToolJob, isToolProfileConfigured, toolLog } from "@/lib/server/tool-job-dispatch";
import { clearStaleToolJobs } from "@/lib/server/tool-job-cleanup";
import { toolCallbackUrl } from "@/lib/server/tool-job-updates";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 60;

const VIDEO_TABLE = "comfyTR_video_enhance_videos";
const JOB_TABLE = "comfyTR_tool_jobs";
const RESERVE_CENTS = 25;

const submitSchema = z.object({
  videoId: z.uuid(),
  projectId: z.uuid(),
});

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    const body = await request.json();
    const parsed = submitSchema.safeParse(body);
    if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });
    const { videoId, projectId } = parsed.data;
    toolLog("enhance_submit_received", { userId: user.id, videoId, projectId });

    if (!isToolProfileConfigured("video_enhance")) {
      toolLog("enhance_submit_not_configured", { videoId });
      return Response.json({ error: "Video enhance is not available yet." }, { status: 503 });
    }

    const { data: video, error: vErr } = await client
      .from(VIDEO_TABLE).select("id,storage_path,project_id,start_seconds,duration").eq("id", videoId).eq("owner_id", user.id).single();
    if (vErr || !video || video.project_id !== projectId) {
      toolLog("enhance_submit_video_lookup_failed", { videoId, projectId, error: vErr?.message ?? null, foundProject: video?.project_id ?? null });
      return Response.json({ error: "Video not found." }, { status: 404 });
    }

    if (!(video.duration > 0 && video.duration <= MAX_ENHANCE_SECONDS)) {
      return Response.json({ error: "Choose up to five minutes to enhance." }, { status: 400 });
    }
    const failure = await describeSourceError(video.storage_path);
    if (failure) return failure;

    const admin = adminClient();
    // Free the project's active-job slot from jobs that can no longer progress.
    await clearStaleToolJobs({ projectId });
    const jobId = crypto.randomUUID();

    const { error: jobErr } = await admin.from(JOB_TABLE).insert({
      id: jobId,
      project_id: projectId,
      owner_id: user.id,
      kind: "video_enhance",
      status: "submitting",
    });
    if (jobErr) {
      toolLog("enhance_submit_job_insert_failed", { jobId, code: jobErr.code, error: jobErr.message });
      if (jobErr.code === "23505") return Response.json({ error: "An enhance job is already running." }, { status: 409 });
      throw jobErr;
    }

    if (isPaidGenerationEnabled() && !isPlatformAdmin(user)) {
      const { error: reserveErr } = await admin.rpc("comfyTR_reserve_tool_job", {
        owner_uuid: user.id, job_uuid: jobId, reserve_amount: RESERVE_CENTS,
      });
      if (reserveErr) {
        toolLog("enhance_submit_reserve_failed", { jobId, error: reserveErr.message });
        await admin.from(JOB_TABLE).update({ status: "failed", error_message: reserveErr.message }).eq("id", jobId);
        const insufficient = reserveErr.message?.includes("INSUFFICIENT_FUNDS");
        return Response.json(
          { error: insufficient ? "Insufficient wallet balance." : "Reservation failed." },
          { status: insufficient ? 402 : 500 },
        );
      }
    }

    await admin.from(VIDEO_TABLE).update({ tool_job_id: jobId }).eq("id", videoId);

    const sourceUrl = await signedMediaUrl(video.storage_path, "GET");
    const resultKey = `${user.id}/${projectId}/video-enhance/${videoId}/result_${Date.now()}.mp4`;
    const resultPath = r2VideoPath(resultKey);
    const uploadUrl = await signedVideoUpload(`videos/${resultKey}`);
    const callbackUrl = toolCallbackUrl(jobId);

    const payload = {
      job_id: jobId,
      source_url: sourceUrl,
      callback_url: callbackUrl,
      upload_url: uploadUrl,
      start_seconds: video.start_seconds,
      duration_seconds: video.duration,
    };
    const result = await dispatchToolJob("video_enhance", payload);

    toolLog("enhance_submit_dispatch_result", { jobId, result });
    if (!result.success) {
      await admin.from(JOB_TABLE).update({ status: "failed", error_message: result.error ?? "Dispatch failed.", updated_at: new Date().toISOString() }).eq("id", jobId);
      await admin.rpc("comfyTR_release_tool_job", { owner_uuid: user.id, job_uuid: jobId });
      return Response.json({ error: result.error ?? "Dispatch failed." }, { status: 502 });
    }

    const { error: queueErr } = await admin.from(JOB_TABLE).update({
      status: "queued",
      vast_request_id: result.request_id,
      updated_at: new Date().toISOString(),
      ...(result.request_id === "vast:booting" ? {
        worker_metadata: { route_request_idx: result.route_request_idx ?? 0, dispatch_payload: payload },
      } : {}),
    }).eq("id", jobId);
    if (queueErr) {
      // A booting job without its stored payload can never be resubmitted;
      // fail it now rather than leave it 'submitting' and blocking the project.
      toolLog("enhance_submit_queue_update_failed", { jobId, code: queueErr.code, error: queueErr.message }, "error");
      if (result.request_id === "vast:booting") {
        await admin.from(JOB_TABLE).update({ status: "failed", error_message: "Job could not be queued.", updated_at: new Date().toISOString() }).eq("id", jobId);
        await admin.rpc("comfyTR_release_tool_job", { owner_uuid: user.id, job_uuid: jobId });
        return Response.json({ error: "Job could not be queued. Please retry." }, { status: 500 });
      }
    }

    await admin.from(VIDEO_TABLE).update({ result_storage_path: resultPath }).eq("id", videoId);

    toolLog("enhance_submit_queued", { jobId, request_id: result.request_id });
    return Response.json({ jobId, status: "queued", resultPath }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    if (!auth) console.error("Video enhance job submit failed", error);
    return Response.json(
      { error: auth ? "Sign in to enhance a video." : "Job submission failed." },
      { status: auth ? 401 : 500 },
    );
  }
}
