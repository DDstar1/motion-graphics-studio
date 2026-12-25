type ContinuityClip = {
  id: string; title: string; continuesPrevious?: boolean;
  technicalPrompt?: string; pendingDescription?: string;
  requestedChange?: string; continuityStale?: boolean;
};

export function directorContinuityPredecessor(clips: readonly ContinuityClip[], clipId: string): number | null {
  const target = clips.findIndex(clip => clip.id === clipId);
  if (target < 1 || clips[target].continuesPrevious === false) return null;
  let start = target;
  while (start > 0 && clips[start].continuesPrevious !== false) start--;
  for (let index = start; index < target; index++) {
    const clip = clips[index];
    if (!clip.technicalPrompt?.trim() || clip.pendingDescription?.trim() || clip.requestedChange?.trim() || clip.continuityStale) {
      return index;
    }
  }
  return null;
}

export function directorContinuityBlock(clips: readonly ContinuityClip[], clipId: string): string | null {
  const index = directorContinuityPredecessor(clips, clipId);
  return index === null ? null : `Update Clip ${index + 1} (${clips[index].title}) first. Its prompt is missing or needs review, and this clip continues from it. You can still save brief edits.`;
}
