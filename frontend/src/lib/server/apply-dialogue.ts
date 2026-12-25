import "server-only";
import { adminClient } from "./admin.ts";
import { clipSubtitles, saveClipSoundEdit } from "./subtitles.ts";
import { generatedAudioDetails } from "../elevenlabs.ts";
import { MAX_BACKGROUND_SOUND_PLACEMENTS, originalToEditedTime, type SoundPlacement } from "../background-sounds.ts";
import { keptRanges } from "../video-edits.ts";
import { elevenAssetId } from "./elevenlabs-id.ts";
import { processorEnabled, PROCESSING_TABLE } from "./video-processor.ts";

export async function applyClipDialogue(owner: string, clipId: string, source: string, soundIds: string[]) {
  const { clip, edit, state, settings } = await clipSubtitles(owner, clipId);
  if (clip.video_url !== source) return "superseded";
  const db = adminClient();
  if (processorEnabled()) {
    const active = await db.from(PROCESSING_TABLE).select("id").eq("owner_id", owner).eq("clip_id", clipId)
      .in("status", ["submitting", "queued", "running"]).limit(1);
    if (active.error) throw active.error;
    if (active.data.length) return "retry";
  }
  const existing: SoundPlacement[] = edit?.background_sounds ?? [];
  const ids = [...new Set([...soundIds, ...existing.map(placement => placement.soundId)])];
  const { data: rows, error } = await db.from("comfyTR_background_sounds").select("id,storage_path,duration")
    .eq("owner_id", owner).eq("status", "ready").in("id", ids);
  if (error || rows.length !== ids.length) throw new Error("Saved dialogue or background sounds are unavailable.");

  if (rows.some(sound => generatedAudioDetails(sound.storage_path).kind === "narration")) return "unchanged";

  const removed = edit?.removed ?? [];
  const kept = removed.length ? keptRanges(removed, edit.original_duration) : null;
  const additions = rows.filter(sound => soundIds.includes(sound.id) && !existing.some(p => p.soundId === sound.id))
    .flatMap(sound => {
      const detail = generatedAudioDetails(sound.storage_path);
      if (detail.kind !== "dialogue" || detail.clipId !== clipId) throw new Error("Converted dialogue does not belong to this clip.");
      return (kept ?? [{ start: detail.start, end: detail.end }]).flatMap((range, index) => {
        const start = Math.max(range.start, detail.start);
        const end = Math.min(range.end, detail.end);
        const length = Math.round((end - start) * 1000) / 1000;
        if (length < .01) return [];
        return [{
          id: kept ? elevenAssetId(owner, [sound.id, "kept", index]) : sound.id,
          soundId: sound.id, start: kept ? originalToEditedTime(start, removed, edit.original_duration) : start,
          sourceOffset: Math.round((start - detail.start) * 1000) / 1000,
          duration: length, volume: 1, fadeIn: 0, fadeOut: 0,
        }];
      });
    }).sort((a, b) => a.start - b.start);
  if (!additions.length) return "unchanged";
  const placements = [...existing, ...additions];
  if (placements.length > MAX_BACKGROUND_SOUND_PLACEMENTS) throw new Error("Dialogue would exceed the sound placement limit.");
  const sounds = rows.filter(row => placements.some(placement => placement.soundId === row.id));
  const subtitles = edit?.subtitles || (state === "ready" && settings.cues.length) ? settings : null;
  return await saveClipSoundEdit(clip, owner, edit?.revision ?? null, removed, placements, sounds, subtitles) ? "saved" : "retry";
}
