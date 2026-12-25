import { requestOrigin } from "@/lib/request-origin";
import { processorEnabled, queueClipEdit, PROCESSING_TABLE } from "@/lib/server/video-processor";
import { subtitlesSchema } from "@/lib/subtitles";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { editVideoFile } from "@/lib/server/edit-video";
import { generatedAudioDetails } from "@/lib/elevenlabs";
import { normalizeCuts } from "@/lib/video-edits";
import { dialogueMuteRanges, normalizeSoundPlacements } from "@/lib/background-sounds";
import { deleteVideos, downloadVideo, downloadMediaBounded, publicVideoUrl, r2VideoPath, uploadVideo } from "@/lib/server/video-storage";

export const runtime = "nodejs";
export const maxDuration = 300;
const placementSchema = z.object({ id: z.uuid(), soundId: z.uuid(),
  start: z.number().finite().min(0).max(600), sourceOffset: z.number().finite().min(0).max(600),
  duration: z.number().finite().min(0.01).max(600), volume: z.number().finite().min(0).max(1),
  fadeIn: z.number().finite().min(0).max(600), fadeOut: z.number().finite().min(0).max(600) });
const schema = z.object({ intentId:z.uuid().optional(), reset: z.boolean().optional(), clipId: z.uuid(), sourcePath: z.string().min(1).max(1024),
  expectedRevision: z.uuid().nullable(), removed: z.array(z.object({ start: z.number().finite().nonnegative(), end: z.number().finite().positive() })).max(50),
  subtitles: subtitlesSchema.optional(), backgroundSounds: z.array(placementSchema).max(20).optional() });
const publicEditErrors = /^(Keep subtitles inside|Invalid (video|background sound) timeline\.|Each cut must|Keep at least|Add up to|Each background sound placement|Choose valid timing|Background sounds must|The combined fade lengths|A background sound|This video exceeds|The selected background sounds exceed|Video editing is unavailable|The original video duration could not be read)/;

