import "server-only";
import { processorEnabled, queueClipEdit, PROCESSING_TABLE } from "./video-processor.ts";
import { randomUUID } from "node:crypto";
import { adminClient } from "./admin.ts";
import {
  presetSubtitles,
  subtitlesSchema,
  type Subtitles,
  segmentSubtitleWords,
} from "../subtitles.ts";
import { validateNarrationAudio } from "./clip-narration.ts";
import { spokenLines } from "../clip-dialogue.ts";
import type { NarratorVoice } from "../narration.ts";
import { dialogueMuteRanges, type SoundPlacement } from "../background-sounds.ts";
import type { CutRange } from "../video-edits.ts";
import { editVideoFile } from "./edit-video.ts";
import {
  downloadVideo,
  downloadMediaBounded,
  r2VideoPath,
  uploadVideo,
  deleteVideos,
} from "./video-storage.ts";
import { generatedAudioDetails } from "../elevenlabs.ts";
export async function clipSubtitles(owner: string, clipId: string, useSaved = true) {
  const db = adminClient();
  const { data: clip, error } = await db
    .from("comfyTR_clips")
    .select("id,project_id,video_url,technical_prompt,narrator_voice,duration")
    .eq("id", clipId)
    .eq("owner_id", owner)
    .single();
  if (error || !clip) throw new Error("Clip not found.");
  const { data: project, error: projectError } = await db
    .from("comfyTR_projects")
    .select("ratio,project_kind,default_narrator_voice")
    .eq("id", clip.project_id)
    .eq("owner_id", owner)
    .single();
  if (projectError) throw projectError;
  const { data: edit, error: editError } = await db
    .from("comfyTR_clip_video_edits")
    .select("*")
    .eq("clip_id", clipId)
    .eq("owner_id", owner)
    .eq("source_path", clip.video_url)
    .maybeSingle();
  if (editError) throw editError;
  if (useSaved && edit?.subtitles)
    return {
      clip,
      edit,
      state: "ready",
      settings: subtitlesSchema.parse(edit.subtitles),
    };
  const voice = project.default_narrator_voice as NarratorVoice | null;
  if (project.project_kind === "narration" && voice?.engine === "elevenlabs") {
    const checked = await validateNarrationAudio(
      owner,
      clip.project_id,
      voice.elevenVoiceId,
      spokenLines(clip.technical_prompt ?? "").join(" "),
      (clip.narrator_voice as NarratorVoice | null)?.audio,
      Number(clip.duration),
    );
    const { sourceOffset, duration } = checked.audio;
    const words = segmentSubtitleWords(
      checked.manifest.words,
      sourceOffset,
      duration,
    );
    return {
      clip,
      edit,
      state: "ready",
      settings: presetSubtitles(words, project.ratio !== "16:9", duration, spokenLines(clip.technical_prompt ?? "").join(" ")),
    };
  }
  const { data: job, error: jobError } = await db
    .from("comfyTR_render_jobs")
    .select("worker_metadata")
    .eq("clip_id", clipId)
    .eq("owner_id", owner)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (jobError) throw jobError;
  const meta = job?.worker_metadata;
  const transcript =
    meta?.subtitle_source === clip.video_url ? meta?.subtitles : null;
  return {
    clip,
    edit,
    state:
      transcript?.status === "ready"
        ? "ready"
        : transcript?.status === "failed"
          ? "failed"
          : "unavailable",
    settings: presetSubtitles(
      transcript?.words ?? [],
      project.ratio !== "16:9",
      Number(clip.duration),
      spokenLines(clip.technical_prompt ?? "").join(" "),
    ),
  };
}
/** Compare-and-swap prevents a delayed default caption job from replacing a creator's edit. */
export async function applyDefaultSubtitles(owner: string, clipId: string) {
  const { clip, edit, state, settings } = await clipSubtitles(owner, clipId);
  if (edit?.subtitles || state !== "ready" || !settings.cues.length) return;
  const db = adminClient();
  const placements = (edit?.background_sounds ?? []) as SoundPlacement[];
  const ids = [...new Set(placements.map((p) => p.soundId))];
  const { data: sounds, error } = ids.length
    ? await db
        .from("comfyTR_background_sounds")
        .select("id,storage_path,duration")
        .eq("owner_id", owner)
        .eq("status", "ready")
        .in("id", ids)
    : { data: [], error: null };
  if (error || sounds?.length !== ids.length)
    throw new Error("Saved sounds unavailable for subtitles.");
  const muteRanges = dialogueMuteRanges(placements,
    sounds!.map(sound => ({ id: sound.id, ...generatedAudioDetails(sound.storage_path) })), clip.id);
  if (processorEnabled()) {
    const {data:active,error:activeError} = await db.from(PROCESSING_TABLE).select("id").eq("owner_id",owner)
      .eq("clip_id",clipId).in("status",["submitting","queued","running"]).limit(1);
    if (activeError) throw activeError;
    if (active?.length) return;
    await queueClipEdit({owner,project:clip.project_id,clip:clipId,source:clip.video_url,
      expected:edit?.revision??null,removed:edit?.removed??[],placements,sounds:sounds!,
      mute:sounds!.some(s=>generatedAudioDetails(s.storage_path).kind==="narration"),muteRanges,subtitles:settings});
    return;
  }
  await saveClipSoundEdit(clip, owner, edit?.revision ?? null, edit?.removed ?? [], placements, sounds!, settings);
}

export async function saveClipSoundEdit(
  clip: { id: string; project_id: string; video_url: string },
  owner: string,
  expectedRevision: string | null,
  removed: CutRange[],
  placements: SoundPlacement[],
  sounds: { id: string; storage_path: string; duration: number }[],
  subtitles: Subtitles | null,
) {
  const db = adminClient();
  const soundDetails = sounds.map(sound => ({ id: sound.id, ...generatedAudioDetails(sound.storage_path) }));
  const audio = await Promise.all(sounds.map(async sound => ({
    id: sound.id,
    bytes: await downloadMediaBounded(sound.storage_path, 25 * 1024 * 1024),
    duration: Number(sound.duration),
  })));
  const result = await editVideoFile(
    await downloadVideo(db, clip.video_url), removed,
    placements.map(placement => ({ ...audio.find(sound => sound.id === placement.soundId)!, placement })),
    soundDetails.some(sound => sound.kind === "narration"),
    { subtitles: subtitles ?? undefined, muteRanges: dialogueMuteRanges(placements, soundDetails, clip.id),
      copyVideo: !removed.length },
  );
  const revision = randomUUID();
  const path = r2VideoPath(`${owner}/${clip.project_id}/edits/${clip.id}/${Date.now()}-${revision}.mp4`);
  await uploadVideo(path, result.bytes);
  const committed = await db.rpc("comfyTR_commit_video_edit", {
    p_owner: owner, p_clip: clip.id, p_source: clip.video_url, p_expected: expectedRevision,
    p_edit: { revision, source_path: clip.video_url, original_duration: result.originalDuration,
      duration: result.duration, removed: result.removed, background_sounds: result.backgroundSounds,
      ...(subtitles ? { subtitles } : {}), storage_path: path },
  });
  if (committed.error) throw committed.error;
  if (!committed.data) await deleteVideos(db, [path]);
  return committed.data === true;
}
