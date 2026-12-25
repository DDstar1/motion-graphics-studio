import { nonverbalStoryboardText } from "./clip-dialogue.ts";
import type { DirectorInput } from "./director-contract.ts";

// Completed dialogue is history, not a new performance cue. The target brief
// and full story remain intact so explicit reprises and edits are still possible.
function completedState(text: string, prompt = "") {
  const dialogue = [...prompt.matchAll(/<d>([\s\S]*?)<\/d>/gi)]
    .map(match => match[1].replace(/^\s*\[[^\]]+\]\s*/, "").trim().toLowerCase());
  return text
    .replace(/<d>[\s\S]*?<\/d>/gi, "[completed dialogue]")
    .replace(/“([^”]*)”|"([^"\n]*)"/g, (quote, curly, straight, offset, source) => {
      const words = (curly ?? straight).trim().toLowerCase();
      const before = source.slice(Math.max(0, offset - 100), offset);
      const introducedAsSpeech = /\b(?:says?|said|saying|replies|replied|asks?|asked|whispers?|shouts?|speaks?)\b[^.!?“”"]{0,80}$/i.test(before);
      return dialogue.includes(words) || introducedAsSpeech ? "[completed dialogue]" : quote;
    });
}

export function directorGenerationContext(input: DirectorInput, visualOnly = false): DirectorInput {
  if (visualOnly) {
    input = {
      ...input, project: { ...input.project, story: nonverbalStoryboardText(input.project.story),
        clips: input.project.clips.map(clip => ({
          ...clip, description: nonverbalStoryboardText(clip.description),
          pendingDescription: clip.pendingDescription ? nonverbalStoryboardText(clip.pendingDescription) : undefined,
          technicalPrompt: clip.technicalPrompt ? nonverbalStoryboardText(clip.technicalPrompt) : undefined,
          endState: clip.endState ? nonverbalStoryboardText(clip.endState) : undefined,
        })),
      },
    };
  }
  if (input.action !== "revise") return input;
  const targetIndex = input.project.clips.findIndex(clip => clip.id === input.clipId);
  return {
    ...input,
    project: {
      ...input.project,
      clips: input.project.clips.map((clip, index) => {
        if (index >= targetIndex) return clip;
        // Do not feed old technical transcripts back into a new clip prompt.
        return {
          ...clip,
          technicalPrompt: undefined,
          description: completedState(clip.description, clip.technicalPrompt),
          endState: clip.endState ? completedState(clip.endState, clip.technicalPrompt) : undefined,
          pendingDescription: undefined,
          requestedChange: undefined,
        };
      }),
    },
  };
}
