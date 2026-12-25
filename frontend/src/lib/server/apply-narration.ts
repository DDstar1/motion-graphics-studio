import "server-only";
import { processorEnabled, queueClipEdit } from "./video-processor.ts";
import { presetSubtitles, segmentSubtitleWords } from "../subtitles.ts";
import { randomUUID } from "node:crypto";
import { adminClient } from "./admin.ts";
import { validateNarrationAudio } from "./clip-narration.ts";
import { editVideoFile } from "./edit-video.ts";
import { downloadVideo, downloadMediaBounded, uploadVideo, r2VideoPath, deleteVideos, isR2Video, videoObjectKey } from "./video-storage.ts";
import type { NarratorVoice } from "../narration.ts";
import { clipNarration } from "../narration.ts";
import { elevenNarrationOverlay } from "../narration-workflow.ts";
import type { SoundPlacement } from "../background-sounds.ts";

/** Delivery-only mux/trim: never purchases speech, rents a GPU or changes the original. */
export async function applyClipNarration(owner: string, projectId: string, clipId: string) {
  const db = adminClient();
  const { data: project, error: projectError } = await db.from("comfyTR_projects").select("project_kind,default_narrator_voice,ratio")
    .eq("id", projectId).eq("owner_id", owner).maybeSingle();
  if (projectError) throw projectError;
  const voice = project?.default_narrator_voice as NarratorVoice | null;
  if (!project || voice?.engine !== "elevenlabs") return;
  const { data: clip, error } = await db.from("comfyTR_clips").select("video_url,narrator_voice,technical_prompt,duration,voice_mode")
    .eq("id", clipId).eq("project_id", projectId).eq("owner_id", owner).single();
  if (error) throw error;
  const overlay = elevenNarrationOverlay(project.project_kind, clip.voice_mode, voice.engine);
  if (!overlay) return;
  // Story prompts mark narrator words with <n>; legacy prompts used <d>.
  const narration = clipNarration({ technicalPrompt: clip.technical_prompt ?? "" });
  if (!clip.video_url) return;
  if (!isR2Video(clip.video_url) || !videoObjectKey(clip.video_url).startsWith(`${owner}/${projectId}/`))
    throw new Error("The saved video does not belong to this project.");
  const { data: existing, error: existingError } = await db.from("comfyTR_clip_video_edits").select("revision,source_path,background_sounds")
    .eq("clip_id", clipId).eq("owner_id", owner).maybeSingle();
  if (existingError) throw existingError;
  // Skip only when narration was already muxed in — background_sounds being non-empty proves the mix was committed.
  // A cuts-only edit has background_sounds: [] and must still receive narration.
  if (existing?.source_path === clip.video_url && existing?.background_sounds?.length) return;
  const checked = await validateNarrationAudio(owner, projectId, voice.elevenVoiceId, narration,
    (clip.narrator_voice as NarratorVoice | null)?.audio, Number(clip.duration));
  const audio = checked.audio;
  const placement: SoundPlacement = { id: randomUUID(), soundId: audio.soundId, start: 0,
    sourceOffset: audio.sourceOffset, duration: audio.duration, volume: .95, fadeIn: 0, fadeOut: 0 };
  if (processorEnabled()) {
    const captions = presetSubtitles(segmentSubtitleWords(checked.manifest.words,audio.sourceOffset,audio.duration),
      project.ratio!=="16:9",audio.duration,narration);
    await queueClipEdit({owner,project:projectId,clip:clipId,source:clip.video_url,expected:existing?.revision??null,
      removed:[],placements:[{...placement,id:audio.soundId}],sounds:[{id:checked.sound.id,storage_path:checked.sound.storage_path!,duration:Number(checked.sound.duration)}],mute:overlay.muteOriginal,
      ...(overlay.trimToNarration?{trimTo:audio.duration}:{}),subtitles:captions});
    return;
  }
  const result = await editVideoFile(await downloadVideo(db, clip.video_url), [], [{ placement,
    bytes: await downloadMediaBounded(checked.sound.storage_path!, 25 * 1024 * 1024), duration: Number(checked.sound.duration) }], overlay.muteOriginal,
    { ...(overlay.trimToNarration ? { trimTo: audio.duration } : {}), copyVideo: true });
  const revision = randomUUID(), path = r2VideoPath(`${owner}/${projectId}/edits/${clipId}/${Date.now()}-${revision}.mp4`);
  await uploadVideo(path, result.bytes);
  try {
    const { data: accepted, error: commitError } = await db.rpc("comfyTR_commit_video_edit", { p_owner: owner, p_clip: clipId,
      p_source: clip.video_url, p_expected: existing?.revision ?? null, p_edit: { revision, source_path: clip.video_url,
        original_duration: result.originalDuration, duration: result.duration, removed: result.removed,
        background_sounds: result.backgroundSounds, storage_path: path } });
    if (commitError) throw commitError;
    if (!accepted) {
      await deleteVideos(db, [path]);
      const { data: raced } = await db.from("comfyTR_clip_video_edits").select("source_path").eq("clip_id", clipId).maybeSingle();
      if (raced?.source_path !== clip.video_url) throw new Error("The clip changed while its narration was being applied.");
    }
  } catch (failure) { await deleteVideos(db, [path]).catch(() => undefined); throw failure; }
}
