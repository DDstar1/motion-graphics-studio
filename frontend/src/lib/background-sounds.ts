import { keptRanges, type CutRange } from "./video-edits.ts";

/** Placement times refer to the edited video, after unwanted sections are removed. */
export type SoundPlacement = {
  id: string;
  soundId: string;
  start: number;
  sourceOffset: number;
  duration: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
};

export const MAX_BACKGROUND_SOUND_PLACEMENTS = 20;
export const MAX_BACKGROUND_SOUND_BYTES = 25 * 1024 * 1024;
export const MAX_BACKGROUND_SOUND_DURATION = 600;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const milliseconds = (value: number) => Math.round(value * 1000) / 1000;

/** A duration map additionally checks that each placement fits its source recording. */
export function normalizeSoundPlacements(
  placements: SoundPlacement[],
  videoDuration: number,
  soundDurations?: ReadonlyMap<string, number>,
): SoundPlacement[] {
  if (!Number.isFinite(videoDuration) || videoDuration <= 0 || videoDuration > 600)
    throw new Error("Invalid background sound timeline.");
  if (!Array.isArray(placements) || placements.length > MAX_BACKGROUND_SOUND_PLACEMENTS)
    throw new Error(`Add up to ${MAX_BACKGROUND_SOUND_PLACEMENTS} background sounds per video.`);
  const ids = new Set<string>();
  return placements.map(placement => {
    if (!placement || !uuid.test(placement.id) || !uuid.test(placement.soundId) || ids.has(placement.id.toLowerCase()))
      throw new Error("Each background sound placement needs a unique identifier.");
    ids.add(placement.id.toLowerCase());
    const values = [placement.start, placement.sourceOffset, placement.duration, placement.volume, placement.fadeIn, placement.fadeOut];
    if (values.some(value => typeof value !== "number" || !Number.isFinite(value) || value < 0)
      || placement.volume > 1 || placement.duration < 0.01 || placement.sourceOffset > 600)
      throw new Error("Choose valid timing, volume and fades for each background sound.");
    if (placement.start + placement.duration > videoDuration + 0.001)
      throw new Error("Background sounds must fit inside the edited video.");
    if (placement.fadeIn + placement.fadeOut > placement.duration + 0.001)
      throw new Error("The combined fade lengths cannot exceed the sound's duration.");
    if (soundDurations) {
      const sourceDuration = soundDurations.get(placement.soundId.toLowerCase());
      if (!sourceDuration || !Number.isFinite(sourceDuration))
        throw new Error("A background sound is unavailable. Choose it again from your library.");
      if (placement.sourceOffset + placement.duration > sourceDuration + 0.001)
        throw new Error("A background sound extends beyond its source recording.");
    }
    const duration = Math.min(milliseconds(placement.duration), videoDuration - milliseconds(placement.start));
    const normalized = {
      id: placement.id.toLowerCase(), soundId: placement.soundId.toLowerCase(),
      start: milliseconds(placement.start), sourceOffset: milliseconds(placement.sourceOffset),
      duration, volume: placement.volume,
      fadeIn: milliseconds(placement.fadeIn), fadeOut: milliseconds(placement.fadeOut),
    };
    // Rounding to milliseconds must not produce an overlapping fade pair.
    normalized.fadeOut = Math.min(normalized.fadeOut, Math.max(0, duration - normalized.fadeIn));
    return normalized;
  });
}

/** Linear envelope shared by the browser preview and the FFmpeg export. */
export function backgroundSoundGain(placement: SoundPlacement, videoTime: number): number {
  const elapsed = videoTime - placement.start;
  if (!Number.isFinite(videoTime) || elapsed < 0 || elapsed >= placement.duration) return 0;
  const fadeIn = placement.fadeIn > 0 ? Math.min(1, elapsed / placement.fadeIn) : 1;
  const fadeOut = placement.fadeOut > 0 ? Math.min(1, (placement.duration - elapsed) / placement.fadeOut) : 1;
  return placement.volume * Math.min(fadeIn, fadeOut);
}

export function originalToEditedTime(time: number, cuts: CutRange[], originalDuration: number): number {
  let elapsed = 0;
  for (const range of keptRanges(cuts, originalDuration)) {
    if (time <= range.start) break;
    elapsed += Math.min(time, range.end) - range.start;
    if (time <= range.end) break;
  }
  return elapsed;
}

export function editedToOriginalTime(time: number, cuts: CutRange[], originalDuration: number): number {
  const kept = keptRanges(cuts, originalDuration);
  let elapsed = Math.max(0, time);
  for (const range of kept) {
    if (elapsed < range.end - range.start) return range.start + elapsed;
    elapsed -= range.end - range.start;
  }
  return kept.at(-1)?.end ?? originalDuration;
}

/** A moved dialogue take still replaces its original source region. Removing it restores native speech. */
export function dialogueMuteRanges(placements: SoundPlacement[], sounds: readonly {
  id: string; kind?: string; clipId?: string; start?: number; end?: number;
}[], clipId: string | undefined) {
  const selected = new Set(placements.map(placement => placement.soundId));
  return sounds.flatMap(sound =>
    sound.kind === "dialogue" && sound.clipId === clipId && selected.has(sound.id) &&
    typeof sound.start === "number" && typeof sound.end === "number" && sound.end > sound.start
      ? [{ start: sound.start, end: sound.end }] : []);
}
