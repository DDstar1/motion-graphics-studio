import type { Clip, Project } from "./studio-model.ts";
import { spokenLines } from "./clip-dialogue.ts";
import { narratorLines } from "./voice-mode.ts";

export type NarratorVoice = {
  engine?: "native" | "elevenlabs";
  elevenVoiceId?: string;
  audio?: import("./narration-workflow").NarrationAudio;
  source: "generated" | "platform" | "personal" | "upload";
  name: string;
  id?: string;
  path?: string;
};

export function narratorPath(voice?: NarratorVoice | null): string | undefined {
  if (!voice || voice.source === "generated") return undefined;
  if (voice.source === "upload") {
    if (!voice.path) throw new Error("Upload a narrator voice sample first.");
    return voice.path;
  }
  if (!voice.id || !/^[0-9a-f-]{36}$/i.test(voice.id)) throw new Error("Choose a valid narrator voice.");
  return `${voice.source === "personal" ? "personal" : "platform"}/${voice.id}/voice.wav`;
}

export function clipNarration(clip: Pick<Clip, "narrationText" | "technicalPrompt" | "pendingDescription">): string {
  const prompt = clip.technicalPrompt ?? "";
  // New unified prompts distinguish narrator words from character dialogue.
  // Legacy narration prompts used <d>, so retain that fallback when no <n> tag exists.
  const compiled = (narratorLines(prompt).length ? narratorLines(prompt) : spokenLines(prompt)).join(" ");
  return !clip.pendingDescription && compiled ? compiled : clip.narrationText ?? compiled;
}

export function effectiveNarrator(project: Project, clip: Clip) {
  return clip.narratorVoice ?? project.defaultNarratorVoice;
}

export const MISSING_NARRATION_MESSAGE = "This clip’s compiled prompt has no spoken narration. Words shown as captions do not automatically become voiceover. In the scene brief, mark the spoken lines as The narrator says: “your words”, then choose Update prompt.";
export const CONFLICTING_NARRATION_MESSAGE = "This clip’s compiled prompt includes narrator words but also forbids speech or narration. Choose Update prompt to resolve these conflicting audio instructions before generating.";

export function narrationGenerationError(kind: string | undefined, clip: {
  technicalPrompt?: string | null; narrationText?: string | null; pendingDescription?: string | null;
}) {
  if (kind !== "narration") return null;
  const text = clipNarration({ technicalPrompt: clip.technicalPrompt ?? undefined,
    narrationText: clip.narrationText ?? undefined, pendingDescription: clip.pendingDescription ?? undefined }).trim();
  if (!text) return MISSING_NARRATION_MESSAGE;
  const directions = (clip.technicalPrompt ?? "").replace(/<(?:d|n)(?:\s[^>]*)?>[\s\S]*?<\/(?:d|n)>/gi, "");
  if (/^\s*(?:overall_soundscape\s*:\s*)?(?:no (?:speech or human voice|human voice|(?:off[- ]screen )?narration|voiceover)|without narration)\b(?!\s+(?:except|other than|from|by)\b)/im.test(directions))
    return CONFLICTING_NARRATION_MESSAGE;
  const promptWords = narratorLines(clip.technicalPrompt ?? "").length
    ? narratorLines(clip.technicalPrompt ?? "").join(" ")
    : spokenLines(clip.technicalPrompt ?? "").join(" ");
  if (text !== promptWords.trim())
    return "This clip’s narrator words are not in its compiled prompt. Choose Update prompt before generating.";
  return null;
}

export function narrationEdit(clip: Clip, text: string): Partial<Clip> {
  let brief = clip.pendingDescription ?? clip.description;
  const previous = clipNarration(clip);
  if (previous && brief.includes(previous)) brief = brief.replace(previous, text);
  else {
    for (const line of spokenLines(clip.technicalPrompt ?? "")) brief = brief.replace(line, "");
    brief += `\nThe off-screen narrator says: “${text}”`;
  }
  return { narrationText: text, pendingDescription: brief, continuityStale: true };
}
