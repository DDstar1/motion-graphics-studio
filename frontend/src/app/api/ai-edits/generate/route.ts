import { after } from "next/server";
import { z } from "zod";
import { requestOrigin } from "@/lib/request-origin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { isPaidGenerationEnabled, isPlatformAdmin } from "@/lib/server/billing-access";
import { canStartVideoGeneration, VIDEO_GENERATION_LAUNCH_MESSAGE } from "@/lib/generation-launch";
import { putRenderPayload, deleteRenderPayload } from "@/lib/server/video-storage";
import { dispatchUntilAssigned, dispatchVastJob } from "@/lib/server/vast-dispatch";
import { vastMarketSnapshot } from "@/lib/server/vast-render";
import { AI_EDIT_LORAS, aiEditSections, aiEditWorkflow } from "@/lib/ai-edit-generation";

export const runtime = "nodejs";
export const maxDuration = 60;

const JOBS = "comfyTR_render_jobs";
const VAST_RESERVE_CENTS = 50;
const CLIPS = "comfyTR_clips";
const VIDEOS = "comfyTR_ai_edit_videos";
const SECTIONS = "comfyTR_ai_edit_sections";
// The same flat hold as a Vast render; the completion callback charges the real GPU time.

const schema = z.object({ projectId: z.uuid(), videoId: z.uuid() }).strict();

/** The hidden clip a video's finished edits land on, created on first use. */
async function editClip(video: { id: string; name: string; duration: number; clip_id: string | null },
  projectId: string, ownerId: string) {
  const admin = adminClient();
  if (video.clip_id) {
    const { data } = await admin.from(CLIPS).select("id").eq("id", video.clip_id).maybeSingle();
    if (data) return video.clip_id;
  }
  const { data: last } = await admin.from(CLIPS).select("position").eq("project_id", projectId)
    .order("position", { ascending: false }).limit(1).maybeSingle();
  const { data: clip, error } = await admin.from(CLIPS).insert({
    project_id: projectId, owner_id: ownerId, position: (last?.position ?? -1) + 1,
    title: `AI Edit: ${video.name}`.slice(0, 200), description: "AI Edit result",
    duration: Math.max(1, Math.min(30, Math.ceil(Number(video.duration) || 1))), status: "draft",
  }).select("id").single();
  if (error) throw error;
  const { error: linkError } = await admin.from(VIDEOS).update({ clip_id: clip.id }).eq("id", video.id);
  if (linkError) throw linkError;
  return clip.id as string;
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    if (!canStartVideoGeneration(isPlatformAdmin(user)))
      return Response.json({ error: VIDEO_GENERATION_LAUNCH_MESSAGE }, { status: 403 });
    if (process.env.CLIPWEAVE_RENDER_PROVIDER === "runpod")
      return Response.json({ error: "AI Edit needs the Vast GPU workers." }, { status: 409 });
    const input = schema.parse(await request.json());

    const { data: project } = await client.from("comfyTR_projects").select("id,project_kind")
      .eq("id", input.projectId).eq("owner_id", user.id).maybeSingle();
    if (!project || project.project_kind !== "ai_edit")
      return Response.json({ error: "AI Edit project not found." }, { status: 404 });
    const { data: video } = await client.from(VIDEOS)
      .select("id,name,storage_path,duration,width,height,fps,total_frames,clip_id")
      .eq("id", input.videoId).eq("project_id", input.projectId).eq("owner_id", user.id).maybeSingle();
    if (!video) return Response.json({ error: "Video not found." }, { status: 404 });
    const { data: rows, error: sectionError } = await client.from(SECTIONS)
      .select("id,start_frame,end_frame,text,expanded_prompt").eq("video_id", video.id).eq("owner_id", user.id);
    if (sectionError) throw sectionError;

    let sections;
    try {
      sections = aiEditSections((rows ?? []).map(row => ({
        id: String(row.id), startFrame: Number(row.start_frame), endFrame: Number(row.end_frame),
        text: String(row.text ?? ""), expandedPrompt: String(row.expanded_prompt ?? ""),
      })), { fps: Number(video.fps), totalFrames: Number(video.total_frames) });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Check the sections." }, { status: 409 });
    }

    const clipId = await editClip(video, input.projectId, user.id);
    const admin = adminClient();
    const { data: job, error: jobError } = await admin.from(JOBS).insert({
      project_id: input.projectId, clip_id: clipId, owner_id: user.id,
      cache_namespace: `aiedit:${user.id}:${video.id}:${crypto.randomUUID()}`, render_profile: "standard",
    }).select("id,cache_namespace").single();
    if (jobError)
      return Response.json({ error: jobError.code === "23505" ? "This project already has an edit in progress." : jobError.message }, { status: 409 });

    if (isPaidGenerationEnabled() && !isPlatformAdmin(user)) {
      const reservation = await admin.rpc("comfyTR_reserve_generation_for_owner", {
        owner_uuid: user.id, job_uuid: job.id, reserve_amount: VAST_RESERVE_CENTS, allow_free: true,
      });
      if (reservation.error) {
        await admin.from(JOBS).update({ status: "cancelled", error_message: reservation.error.message }).eq("id", job.id);
        const funds = reservation.error.message.includes("INSUFFICIENT_FUNDS");
        return Response.json({ error: funds ? `Add at least $${(VAST_RESERVE_CENTS / 100).toFixed(2)} of available credit to generate edits.` : reservation.error.message },
          { status: funds ? 402 : 409 });
      }
    }

    let market: Awaited<ReturnType<typeof vastMarketSnapshot>> = null;
    try {
      await putRenderPayload(job.id, {
        workflow: aiEditWorkflow(Number(video.width), Number(video.height)),
        ai_edit: { source_path: video.storage_path, sections, loras: AI_EDIT_LORAS },
        cache_namespace: job.cache_namespace, render_profile: "standard", submitted_at_ms: Date.now(),
      });
      market = await vastMarketSnapshot("standard");
      const { error: queueError } = await admin.from(JOBS).update({
        runpod_job_id: `vast:waiting:${job.id}`, status: "queued", updated_at: new Date().toISOString(),
        // A worker rented for this job boots with the FL2VA model instead of Ref2VA.
        worker_metadata: { job_mode: "fl2va", ai_edit_video_id: video.id, ...(market ? { vast_market: market } : {}) },
      }).eq("id", job.id);
      if (queueError) throw queueError;
    } catch (error) {
      await admin.from(JOBS).update({ status: "failed", error_message: error instanceof Error ? error.message : "The edit could not be queued." }).eq("id", job.id);
      await admin.rpc("comfyTR_release_render_for_owner", { owner_uuid: user.id, job_uuid: job.id });
      await deleteRenderPayload(job.id).catch(() => undefined);
      throw error;
    }
    await dispatchVastJob(job.id);
    after(() => dispatchUntilAssigned(job.id, user.id));
    return Response.json({ jobId: job.id, clipId, status: "queued",
      ...(market ? { coldStart: market.workers_running === 0 } : {}) }, { status: 202 });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    if (!auth) console.error("AI edit generate failed", error);
    return Response.json({ error: auth ? "Sign in to generate edits." : "The edit could not be started. Please try again." },
      { status: auth ? 401 : 500 });
  }
}