export async function POST(request: Request) {
  let uploaded: string | undefined;
  let committed = false;
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    const body = await request.text();
    if (body.length > 256000) return Response.json({ error: "This video edit is too large." }, { status: 413 });
    const parsed = schema.safeParse(JSON.parse(body));
    if (!parsed.success) return Response.json({ error: "Choose valid cuts, sound timing, volume and fades." }, { status: 400 });
    const input = parsed.data;
    const { data: clip, error } = await client.from("comfyTR_clips").select("id,project_id,video_url")
      .eq("id", input.clipId).eq("owner_id", user.id).single();
    if (error || !clip) return Response.json({ error: "Video not found." }, { status: 404 });
    if (!clip.video_url || clip.video_url !== input.sourcePath)
      return Response.json({ error: "The original video changed. Reopen the editor." }, { status: 409 });
    const { data: previous, error: previousError } = await client.from("comfyTR_clip_video_edits")
      .select("revision,storage_path,background_sounds,subtitles").eq("clip_id", clip.id).maybeSingle();
    if (previousError) throw previousError;
    if ((previous?.revision ?? null) !== input.expectedRevision)
      return Response.json({ error: "Another edit was saved. Reopen the editor." }, { status: 409 });
    const admin = adminClient();
    let edit: Record<string, unknown> | null = null;
    // Older clients can continue cutting without discarding an existing soundtrack.
    const backgroundSounds = input.backgroundSounds ?? previous?.background_sounds ?? [];
    const subtitles = input.reset ? undefined : input.subtitles ?? previous?.subtitles;
    if (input.removed.length || backgroundSounds.length || subtitles) {
      const { data: active, error: activeError } = await client.from("comfyTR_render_jobs").select("id")
        .eq("clip_id", clip.id).in("status", ["submitting", "queued", "running"]).limit(1);
      if (activeError) throw activeError;
      if (active?.length) return Response.json({ error: "Wait for this clip's render to finish before editing." }, { status: 409 });
      if (processorEnabled()) {
        const { data: pendingProc, error: pendingProcError } = await adminClient().from(PROCESSING_TABLE).select("id")
          .eq("clip_id", clip.id).eq("owner_id", user.id).in("status", ["submitting", "queued", "running"]).limit(1);
        if (pendingProcError) throw pendingProcError;
        if (pendingProc?.length) return Response.json({ error: "Wait for this clip's processing to finish before editing." }, { status: 409 });
      }
      const soundIds = [...new Set<string>(backgroundSounds.map((sound: z.infer<typeof placementSchema>) => sound.soundId))];
      const sounds = soundIds.length ? await client.from("comfyTR_background_sounds")
        .select("id,storage_path,duration,byte_size").eq("owner_id", user.id).eq("status", "ready").in("id", soundIds) : null;
      if (sounds?.error) throw sounds.error;
      if ((sounds?.data?.length ?? 0) !== soundIds.length)
        return Response.json({ error: "A background sound is unavailable. Choose it again from your library." }, { status: 409 });
      const soundRows = sounds?.data ?? [];
      if (soundRows.some(sound => { const scope = generatedAudioDetails(sound.storage_path); return scope.kind === "narration" && scope.projectId !== clip.project_id; }))
        return Response.json({ error: "This narration belongs to another story. Generate or select a narration for this project." }, { status: 409 });
      const muteRanges = dialogueMuteRanges(backgroundSounds, soundRows.map(sound => ({ id: sound.id, ...generatedAudioDetails(sound.storage_path) })), clip.id);
      const replaceNarration = soundRows.some(sound => generatedAudioDetails(sound.storage_path).kind === "narration");
      if (soundRows.reduce((sum, sound) => sum + Number(sound.byte_size), 0) > 64 * 1024 * 1024)
        return Response.json({ error: "Choose background sounds totaling no more than 64 MB per video." }, { status: 400 });
      if (processorEnabled()) {
        const job = await queueClipEdit({owner:user.id,project:clip.project_id,clip:clip.id,source:input.sourcePath,
          expected:input.expectedRevision,removed:input.removed,placements:backgroundSounds,sounds:soundRows,
          mute:replaceNarration,muteRanges,subtitles,intentId:input.intentId});
        return Response.json({processing:{id:job.id,status:job.status}}, {status:202,headers:{"Cache-Control":"private, no-store"}});
      }
      const soundBytes = new Map<string, Uint8Array>();
      const soundDurations = new Map<string, number>();
      for (const sound of soundRows) {
        soundBytes.set(sound.id, await downloadMediaBounded(sound.storage_path, 25 * 1024 * 1024));
        soundDurations.set(sound.id, Number(sound.duration));
      }
      const result = await editVideoFile(await downloadVideo(client, input.sourcePath), input.removed,
        backgroundSounds.map((placement: z.infer<typeof placementSchema>) => ({ placement,
          bytes: soundBytes.get(placement.soundId)!, duration: soundDurations.get(placement.soundId)! })), replaceNarration, { subtitles, muteRanges });
      const removed = normalizeCuts(input.removed, result.originalDuration);
      const normalizedSounds = normalizeSoundPlacements(backgroundSounds, result.duration, soundDurations);
      const revision = randomUUID();
      uploaded = r2VideoPath(`${user.id}/${clip.project_id}/edits/${clip.id}/${Date.now()}-${revision}.mp4`);
      await uploadVideo(uploaded, result.bytes);
      edit = { revision, source_path: input.sourcePath, original_duration: result.originalDuration,
        duration: result.duration, removed, background_sounds: normalizedSounds, subtitles: subtitles ?? null, storage_path: uploaded };
    }
    const { data: accepted, error: commitError } = await admin.rpc("comfyTR_commit_video_edit", {
      p_owner: user.id, p_clip: clip.id, p_source: input.sourcePath, p_expected: input.expectedRevision, p_edit: edit,
    });
    if (commitError) throw commitError;
    if (!accepted) return Response.json({ error: "The video changed while saving. Reopen the editor." }, { status: 409 });
    committed = true;
    // Old edited files are collected by the sweep, allowing in-flight playback to finish.
    return Response.json({ edit: edit ? { revision: edit.revision, sourcePath: input.sourcePath,
      originalDuration: edit.original_duration, duration: edit.duration, removed: edit.removed,
      backgroundSounds: edit.background_sounds, subtitles: edit.subtitles,
      storagePath: uploaded, videoUrl: await publicVideoUrl(client, uploaded!) } : null },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    const safeMessage = error instanceof Error && publicEditErrors.test(error.message) ? error.message : null;
    if (!auth && !safeMessage && !(error instanceof SyntaxError))
      console.error("Video edit failed", { code: typeof error === "object" && error && "code" in error ? error.code : "unknown" });
    return Response.json({ error: auth ? "Sign in to edit this video." : safeMessage ?? (error instanceof SyntaxError
      ? "Choose valid video edit settings." : "Video editing failed. Please try again.") }, { status: auth ? 401 : 400 });
  } finally {
    if (uploaded && !committed) await deleteVideos(adminClient(), [uploaded]).catch(() => {});
  }
}
