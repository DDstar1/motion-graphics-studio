import type { SoundPlacement } from "./background-sounds.ts";

export type CutRange = { start: number; end: number };
export type VideoEdit = {
  revision: string;
  sourcePath: string;
  originalDuration: number;
  duration: number;
  removed: CutRange[];
  backgroundSounds?: SoundPlacement[];
  subtitles?: import("./subtitles.ts").Subtitles;
  storagePath: string;
  videoUrl: string;
};

/** Times always refer to the untouched original, including after repeated saves. */
export function normalizeCuts(cuts: CutRange[], duration: number, allowEmpty = false): CutRange[] {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 600 || !Array.isArray(cuts) || cuts.length > 1000)
    throw new Error("Invalid video timeline.");
  const sorted = cuts.map(cut => {
    if (!Number.isFinite(cut.start) || !Number.isFinite(cut.end) || cut.start < 0 || cut.end > duration + 0.05 || cut.end <= cut.start)
      throw new Error("Each cut must be inside the original video.");
    return { start: Math.round(cut.start * 1000) / 1000, end: Math.min(duration, Math.round(cut.end * 1000) / 1000) };
  }).sort((a, b) => a.start - b.start);
  const result: CutRange[] = [];
  for (const cut of sorted) {
    const previous = result.at(-1);
    if (previous && cut.start <= previous.end + 0.001) previous.end = Math.max(previous.end, cut.end);
    else result.push({ ...cut });
  }
  if (!allowEmpty && duration - result.reduce((sum, cut) => sum + cut.end - cut.start, 0) < 0.1)
    throw new Error("Keep at least 0.1 seconds of video.");
  return result;
}

export function keptRanges(cuts: CutRange[], duration: number): CutRange[] {
  const removed = normalizeCuts(cuts, duration), kept: CutRange[] = [];
  let start = 0;
  for (const cut of removed) {
    if (cut.start > start) kept.push({ start, end: cut.start });
    start = cut.end;
  }
  if (start < duration) kept.push({ start, end: duration });
  return kept;
}

export function editedDuration(cuts: CutRange[], duration: number) {
  return keptRanges(cuts, duration).reduce((sum, range) => sum + range.end - range.start, 0);
}
