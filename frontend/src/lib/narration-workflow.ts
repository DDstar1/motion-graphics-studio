import type { Clip, Project } from "./studio-model.ts";
import { clipNarration } from "./narration.ts";
import { clipVoiceMode } from "./voice-mode.ts";

export type NarrationAudio = {
  soundId: string;
  sourceOffset: number;
  duration: number;
  text: string;
  voiceId: string;
};
export type NarrationWord = { text: string; start: number; end: number; from: number; to: number };
export type NarrationBeat = { text: string; sourceOffset: number; duration: number };
export const NO_NARRATION = "No off-screen narration was found. Add the words you want the narrator to say.";
export const ELEVEN_UNAVAILABLE = "ElevenLabs narration is temporarily unavailable. Standard narration is still available.";

export function spokenTextIdentity(text: string) {
  return text.normalize("NFKC").replace(/\[[^\]]*\]/g, " ").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
}
type NarrationProject = Pick<Project, "kind" | "defaultNarratorVoice"> & {
  clips?: Array<Pick<Clip, "technicalPrompt" | "voiceMode">>;
};

/** Unified stories can contain narration without being a narration-only project. */
export function hasNarration(project: Pick<Project, "kind"> & {
  clips?: Array<Pick<Clip, "technicalPrompt" | "voiceMode">>;
}) {
  return project.kind === "narration" || (project.clips ?? []).some((clip) =>
    clipVoiceMode(project, clip) === "narration" || clipVoiceMode(project, clip) === "mixed",
  );
}

export function usesElevenNarration(project: NarrationProject) {
  return hasNarration(project) && project.defaultNarratorVoice?.engine === "elevenlabs";
}
export function narrationAudioState(project: Project, clip: Clip): "native" | "missing" | "changed" | "ready" {
  if (!usesElevenNarration(project)) return "native";
  const audio = clip.narratorVoice?.audio;
  if (!audio) return "missing";
  return spokenTextIdentity(clipNarration(clip)) === spokenTextIdentity(audio.text)
    && audio.voiceId === project.defaultNarratorVoice?.elevenVoiceId ? "ready" : "changed";
}
export function narrationAudioError(project: Project, clip: Clip) {
  const state = narrationAudioState(project, clip);
  return state === "changed" ? "Narration audio changed. Choose the narrator voice in Story to update this clip before generating video."
    : state === "missing" ? "Choose a narrator voice in Story to prepare this clip before generating video." : null;
}

/** Map provider character alignment onto the exact approved words; never guess timing. */
export function alignedNarrationWords(text: string, alignment: {
  characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[];
}, duration: number): NarrationWord[] {
  const chars = alignment.characters, starts = alignment.character_start_times_seconds, ends = alignment.character_end_times_seconds;
  if (!chars.length || chars.length !== starts.length || chars.length !== ends.length || chars.length > 15000)
    throw new Error("Narration timing is unavailable. Your saved audio is preserved; it will not be generated again automatically.");
  const source = chars.join("");
  // Delivery tags describe performance rather than spoken words. Preserve their
  // character positions while removing them from the matching word sequence.
  const spoken = source.replace(/\[[^\]]*\]/g, value => " ".repeat(value.length));
  const indices: number[] = [];
  chars.forEach((char, i) => { for (let j = 0; j < char.length; j++) indices.push(i); });
  const tokens = (value: string) => [...value.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)];
  const approved = tokens(text.replace(/\[[^\]]*\]/g, value => " ".repeat(value.length))), delivered = tokens(spoken);
  if (!approved.length || approved.length !== delivered.length || approved.some((word, i) =>
    spokenTextIdentity(word[0]).toLocaleLowerCase() !== spokenTextIdentity(delivered[i][0]).toLocaleLowerCase()))
    throw new Error("The narration timing does not match the approved words. Your audio is saved; review it before retrying planning.");
  let previous = 0;
  return approved.map((word, i) => {
    const match = delivered[i], first = indices[match.index!], last = indices[match.index! + match[0].length - 1];
    const start = starts[first], end = ends[last];
    if (![start, end].every(Number.isFinite) || start < 0 || end < start || start < previous - .05 || end > duration + .15)
      throw new Error("The narration timing is invalid. Your saved audio is preserved.");
    previous = start;
    return { text: word[0], start: Math.min(start, duration), end: Math.min(end, duration), from: word.index!, to: word.index! + word[0].length };
  });
}

/** Sentence/clause boundaries within a ten-second source shot; includes pauses. */
export function narrationBeats(text: string, words: NarrationWord[], duration: number): NarrationBeat[] {
  if (!words.length || !Number.isFinite(duration) || duration <= 0 || duration > 600) throw new Error(NO_NARRATION);
  const result: NarrationBeat[] = [];
  let first = 0, fromTime = 0, fromCharacter = 0;
  while (first < words.length) {
    let last = first;
    while (last + 1 < words.length && words[last + 1].end - fromTime <= 9.4) last++;
    if (last < words.length - 1) {
      const sentence = Array.from({ length: last - first + 1 }, (_, i) => first + i).filter(i =>
        /[.!?;,:]/.test(text.slice(words[i].to, words[i + 1]?.from ?? text.length)));
      if (sentence.length) last = sentence.at(-1)!;
    }
    const toTime = last === words.length - 1 ? duration : (words[last].end + words[last + 1].start) / 2;
    if (toTime - fromTime > 10 || toTime <= fromTime) throw new Error("A narration pause exceeds the clip limit. Shorten the pause before planning.");
    const nextWord = words[last + 1];
    const gap = nextWord ? text.slice(words[last].to, nextWord.from) : "";
    const separator = gap.search(/\s/u);
    // Keep opening quotations with the words in the following clip.
    const end = nextWord ? separator >= 0 ? words[last].to + separator : nextWord.from : text.length;
    result.push({ text: text.slice(fromCharacter, end).trim(), sourceOffset: fromTime, duration: toTime - fromTime });
    fromCharacter = end; fromTime = toTime; first = last + 1;
  }
  if (result.length > 60) throw new Error("This narration needs more than 60 clips. Split it into shorter projects.");
  return result;
}

export function narrationPlanActionLabel(project: Pick<Project,"clips"|"kind"|"defaultNarratorVoice">) {
  const action=project.clips.length ? "Recreate" : "Create";
  return `${action} clip plan`;
}

/**
 * How a finished clip receives its ElevenLabs narration, or null when it is left
 * alone. Legacy narration projects mute and trim each clip to its narration beat.
 * Story narration clips keep their length and their own rain, footsteps and music:
 * H3 is told not to voice the narration, and the recording is mixed on top.
 * Mixed clips are not handled yet.
 */
export function elevenNarrationOverlay(projectKind: string | null | undefined, voiceMode: string | null | undefined,
  engine: string | null | undefined): { trimToNarration: boolean; muteOriginal: boolean } | null {
  if (engine !== "elevenlabs") return null;
  if (projectKind === "narration") return { trimToNarration: true, muteOriginal: true };
  return voiceMode === "narration" ? { trimToNarration: false, muteOriginal: false } : null;
}

/**
 * Removes each sentence that carries narrator words, so H3 cannot voice them.
 * The recorded ElevenLabs narration is added after the render.
 */
export function withoutNarratorLines(prompt: string): string {
  return prompt.replace(/(^|[.!?\n])([ \t]*)[^.!?\n]*<n(?:\s[^>]*)?>[\s\S]*?<\/n>[.!?"”']*[ \t]*/gi, "$1$2");
}
