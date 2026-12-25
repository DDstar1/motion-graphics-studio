import type { Clip } from "./studio-model.ts";
import { dialogueMismatch } from "./clip-dialogue.ts";

/** One readiness state drives the status note and the next action. */
export function clipPromptState(clip: Clip, busy: boolean, error?: string) {
  if (busy) return {
    needsUpdate: true, label: "Updating prompt…",
    message: "Updating the prompt with your scene brief, references and changes. You can generate once it finishes.",
  };
  if (error) return {
    needsUpdate: true, label: "Retry prompt update",
    message: "The prompt update could not finish. Review the error and retry when you’re ready.",
  };
  if (!clip.technicalPrompt?.trim()) return {
    needsUpdate: true, label: "Create prompt",
    message: "Create this clip’s prompt from its scene brief and references before generating.",
  };
  if (clip.pendingDescription?.trim() || clip.requestedChange?.trim()) return {
    needsUpdate: true, label: "Update prompt",
    message: "Your changes are saved. Choose Update prompt to apply them before generating.",
  };
  if (clip.continuityStale) return {
    needsUpdate: true, label: "Update prompt",
    message: "This clip’s continuity has changed. Update its prompt before generating.",
  };
  if (dialogueMismatch(clip.description, clip.technicalPrompt)) return {
    needsUpdate: true, label: "Update prompt",
    message: "Update the prompt so it matches the speech in your scene brief before generating.",
  };
  return {
    needsUpdate: false, label: "Update prompt",
    message: `Prompt ready · revision ${clip.revision ?? 1}`,
  };
}

/** Include dirty prompts even when their older video remains available. */
export function clipsNeedingPrompt<T extends Clip>(clips: readonly T[]): T[] {
  return clips.filter((clip) => clipPromptState(clip, false).needsUpdate);
}
