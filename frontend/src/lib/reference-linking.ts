import { matchProjectReferences, referenceHandle, type NamedReference } from "./reference-mentions.ts";
import type { Project } from "./studio-model.ts";

export const REFERENCE_UPDATE_CHANGE = "Linked reference images are now available. Update the visual prompt and Picture tags to use them, preserving the exact speech and scene action.";

/** Compare against the compiled slots; never silently renumber an existing prompt. */
export function referenceBindingError(brief: string, library: readonly NamedReference[], attached: readonly string[], compiled: readonly string[]) {
  const expected = matchProjectReferences(brief, [...library], [...attached]).referenceIds;
  const missing = expected.filter(id => !compiled.includes(id));
  if (!missing.length) return null;
  const names = missing.map(id => library.find(ref => ref.id === id)).filter((ref): ref is NamedReference => !!ref).map(ref => `@${referenceHandle(ref)}`);
  return `Update this clip’s prompt to include ${names.join(", ")} before generating.`;
}

/** Newly linked images invalidate prompts and their take's motion context,
 * while preserving saved videos and the original compiled Picture ordering. */
export function rebindProjectReferences(project: Project, library: readonly NamedReference[]): Project {
  const named = library.map(ref => project.referenceMentionNames?.[ref.id]
    ? { ...ref, slug: project.referenceMentionNames[ref.id] } : ref);
  let staleTake = false;
  let changed = false;
  const clips = project.clips.map((clip, index) => {
    if (index === 0 || clip.continuesPrevious === false) staleTake = false;
    const brief = clip.pendingDescription ?? clip.description;
    const matched = matchProjectReferences(brief, named, project.referenceIds);
    const missing = matched.referenceIds.some(id => !clip.referenceIds.includes(id));
    if (missing) staleTake = true;
    if (!staleTake) return clip;
    const next = { ...clip, continuityStale: true, status: "draft" as const,
      ...(missing ? { pendingDescription: brief,
        requestedChange: clip.requestedChange?.trim() || REFERENCE_UPDATE_CHANGE } : {}),
    };
    if (JSON.stringify(next) === JSON.stringify(clip)) return clip;
    changed = true;
    return next;
  });
  return changed ? { ...project, clips, updatedAt: new Date().toISOString() } : project;
}
