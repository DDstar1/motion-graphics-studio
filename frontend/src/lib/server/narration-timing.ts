import { z } from "zod";
import { timeSubtitleScript } from "../subtitles.ts";
import type { NarrationWord } from "../narration-workflow.ts";

export const whisperResponseSchema = z.object({ text: z.string(), chunks: z.array(z.object({
  text: z.string(), timestamp: z.tuple([z.number().finite(), z.number().finite().nullable()]),
})).nullish() });
export function whisperWordsToNarration(result: z.infer<typeof whisperResponseSchema>, script: string, duration: number): NarrationWord[] {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Invalid narration duration.");
  const raw: Array<{ text: string; start: number; end: number }> = [];
  let cursor = 0;
  for (const [index, chunk] of (result.chunks ?? []).entries()) {
    const tokens = chunk.text.trim().split(/\s+/).filter(Boolean);
    const start = Math.max(0, cursor, chunk.timestamp[0]);
    const end = Math.min(duration, chunk.timestamp[1] ?? result.chunks?.[index + 1]?.timestamp[0] ?? duration);
    if (!tokens.length || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const step = (end - start) / tokens.length;
    tokens.forEach((text, i) => raw.push({ text, start: start + step * i, end: start + step * (i + 1) }));
    cursor = end;
  }
  if (!raw.length) throw new Error("No timed speech was detected in the audio.");
  const aligned = timeSubtitleScript(raw, script, true);
  if (!aligned.length) throw new Error("The recording does not sufficiently match the narration script. Review the script before continuing.");
  const output: NarrationWord[] = []; let offset = 0;
  for (const word of aligned) {
    const at = script.indexOf(word.text, offset);
    if (at < 0) throw new Error("The narration script could not be aligned.");
    // Keep punctuation outside the offsets: narrationBeats reads punctuation between words.
    const leading = word.text.match(/^[^\p{L}\p{N}]+/u)?.[0].length ?? 0;
    const trailing = word.text.match(/[^\p{L}\p{N}]+$/u)?.[0].length ?? 0;
    const from = at + leading, to = at + word.text.length - trailing;
    offset = at + word.text.length;
    if (to <= from) continue;
    output.push({ text: script.slice(from, to), from, to, start: word.start, end: word.end });
  }
  if (!output.length) throw new Error("No timed speech was detected in the audio.");
  return output;
}
