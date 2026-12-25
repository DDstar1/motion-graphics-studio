export type MergeClip = {
  id: string;
  status: string;
  video_url: string | null;
  continues_previous: boolean | null;
};

export function mergeableClips<T extends MergeClip>(clips: T[]): T[] {
  const selected = new Set<string>();
  let lastLegacy: T | undefined;
  for (const clip of clips) {
    if (clip.continues_previous === false) {
      if (lastLegacy) selected.add(lastLegacy.id);
      lastLegacy = undefined;
    }
    if (!clip.video_url) continue;
    if (clip.video_url.startsWith("r2:videos/")) selected.add(clip.id);
    else lastLegacy = clip;
  }
  if (lastLegacy) selected.add(lastLegacy.id);
  return clips.filter(clip => selected.has(clip.id));
}

export function mergeSources(clips: MergeClip[]): string[] {
  // Current R2 delivery uploads an isolated segment per clip. Legacy exports
  // were cumulative, so only their final file belongs in each take.
  const available = mergeableClips(clips);
  if (!available.length) throw new Error("Generate at least one clip before merging.");
  return available.map(clip => clip.video_url!);
}
