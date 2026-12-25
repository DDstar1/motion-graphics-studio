import { randomUUID } from "node:crypto";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { BACKGROUND_SOUNDS_TABLE, BACKGROUND_SOUND_CHUNK_SIZE, clearAbandonedSoundUploads, requireSoundOrigin, soundErrorResponse,
  soundForClient, SoundRequestError, type BackgroundSoundRow } from "@/lib/server/background-sounds";
import { generatedAudioDetails } from "@/lib/elevenlabs";
import { MAX_BACKGROUND_SOUND_BYTES } from "@/lib/background-sounds";

export const runtime = "nodejs";
const uploadSchema = z.object({ name: z.string().trim().min(1).max(100), filename: z.string().min(1).max(255),
  contentType: z.string().max(100).optional(), byteSize: z.number().int().min(1).max(MAX_BACKGROUND_SOUND_BYTES) }).strict();
const audioTypes: Record<string, string> = { mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", mp4: "audio/mp4",
  aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", flac: "audio/flac", webm: "audio/webm" };

export async function GET(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const { data, error } = await client.from(BACKGROUND_SOUNDS_TABLE).select("*").eq("owner_id", user.id)
      .eq("status", "ready").order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    const query = new URL(request.url).searchParams;
    const projectId = query.get("projectId");
    const clipId = query.get("clipId");
    if (projectId && !z.uuid().safeParse(projectId).success) throw new SoundRequestError("Invalid project.");
    if (clipId && !z.uuid().safeParse(clipId).success) throw new SoundRequestError("Invalid clip.");
    let clipAudio;
    let dialogueIds: string[] = [];
    if (clipId) {
      const { data: clip, error: clipError } = await client.from("comfyTR_clips").select("project_id,video_url")
        .eq("id", clipId).eq("owner_id", user.id).maybeSingle();
      if (clipError) throw clipError;
      if (!clip || (projectId && clip.project_id !== projectId)) throw new SoundRequestError("Clip not found.", 404);
      if (clip.video_url) {
        const { data: job, error: jobError } = await adminClient().from("comfyTR_dialogue_jobs").select("status,turns")
          .eq("clip_id", clipId).eq("source_path", clip.video_url)
          .order("updated_at", { ascending: false }).limit(1).maybeSingle();
        if (jobError) throw jobError;
        // Read the edit after the job, so a newly completed job's commit is visible.
        const { data: edit, error: editError } = await client.from("comfyTR_clip_video_edits")
          .select("revision,source_path,original_duration,duration,removed,subtitles,background_sounds,storage_path")
          .eq("clip_id", clipId).eq("owner_id", user.id).eq("source_path", clip.video_url).maybeSingle();
        if (editError) throw editError;
        clipAudio = { sourcePath: clip.video_url, status: job?.status ?? null, edit };
        dialogueIds = (job?.turns ?? []).flatMap((turn: { status: string; soundId?: string }) =>
          turn.status === "ready" && turn.soundId ? [turn.soundId] : []);
      }
    }
    const dialogue = dialogueIds.length ? await client.from(BACKGROUND_SOUNDS_TABLE).select("*").eq("owner_id", user.id)
      .eq("status", "ready").in("id", dialogueIds) : null;
    if (dialogue?.error) throw dialogue.error;
    const rows = (data ?? []).filter(row => {
      const scope = generatedAudioDetails(row.storage_path);
      // Narrations are always project-scoped: hide them from the global library
      // and only expose them when browsing a specific project.
      if (scope.kind === "dialogue") return false;
      if (scope.kind === "narration") return projectId != null && scope.projectId === projectId;
      return true;
    });
    const dialogueRows = (dialogue?.data ?? []).filter(row => generatedAudioDetails(row.storage_path).clipId === clipId);
    return Response.json({ sounds: await Promise.all([...rows, ...dialogueRows].map(row => soundForClient(row as BackgroundSoundRow))),
      ...(clipAudio ? { clipAudio } : {}) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return soundErrorResponse(error, "Your background sounds are temporarily unavailable."); }
}

export async function POST(request: Request) {
  try {
    requireSoundOrigin(request);
    const { user } = await authenticatedClient(request);
    const input = uploadSchema.parse(await request.json());
    const mime = audioTypes[input.filename.split(".").at(-1)?.toLowerCase() ?? ""];
    if (!mime) throw new SoundRequestError("Choose an MP3, WAV, M4A, AAC, OGG, FLAC or WebM audio file.");
    const db = adminClient();
    await clearAbandonedSoundUploads(db, user.id);
    const id = randomUUID();
    const { data, error } = await db.rpc("comfyTR_reserve_background_sound", {
      p_owner: user.id, p_id: id, p_name: input.name, p_byte_size: input.byteSize, p_content_type: mime,
    });
    if (error) throw error;
    if (!data) throw new SoundRequestError("Your sound library is full or too many uploads are waiting. Finish an upload or remove an unused sound.", 409);
    // Same-origin bounded chunks work with R2 buckets whose browser CORS is
    // disabled, and remain below the hosting platform's request body limit.
    return Response.json({ soundId: id, uploadMode: "chunks", chunkSize: BACKGROUND_SOUND_CHUNK_SIZE,
      uploadUrl: `/api/background-sounds/${id}/chunks`, headers: { "Content-Type": "application/octet-stream" } },
      { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return soundErrorResponse(error, "Your sound upload could not be started. Please try again."); }
}
