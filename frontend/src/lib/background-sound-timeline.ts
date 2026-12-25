import type { SoundPlacement } from "./background-sounds.ts";

export type SoundTimelineAction = "move" | "start" | "end";
const round = (value: number) => Math.round(value * 1000) / 1000;
const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value));

/** Left/right edges trim the source recording; moving keeps its audio section. */
export function adjustSoundPlacement(
  placement: SoundPlacement, action: SoundTimelineAction, target: number,
  timelineDuration: number, sourceDuration = placement.sourceOffset + placement.duration,
): SoundPlacement {
  if (![target, timelineDuration, sourceDuration].every(Number.isFinite) || timelineDuration < 0.01) return placement;
  let start = placement.start, offset = placement.sourceOffset, duration = placement.duration;
  if (action === "move") {
    duration = Math.min(duration, timelineDuration, sourceDuration - offset);
    if (duration < 0.01) return placement;
    start = clamp(target, 0, timelineDuration - duration);
  } else if (action === "start") {
    const end = Math.min(timelineDuration, placement.start + placement.duration);
    const minimum = Math.max(0, placement.start - placement.sourceOffset);
    if (end - minimum < 0.01) return placement;
    start = clamp(target, minimum, end - 0.01);
    offset += start - placement.start;
    duration = end - start;
  } else {
    const maximum = Math.min(timelineDuration, start + sourceDuration - offset);
    if (maximum - start < 0.01) return placement;
    duration = clamp(target, start + 0.01, maximum) - start;
  }
  start = round(start); offset = round(offset); duration = round(duration);
  duration = round(Math.min(duration, timelineDuration - start, sourceDuration - offset));
  const fades = placement.fadeIn + placement.fadeOut;
  const scale = fades > duration ? duration / fades : 1;
  const fadeIn = Math.min(duration, round(placement.fadeIn * scale));
  return { ...placement, start, sourceOffset: offset, duration,
    fadeIn, fadeOut: Math.min(round(placement.fadeOut * scale), Math.max(0, duration - fadeIn)) };
}
