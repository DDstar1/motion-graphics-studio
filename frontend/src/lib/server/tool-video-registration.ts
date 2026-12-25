import { describeSourceError } from "@/lib/server/describe-source";
import { MAX_VIDEO_BYTES, MAX_DESCRIPTION_SECONDS, MAX_ENHANCE_SECONDS } from "@/lib/describe-upload";
import { requestOrigin } from "@/lib/request-origin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { r2VideoPath, signedVideoUpload, deleteVideos } from "@/lib/server/video-storage";
import { adminClient } from "@/lib/server/admin";
import { publicVideoForClient } from "@/lib/video-links";
import { z } from "zod";

type Tool = "describe" | "video-enhance";
const tableFor = (kind: Tool) => kind === "describe" ? "comfyTR_describe_videos" : "comfyTR_video_enhance_videos";

const createSchema = (kind: Tool) => z.object({
  projectId: z.uuid(),
  bytes: z.number().int().positive().max(MAX_VIDEO_BYTES),
  name: z.string().min(1).max(512),
  duration: z.number().finite().positive().max(kind === "describe" ? MAX_DESCRIPTION_SECONDS : MAX_ENHANCE_SECONDS),
  startSeconds: z.number().finite().nonnegative().default(0),
  width: z.number().int().positive().max(7680),
  height: z.number().int().positive().max(4320),
  fps: z.number().finite().positive().max(240),
  totalFrames: z.number().int().positive(),
});

const deleteSchema = z.object({ videoId: z.uuid() });

export async function checkSource(request: Request, kind: Tool) {
  try {
    const { client, user } = await authenticatedClient(request);
    const videoId = new URL(request.url).searchParams.get("videoId");
    if (!z.uuid().safeParse(videoId).success) return Response.json({}, { status: 400 });
    const { data, error } = await client.from(tableFor(kind)).select("storage_path")
      .eq("id", videoId).eq("owner_id", user.id).maybeSingle();
    if (error) return Response.json({}, { status: 503 });
    if (!data) return Response.json({}, { status: 404 });
    return await describeSourceError(data.storage_path) ?? new Response(null, { status: 204 });
  } catch (error) {
    return Response.json({}, { status: error instanceof Error && error.message === "AUTH_REQUIRED" ? 401 : 503 });
  }
}

export async function register(request: Request, kind: Tool, finalize: boolean) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    const body = await request.json();
    const parsed = createSchema(kind).safeParse(body);
    const id = z.uuid().safeParse(finalize ? body?.videoId : crypto.randomUUID());
    if (!id.success) return Response.json({ error: "Invalid video ID." }, { status: 400 });
    if (!parsed.success) return Response.json({ error: "Invalid video metadata." }, { status: 400 });
    const input = parsed.data;

    const { data: project, error: projectError } = await client
      .from("comfyTR_projects").select("id").eq("id", input.projectId).eq("owner_id", user.id).single();
    if (projectError || !project)
      return Response.json({ error: "Project not found." }, { status: 404 });

    const videoId = id.data;
    const r2Key = `${user.id}/${input.projectId}/${kind}/${videoId}/source.mp4`;
    const storagePath = r2VideoPath(r2Key);

    // Keep unfinished uploads out of the list, including after reloads.
    if (!finalize) {
      const uploadUrl = await signedVideoUpload(`videos/${r2Key}`);
      return Response.json({ videoId, uploadUrl }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const failure = await describeSourceError(storagePath, input.bytes);
    if (failure) return failure;

    const { error: insertError } = await adminClient().from(tableFor(kind)).insert({
      id: videoId,
      project_id: input.projectId,
      owner_id: user.id,
      name: input.name,
      storage_path: storagePath,
      duration: input.duration,
      start_seconds: input.startSeconds,
      width: input.width,
      height: input.height,
      fps: input.fps,
      total_frames: input.totalFrames,
    });
    if (insertError) throw insertError;

    const playbackUrl = publicVideoForClient(client, storagePath);

    return Response.json({
      video: { id: videoId, storagePath, playbackUrl },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    if (!auth) console.error("Tool video registration failed", error);
    return Response.json(
      { error: auth ? "Sign in to upload a video." : "Video upload failed. Please try again." },
      { status: auth ? 401 : 500 },
    );
  }
}

export async function deleteToolVideo(request: Request, kind: Tool) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    const body = await request.json();
    const parsed = deleteSchema.safeParse(body);
    if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });

    const admin = adminClient();
    const query = client.from(tableFor(kind));
    const selection = kind === "describe" ? query.select("id,storage_path") : query.select("id,storage_path,result_storage_path");
    const { data: video, error: fetchError } = await selection.eq("id", parsed.data.videoId).eq("owner_id", user.id).single();
    if (fetchError || !video) return Response.json({ error: "Video not found." }, { status: 404 });

    await admin.from(tableFor(kind)).delete().eq("id", video.id);
    const paths = [video.storage_path];
    if ("result_storage_path" in video && video.result_storage_path) paths.push(video.result_storage_path);
    await deleteVideos(admin, paths).catch(() => {});

    return Response.json({ deleted: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    if (!auth) console.error("Tool video delete failed", error);
    return Response.json(
      { error: auth ? "Sign in to delete a video." : "Delete failed. Please try again." },
      { status: auth ? 401 : 500 },
    );
  }
}
