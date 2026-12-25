import { dialogueMismatch } from "./clip-dialogue.ts";
import { referenceMentionError, type NamedReference } from "./reference-mentions.ts";
import { referenceBindingError } from "./reference-linking.ts";
import { spokenTextIdentity } from "./narration-workflow.ts";
import type { NarratorVoice } from "./narration.ts";
import { narrationGenerationError } from "./narration.ts";
type ReadyClip = { id: string; narratorVoice?: NarratorVoice | null; description?: string; narrationText?: string | null; technicalPrompt?: string | null; pendingDescription?: string | null; requestedChange?: string | null; continuityStale?: boolean | null; suggestedReferences?: unknown[] | null; referenceIds?: string[] };
export function storyClipBlockReason(clip: ReadyClip, availableReferences?: readonly string[], references?: readonly NamedReference[], projectKind?: string, projectNarrator?: NarratorVoice | null): string | null {
  if (references) {
    const issue = referenceMentionError(clip.pendingDescription ?? clip.description ?? "", references, availableReferences ?? references.map(ref => ref.id));
    if (issue) return issue;
    const binding = referenceBindingError(clip.pendingDescription ?? clip.description ?? "", references, availableReferences ?? references.map(ref => ref.id), clip.referenceIds ?? []);
    if (binding) return binding;
  }
  if (!clip.technicalPrompt?.trim()) return "Compile this clip's prompt before generating.";
  if (clip.pendingDescription?.trim() || clip.requestedChange?.trim()) return "This clip has a pending prompt update.";
  if (clip.continuityStale) return "This clip needs its continuity prompt updated.";
  if (clip.suggestedReferences?.length) return "Resolve this clip's suggested references.";
  if (availableReferences && clip.referenceIds?.some(id => !availableReferences.includes(id))) return "Reference images used by this clip are missing from the project. Restore them in References.";
  const narrationError = narrationGenerationError(projectKind, clip);
  if (narrationError) return narrationError;
  const voice = projectNarrator ?? clip.narratorVoice;
  if (projectKind === "narration" && voice?.engine === "elevenlabs") {
    const audio = clip.narratorVoice?.audio;
    const spoken = [...(clip.technicalPrompt ?? "").matchAll(/<d>([\s\S]*?)<\/d>/gi)].map(match => match[1].replace(/^\s*\[[^\]]+\]\s*/, "").trim()).join(" ");
    if (!audio || audio.voiceId !== voice.elevenVoiceId || spokenTextIdentity(audio.text) !== spokenTextIdentity(spoken))
      return "This clip’s narration is missing or changed. Update narration before generating video.";
  }
  return clip.description !== undefined ? dialogueMismatch(clip.description, clip.technicalPrompt) : null;
}
export function storyReadyPrefix<T extends ReadyClip>(clips: readonly T[], availableReferences?: readonly string[], references?: readonly NamedReference[], projectKind?: string, projectNarrator?: NarratorVoice | null): T[] {
  const ready: T[] = [];
  for (const clip of clips) {
    if (storyClipBlockReason(clip, availableReferences, references, projectKind, projectNarrator)) break;
    ready.push(clip);
  }
  return ready;
}
