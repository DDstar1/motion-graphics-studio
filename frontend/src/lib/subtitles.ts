import { z } from "zod";
import { keptRanges, type CutRange } from "./video-edits.ts";
export const captionSchema = z
  .object({
    id: z.string().min(1).max(100),
    text: z.string().trim().min(1).max(500),
    start: z.number().finite().min(0).max(600),
    end: z.number().finite().positive().max(600),
  })
  .refine((c) => c.end > c.start, "Caption end must follow its start.");
export const subtitlesSchema = z.object({
  enabled: z.boolean(),
  position: z.enum(["top", "centre", "bottom"]),
  portrait: z.boolean(),
  cues: z.array(captionSchema).max(1000),
});
export type Subtitles = z.infer<typeof subtitlesSchema>;
export type Caption = z.infer<typeof captionSchema>;
type TimedWord = { text: string; start: number; end: number; anchored?: boolean };

const wordIdentity = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES: [number, string][] = [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]];

function belowThousand(value: number): string[] {
  const words: string[] = [];
  if (value >= 100) { words.push(ONES[Math.floor(value / 100)], "hundred"); value %= 100; }
  if (value >= 20) { words.push(TENS[Math.floor(value / 10)]); value %= 10; if (value) words.push(ONES[value]); }
  else if (value || !words.length) words.push(ONES[value]);
  return words;
}

/** English words for a whole number, e.g. 75000 -> ["seventy", "five", "thousand"]. */
export function numberWords(value: number): string[] {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 1e12) return [];
  if (value < 1000) return belowThousand(value);
  const words: string[] = [];
  for (const [size, name] of SCALES) {
    if (value >= size) { words.push(...belowThousand(Math.floor(value / size)), name); value %= size; }
  }
  if (value) words.push(...belowThousand(value));
  return words;
}

/** Speech recognition writes numbers as digits ("80,000.") while scripts spell them
 * out ("Eighty thousand."). Spell heard numerals so they can anchor script words;
 * each spelled word shares the numeral's time span. */
function spellHeardNumbers(words: TimedWord[], sourceText?: string): TimedWord[] {
  const preserved = new Set((sourceText ?? "").split(/\s+/).map(wordIdentity));
  return words.flatMap(word => {
    if (preserved.has(wordIdentity(word.text))) return [word];
    const match = /^([^\p{L}\p{N}]*)(\d{1,3}(?:,\d{3})+|\d+)([^\p{L}\p{N}]*)$/u.exec(word.text.trim());
    const spelled = match ? numberWords(Number(match[2].replace(/,/g, ""))) : [];
    if (!spelled.length) return [word];
    const step = (word.end - word.start) / spelled.length;
    return spelled.map((text, i) => ({ ...word, text: (i === 0 ? match![1] : "") + text +
      (i === spelled.length - 1 ? match![3] : ""), start: word.start + i * step, end: word.start + (i + 1) * step }));
  });
}

/** Distribute script wording over detected speech intervals when word anchors are unavailable. */
function timeScriptWords(script: string[], timing: TimedWord[]): TimedWord[] {
  return script.map((text, i) => {
    const from = i * timing.length / script.length;
    const to = (i + 1) * timing.length / script.length;
    const first = timing[Math.floor(from)];
    const lastIndex = Math.ceil(to) - 1;
    const last = timing[lastIndex];
    const start = first.start + (first.end - first.start) * (from - Math.floor(from));
    const end = last.start + (last.end - last.start) * (to - lastIndex);
    return { text, start, end };
  });
}

