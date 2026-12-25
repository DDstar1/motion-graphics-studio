import { requestOrigin } from "@/lib/request-origin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { r2VideoPath, signedVideoUpload, deleteVideos } from "@/lib/server/video-storage";
import { adminClient } from "@/lib/server/admin";
import { purgeReplacedVideos } from "@/lib/server/video-cleanup";
import { publicVideoForClient } from "@/lib/video-links";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 60;

const AI_EDIT_VIDEO_TABLE = "comfyTR_ai_edit_videos";
const AI_EDIT_SECTION_TABLE = "comfyTR_ai_edit_sections";

const createSchema = z.object({
  projectId: z.uuid(),
  name: z.string().min(1).max(512),
  duration: z.number().finite().positive().max(3600),
  width: z.number().int().positive().max(7680),
  height: z.number().int().positive().max(4320),
  fps: z.number().finite().positive().max(240),
  totalFrames: z.number().int().positive(),
});

const deleteSchema = z.object({
  videoId: z.uuid(),
});

const reviewSchema = z.object({
  videoId: z.uuid(),
  action: z.enum(["accept", "discard"]),
}).strict();

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    const body = await request.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return Response.json({ error: "Invalid video metadata." }, { status: 400 });
    const input = parsed.data;

    const { data: project, error: projectError } = await client
      .from("comfyTR_projects").select("id").eq("id", input.projectId).eq("owner_id", user.id).single();
    if (projectError || !project)
      return Response.json({ error: "Project not found." }, { status: 404 });

    const videoId = crypto.randomUUID();
    const r2Key = `${user.id}/${input.projectId}/ai-edits/${videoId}/${Date.now()}.mp4`;
    const storagePath = r2VideoPath(r2Key);

    const { error: insertError } = await adminClient().from(AI_EDIT_VIDEO_TABLE).insert({
      id: videoId,
      project_id: input.projectId,
      owner_id: user.id,
      name: input.name,
      storage_path: storagePath,
      duration: input.duration,
      width: input.width,
      height: input.height,
      fps: input.fps,
      total_frames: input.totalFrames,
    });
    if (insertError) throw insertError;

    const uploadUrl = await signedVideoUpload(`videos/${r2Key}`);
    const playbackUrl = publicVideoForClient(client, storagePath);

    return Response.json({
      video: { id: videoId, storagePath, playbackUrl },
      uploadUrl,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    if (!auth) console.error("AI edit video create failed", error);
    return Response.json(
      { error: auth ? "Sign in to upload a video." : "Video upload failed. Please try again." },
      { status: auth ? 401 : 500 },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    const body = await request.json();
    const parsed = deleteSchema.safeParse(body);
    if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });

    const admin = adminClient();
    const { data: video, error: fetchError } = await client
      .from(AI_EDIT_VIDEO_TABLE).select("id,storage_path,previous_storage_path,clip_id").eq("id", parsed.data.videoId).eq("owner_id", user.id).single();
    if (fetchError || !video) return Response.json({ error: "Video not found." }, { status: 404 });

    await admin.from(AI_EDIT_SECTION_TABLE).delete().eq("video_id", video.id);
    await admin.from(AI_EDIT_VIDEO_TABLE).delete().eq("id", video.id);
    await deleteVideos(admin, [video.storage_path, video.previous_storage_path].filter(Boolean)).catch(() => {});
    // The hidden clip that held this video's edits, and any unreviewed edit on it.
    if (video.clip_id) {
      await admin.from("comfyTR_clip_video_assets").update({ state: "archived", archived_at: new Date().toISOString() })
        .eq("clip_id", video.clip_id).eq("state", "active");
      await purgeReplacedVideos(admin, { clipIds: [video.clip_id] }).catch(() => 0);
      await admin.from("comfyTR_clips").delete().eq("id", video.clip_id).eq("owner_id", user.id);
    }

    return Response.json({ deleted: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    if (!auth) console.error("AI edit video delete failed", error);
    return Response.json(
      { error: auth ? "Sign in to delete a video." : "Delete failed. Please try again." },
      { status: auth ? 401 : 500 },
    );
  }
}

/**
 * Accept makes the finished edit the video's new source (keeping the one
 * before it); discard deletes the edit. Either way the hidden edit clip is
 * emptied so the next generation starts clean.
 */
export async function PATCH(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    const parsed = reviewSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });

    const admin = adminClient();
    const { data: video } = await client.from(AI_EDIT_VIDEO_TABLE)
      .select("id,storage_path,previous_storage_path,clip_id").eq("id", parsed.data.videoId).eq("owner_id", user.id).maybeSingle();
    if (!video?.clip_id) return Response.json({ error: "This video has no finished edit." }, { status: 404 });
    const { data: clip } = await admin.from("comfyTR_clips").select("id,video_url")
      .eq("id", video.clip_id).eq("owner_id", user.id).maybeSingle();
    if (!clip?.video_url) return Response.json({ error: "This video has no finished edit." }, { status: 404 });
    const { count: active } = await admin.from("comfyTR_render_jobs").select("id", { count: "exact", head: true })
      .eq("clip_id", clip.id).in("status", ["submitting", "queued", "running"]);
    if (active) return Response.json({ error: "Wait for the current edit to finish." }, { status: 409 });

    const edited = String(clip.video_url);
    if (parsed.data.action === "accept") {
      // The asset row would let the replaced-video cleanup delete the new source.
      const { error: assetError } = await admin.from("comfyTR_clip_video_assets").delete()
        .eq("clip_id", clip.id).eq("storage_path", edited);
      if (assetError) throw assetError;
      const { error: videoError } = await admin.from(AI_EDIT_VIDEO_TABLE)
        .update({ storage_path: edited, previous_storage_path: video.storage_path }).eq("id", video.id);
      if (videoError) throw videoError;
      // The applied sections describe changes the new source already has.
      await admin.from(AI_EDIT_SECTION_TABLE).delete().eq("video_id", video.id);
      if (video.previous_storage_path && video.previous_storage_path !== edited)
        await deleteVideos(admin, [video.previous_storage_path]).catch(() => {});
    } else {
      const { error: archiveError } = await admin.from("comfyTR_clip_video_assets")
        .update({ state: "archived", archived_at: new Date().toISOString() }).eq("clip_id", clip.id).eq("state", "active");
      if (archiveError) throw archiveError;
    }
    const { error: clipError } = await admin.from("comfyTR_clips")
      .update({ video_url: null, status: "draft", updated_at: new Date().toISOString() }).eq("id", clip.id);
    if (clipError) throw clipError;
    if (parsed.data.action === "discard") await purgeReplacedVideos(admin, { clipIds: [clip.id] }).catch(() => 0);

    const storagePath = parsed.data.action === "accept" ? edited : String(video.storage_path);
    return Response.json({ video: { id: video.id, storagePath, playbackUrl: publicVideoForClient(client, storagePath) } },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    if (!auth) console.error("AI edit review failed", error);
    return Response.json(
      { error: auth ? "Sign in to review edits." : "That did not save. Please try again." },
      { status: auth ? 401 : 500 },
    );
  }
}
