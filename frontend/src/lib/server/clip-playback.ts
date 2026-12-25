import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dialogueMuteRanges, type SoundPlacement } from "../background-sounds.ts";
import type { CutRange } from "../video-edits.ts";
import { generatedAudioDetails } from "../elevenlabs.ts";
import { subtitlesSchema } from "../subtitles.ts";
import type { Soundtrack } from "../studio-model.ts";
import { editVideoFile } from "./edit-video.ts";
import { clipSubtitles } from "./subtitles.ts";
import { downloadMediaBounded, downloadVideo, isR2Video, r2VideoPath, uploadMediaOnce, videoSize } from "./video-storage.ts";

export const playbackProjectFields = "id,project_kind,default_soundtrack,default_subtitles,playback_subtitles";
export const playbackClipFields = "id,project_id,video_url,soundtrack_override,subtitles_override";
export const playbackEditFields = "clip_id,source_path,removed,original_duration,storage_path,background_sounds,subtitles,revision";

type PlaybackProject = {
  project_kind: string;
  default_soundtrack: Soundtrack | null;
  default_subtitles: boolean | null;
  playback_subtitles: boolean | null;
};
type PlaybackClip = {
  id: string;
  project_id: string;
  video_url: string | null;
  soundtrack_override: Soundtrack | null;
  subtitles_override: boolean | null;
};
type PlaybackEdit = {
  revision?: string;
  source_path: string;
  storage_path?: string | null;
  removed?: CutRange[] | null;
  background_sounds?: SoundPlacement[] | null;
  subtitles?: unknown;
};
export type PlaybackSelection = { soundtrack?: Soundtrack; subtitles?: boolean | "legacy" };
export type ClipPlayback = { path: string; prepare?: () => Promise<void>; isPrepared?: () => Promise<boolean> };
const preparing = new Map<string, Promise<void>>();
let activeEdits = 0;

export async function findClipPlayback(
  db: SupabaseClient, owner: string, clip: PlaybackClip, project: PlaybackProject,
  storedEdit?: PlaybackEdit | null, selection: PlaybackSelection = {},
): Promise<ClipPlayback> {
  const source = clip.video_url;
  if (!source) throw new Error("Video not found.");
  const edit = storedEdit?.source_path === source ? storedEdit : undefined;
  const existing = edit?.storage_path || source;
  if (!isR2Video(source)) return { path: existing };

  const soundtrack = selection.soundtrack ?? clip.soundtrack_override ?? project.default_soundtrack ?? "elevenlabs";
  const storedSubtitles = edit?.subtitles ? subtitlesSchema.parse(edit.subtitles) : undefined;
  const legacySubtitles = storedSubtitles?.enabled ?? project.default_subtitles !== false;
  const showSubtitles = selection.subtitles === "legacy" ? legacySubtitles :
    selection.subtitles ?? clip.subtitles_override ?? project.playback_subtitles ?? legacySubtitles;
  let captions = showSubtitles && storedSubtitles?.cues.length
    ? { ...storedSubtitles, enabled: true } : undefined;
  // Older jobs that have no caption edit can still have word timing attached to their render.
  if (showSubtitles && !storedSubtitles?.cues.length) {
    const info = await clipSubtitles(owner, clip.id, false);
    if (info.clip.video_url === source && info.state === "ready" && info.settings.cues.length)
      captions = { ...info.settings, enabled: true };
  }
  let placements = edit?.background_sounds ?? [];
  const keepOriginal = soundtrack === "minimax" && project.project_kind !== "narration";
  const removed = edit?.removed ?? [];
  async function loadSounds() {
    const ids = [...new Set(placements.map(placement => placement.soundId))];
    if (!ids.length) return [];
    const { data, error } = await db.from("comfyTR_background_sounds")
      .select("id,storage_path,duration").eq("owner_id", owner).eq("status", "ready").in("id", ids);
    if (error) throw error;
    if (data.length !== ids.length) throw new Error("A saved sound is unavailable.");
    return data.map(sound => ({ ...sound, ...generatedAudioDetails(sound.storage_path) }));
  }
  const originalSounds = keepOriginal ? await loadSounds() : undefined;
  if (originalSounds) {
    const dialogue = new Set(originalSounds.filter(sound => sound.kind === "dialogue").map(sound => sound.id));
    placements = placements.filter(placement => !dialogue.has(placement.soundId));
  }
  const sameAudio = placements.length === (edit?.background_sounds?.length ?? 0);
  const sameCaptions = Boolean(captions) === Boolean(storedSubtitles?.enabled && storedSubtitles.cues.length);
  if (sameAudio && sameCaptions && (!captions || edit?.storage_path)) return { path: existing };
  if (!removed.length && !placements.length && !captions) return { path: source };

  const key = createHash("sha256").update(JSON.stringify({
    version: 1, source, revision: edit?.revision, removed, placements, captions,
  })).digest("hex");
  const path = r2VideoPath(`${owner}/${clip.project_id}/playback/${clip.id}/${key}.mp4`);
  const isPrepared = () => videoSize(path).then(() => true).catch(error => {
    if (error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404) return false;
    throw error;
  });
  return {
    path, isPrepared,
    async prepare() {
      const underway = preparing.get(path);
      if (underway) return underway;
      const task = (async () => {
        if (await isPrepared()) return;
        if (activeEdits >= 2) throw new Error("Playback is busy. Try again shortly.");
        activeEdits++;
        try {
          const sounds = originalSounds?.filter(sound => placements.some(item => item.soundId === sound.id)) ?? await loadSounds();
          const audio = await Promise.all(sounds.map(async sound => ({
            ...sound, bytes: await downloadMediaBounded(sound.storage_path, 25 * 1024 * 1024),
          })));
          const result = await editVideoFile(await downloadVideo(db, source!), removed,
            placements.map(placement => ({ ...audio.find(sound => sound.id === placement.soundId)!, placement })),
            sounds.some(sound => sound.kind === "narration"), {
              copyVideo: true, subtitles: captions, muteRanges: dialogueMuteRanges(placements, sounds, clip.id),
            });
          await uploadMediaOnce(path, result.bytes, "video/mp4");
        } finally { activeEdits--; }
      })();
      preparing.set(path, task);
      try { await task; } finally { preparing.delete(path); }
    },
  };
}

export async function ownedClipPlayback(db: SupabaseClient, owner: string, clipId: string, selection?: PlaybackSelection) {
  const { data: clip, error } = await db.from("comfyTR_clips").select(`title,${playbackClipFields}`)
    .eq("id", clipId).eq("owner_id", owner).maybeSingle();
  if (error) throw error;
  if (!clip?.video_url) return null;
  const [project, edit] = await Promise.all([
    db.from("comfyTR_projects").select(playbackProjectFields).eq("id", clip.project_id).eq("owner_id", owner).single(),
    db.from("comfyTR_clip_video_edits").select(playbackEditFields).eq("clip_id", clipId).eq("owner_id", owner).maybeSingle(),
  ]);
  if (project.error) throw project.error;
  if (edit.error) throw edit.error;
  return { title: clip.title, playback: await findClipPlayback(db, owner, clip, project.data, edit.data, selection) };
}