export function timeSubtitleScript(words: TimedWord[], sourceText?: string, requireAnchors = false): TimedWord[] {
  if (sourceText === undefined) return words;
  words = spellHeardNumbers(words, sourceText);
  const source = sourceText.trim().split(/\s+/).filter(Boolean);
  if (!source.length || !words.length) return [];
  const expected = source.map(wordIdentity);
  const heard = words.map(word => wordIdentity(word.text));
  if (source.length === words.length && expected.every((word, i) => word === heard[i]))
    return words.map((word, i) => ({ ...word, text: source[i], anchored: true }));
  if (source.length * words.length > 1_000_000) return requireAnchors ? [] : timeScriptWords(source, words);

  // Use exact word matches as timing anchors only if they cover enough of the speech.
  const width = words.length + 1;
  const matches = new Uint16Array((source.length + 1) * width);
  for (let script = source.length - 1; script >= 0; script--) {
    for (let spoken = words.length - 1; spoken >= 0; spoken--) {
      const index = script * width + spoken;
      matches[index] = expected[script] && expected[script] === heard[spoken]
        ? 1 + matches[index + width + 1]
        : Math.max(matches[index + width], matches[index + 1]);
    }
  }
  // Dialogue windows only need most of the script found: generated video can add
  // unscripted speech around a line, which must not hide the line itself.
  const needed = requireAnchors
    ? Math.max(Math.min(3, source.length), Math.ceil(.5 * source.length))
    : Math.max(3, Math.ceil(.5 * Math.max(source.length, words.length)));
  if (matches[0] < needed)
    return requireAnchors ? [] : timeScriptWords(source, words);

  const aligned: TimedWord[] = [];
  let script = 0, spoken = 0, scriptStart = 0, spokenStart = 0;
  while (true) {
    const atEnd = script === source.length || spoken === words.length;
    const anchor = !atEnd && expected[script] && expected[script] === heard[spoken];
    if (!atEnd && !anchor) {
      const index = script * width + spoken;
      if (matches[index + width] > matches[index + 1]) script++;
      else spoken++;
      continue;
    }
    const replacement = source.slice(scriptStart, atEnd ? source.length : script);
    const timing = words.slice(spokenStart, atEnd ? words.length : spoken);
    let prefix = "";
    if (replacement.length) {
      if (timing.length) aligned.push(...timeScriptWords(replacement, timing));
      else if (requireAnchors) {
        const adjacent = atEnd ? words[spoken - 1] : words[spoken];
        aligned.push(...replacement.map(text => ({ ...adjacent, text, anchored: false })));
      }
      // An insertion between consecutive timestamps shares an adjacent measurable word.
      else if (!atEnd) prefix = replacement.join(" ") + " ";
      else aligned.at(-1)!.text += " " + replacement.join(" ");
    }
    if (atEnd) break;
    aligned.push({ ...words[spoken], text: prefix + source[script], anchored: true });
    scriptStart = ++script;
    spokenStart = ++spoken;
  }
  return aligned;
}

// Recognition sometimes stretches one word across a long silence ("Meet" from
// 0.3 s to 9.3 s). For dialogue replacement windows, keep only its final part so
// the window matches the speech. Captions keep the measured timing.
const MAX_DIALOGUE_WORD_SECONDS = 1.2;

function measuredWords(words: TimedWord[], duration: number, capLongWords = false) {
  return words
    .filter(
      (w) =>
        w.text.trim() &&
        Number.isFinite(w.start) &&
        Number.isFinite(w.end) &&
        w.start >= 0 &&
        w.end > w.start &&
        w.start < duration,
    )
    .map((w) => (capLongWords && w.end - w.start > MAX_DIALOGUE_WORD_SECONDS
      ? { ...w, start: w.end - MAX_DIALOGUE_WORD_SECONDS } : w))
    .sort((a, b) => a.start - b.start);
}

export function scriptedSpeechWindows(words: TimedWord[], lines: string[], duration: number) {
  const timed = timeSubtitleScript(measuredWords(words, duration, true), lines.join(" "), true);
  let offset = 0;
  return lines.map((text, index) => {
    const first = offset;
    offset += text.trim().split(/\s+/).length;
    const line = timed.slice(first, offset);
    const start = line[0]?.start ?? 0;
    const end = Math.min(line.at(-1)?.end ?? 0, timed[offset]?.start ?? duration, duration);
    const anchored = line.filter(word => word.anchored).length;
    return { speaker: `line_${index + 1}`, start, end, text,
      unsafe: end - start < 0.25 || anchored < Math.ceil(line.length / 2) };
  });
}

