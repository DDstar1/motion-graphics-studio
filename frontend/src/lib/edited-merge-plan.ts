import { mergeableClips, mergeSources, type MergeClip } from "./merge-plan.ts";
import { normalizeCuts, type CutRange } from "./video-edits.ts";
import type { SoundPlacement } from "./background-sounds.ts";

export type SavedVideoEdit = {
  clip_id: string;
  source_path: string;
  removed: CutRange[];
  original_duration: number;
  storage_path?: string;
  background_sounds?: SoundPlacement[];
};
export type EditedMergeSource = { source: string; removed: CutRange[]; editedSource?: string; backgroundSounds?: SoundPlacement[] };

function savedSoundtrack(edit: SavedVideoEdit | undefined) {
  if (!edit?.background_sounds?.length) return {};
  // Rebuilding only the cuts from the original would silently lose the mix.
  if (!edit.storage_path) throw new Error("Save this video's background sounds again before exporting.");
  return { backgroundSounds: edit.background_sounds, editedSource: edit.storage_path };
}

/** Current deliveries are isolated clips; retain cumulative handling for legacy sources. */
export function editedMergePlan(clips: MergeClip[], edits: SavedVideoEdit[], clipNumbers?: number[]): EditedMergeSource[] {
  mergeSources(clips); // At least one saved video is required.
  const selected = new Set(mergeableClips(clips).map(clip => clip.id));
  const result: EditedMergeSource[] = [];
  let cuts: CutRange[] = [];
  let maximumDuration = 0;
  let earlierSoundtrack = false;
  for (const [index, clip] of clips.entries()) {
    const edit = edits.find(item => item.clip_id === clip.id && item.source_path === clip.video_url);
    if (clip.video_url?.startsWith("r2:videos/")) {
      result.push({ source: clip.video_url, removed: edit?.removed.length ? normalizeCuts(edit.removed, edit.original_duration) : [],
        ...(edit?.storage_path ? { editedSource: edit.storage_path } : {}), ...savedSoundtrack(edit) });
      clipNumbers?.push(index + 1);
      cuts = []; maximumDuration = 0; earlierSoundtrack = false;
      continue;
    }
    if (edit) { cuts.push(...edit.removed); maximumDuration = Math.max(maximumDuration, edit.original_duration); }
    if (selected.has(clip.id)) {
      const removed = cuts.length ? normalizeCuts(cuts, maximumDuration, true) : [];
      // A legacy final file contains the entire take. Its saved mix is usable
      // only when no earlier clip contributes a different soundtrack or cut.
      const soundtrack = savedSoundtrack(edit);
      if (earlierSoundtrack || (soundtrack.backgroundSounds && JSON.stringify(removed) !== JSON.stringify(normalizeCuts(edit!.removed, edit!.original_duration))))
        throw new Error("Save this legacy take's cuts and background sounds on its final clip before exporting.");
      result.push({ source: clip.video_url!, removed, ...soundtrack });
      clipNumbers?.push(index + 1);
    } else if (edit?.background_sounds?.length) earlierSoundtrack = true;
    if (index === clips.length - 1 || clips[index + 1].continues_previous === false) {
      cuts = []; maximumDuration = 0; earlierSoundtrack = false;
    }
  }
  return result;
}

export function mergeFingerprint(plan: EditedMergeSource[], clipNumbers?: number[] | null) {
  // Labelled exports are distinct files, so switching the setting never reuses the other version.
  const base = basicFingerprint(plan);
  return clipNumbers?.length ? [...base, JSON.stringify({ clipNumbers })] : base;
}

function basicFingerprint(plan: EditedMergeSource[]) {
  // Retain the original export fingerprint for unedited projects.
  return plan.some(item => item.removed.length || item.backgroundSounds?.length || item.editedSource)
    // audioFormat 2: exports made before mixed sample rates were normalized can hold
    // undecodable audio sections, so they must be rebuilt rather than reused.
    ? plan.map(({ source, removed, backgroundSounds, editedSource }) => JSON.stringify({ audioFormat: 2, source, removed,
      ...(backgroundSounds?.length ? { backgroundSounds } : {}), ...(editedSource ? { editedSource } : {}) }))
    : plan.map(item => item.source);
}
