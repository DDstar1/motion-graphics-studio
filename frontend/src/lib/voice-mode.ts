import type { Clip, Project } from "./studio-model";

export type VoiceMode = "dialogue" | "narration" | "mixed";

const narratorTag = /<n(?:\s[^>]*)?>[\s\S]*?<\/n>/i;
const dialogueTag = /<d(?:\s[^>]*)?>[\s\S]*?<\/d>/i;

/** Classify audible content from the compiled prompt, with legacy fallback. */
export function voiceModeFromPrompt(projectKind: Project["kind"] | undefined, prompt?: string | null): VoiceMode {
  const source = prompt ?? "";
  const hasNarration = narratorTag.test(source);
  const hasDialogue = dialogueTag.test(source);
  if (hasNarration && hasDialogue) return "mixed";
  if (hasNarration) return "narration";
  if (hasDialogue) return "dialogue";
  return projectKind === "narration" ? "narration" : "dialogue";
}

export function narratorLines(prompt?: string | null): string[] {
  return Array.from((prompt ?? "").matchAll(/<n(?:\s[^>]*)?>([\s\S]*?)<\/n>/gi), m => m[1].trim()).filter(Boolean);
}

export function clipVoiceMode(project: Pick<Project, "kind">, clip: Pick<Clip, "technicalPrompt" | "voiceMode">): VoiceMode {
  return clip.voiceMode ?? voiceModeFromPrompt(project.kind, clip.technicalPrompt);
}