export function presetSubtitles(
  words: TimedWord[],
  portrait: boolean,
  duration: number,
  sourceText?: string,
): Subtitles {
  const valid = measuredWords(words, duration);
  const timed = timeSubtitleScript(valid.map(word => ({ ...word, text: word.text.trim() })), sourceText);
  const scriptSupplied = sourceText !== undefined;
  const cues: Caption[] = [];
  const text = timed.map((w) => w.text.trim()).join(" ");
  const sentenceEnds = new Set(
    Array.from(new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text),
      (part) => part.index + part.segment.length),
  );
  const maxCharacters = portrait ? 44 : 68;
  const maxCueSeconds = 3.5;
  const maxPauseSeconds = 0.75;
  let first = 0;
  let offset = 0;
  let groupText = "";
  let startsSentence = true;
  for (let i = 0; i < timed.length; i++) {
    const word = timed[i];
    const next = timed[i + 1];
    groupText = groupText ? `${groupText} ${word.text}` : word.text;
    offset += word.text.length + (i ? 1 : 0);
    const endsSentence = sentenceEnds.has(offset) || sentenceEnds.has(offset + 1);
    const captionText = endsSentence && !scriptSupplied ? finishCaption(groupText) : groupText;
    if (!next || endsSentence ||
        [...groupText, " ", ...next.text].length > maxCharacters ||
        next.end - timed[first].start > maxCueSeconds ||
        next.start - word.end >= maxPauseSeconds) {
      const start = timed[first].start;
      cues.push({
        id: `caption-${first}`,
        text: startsSentence && !scriptSupplied ? capitalizeCaption(captionText) : captionText,
        start,
        end: Math.min(duration, word.end, next && next.start > start ? next.start : word.end),
      });
      first = i + 1;
      groupText = "";
      startsSentence = endsSentence;
    }
  }
  return { enabled: true, position: "bottom", portrait, cues };
}
function capitalizeCaption(text: string) {
  return text.replace(/\p{L}/u, character => character.toLocaleUpperCase());
}
function finishCaption(text: string) {
  return /[.!?…。！？][”’"')\]]*$/.test(text) ? text : text + ".";
}
/** Saved cues use original-video time; cuts remove and rebase their surviving parts. */
export function editedCaptions(
  settings: Subtitles,
  cuts: CutRange[],
  duration: number,
): Caption[] {
  const cues: Caption[] = [];
  let offset = 0;
  for (const range of keptRanges(cuts, duration)) {
    for (const cue of settings.cues) {
      const start = Math.max(cue.start, range.start),
        end = Math.min(cue.end, range.end);
      if (end > start)
        cues.push({
          ...cue,
          id: `${cue.id}-${offset}`,
          start: offset + start - range.start,
          end: offset + end - range.start,
        });
    }
    offset += range.end - range.start;
  }
  return cues.sort((a, b) => a.start - b.start);
}
export function subtitleSrt(cues: Caption[]) {
  const time = (n: number) => {
    const ms = Math.round(n * 1000);
    return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  };
  return cues
    .map(
      (c, i) =>
        `${i + 1}\n${time(c.start)} --> ${time(c.end)}\n${c.text.replace(/[<>\\{}\r\n]/g, " ")}\n`,
    )
    .join("\n");
}

/** Half-open segment boundaries prevent a boundary word appearing in two clips. */
export function segmentSubtitleWords(
  words: { text: string; start: number; end: number }[],
  offset: number,
  duration: number,
) {
  return words
    .filter(
      (w) => w.start >= offset - 0.001 && w.start < offset + duration - 0.001,
    )
    .map((w) => ({
      ...w,
      start: Math.max(0, w.start - offset),
      end: Math.min(duration, w.end - offset),
    }));
}
