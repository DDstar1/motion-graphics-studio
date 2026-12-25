import { spokenTextIdentity } from "./narration-workflow.ts";
import { alignApprovedNarrationBrief, assignsSpeech, BRIEF_SPEECH_MESSAGE, dialogueMismatch, hasUnscriptedVoiceCue, nonverbalStoryboardText, SILENT_SCENE_AUDIO, spokenLines, visualOnlyRevision, visualOnlyStory, withoutVoiceCues } from "./clip-dialogue.ts";
import { matchProjectReferences, referenceMentionError, referenceMentionParts } from "./reference-mentions.ts";
import { dialogueSpeakerIds, withDialogueSpeakers } from "./dialogue-speakers.ts";
import { withReferenceImageStyle } from "./visual-directions.ts";
import { directorContinuityBlock } from "./director-continuity.ts";
import { narrationGenerationError } from "./narration.ts";
import { z } from "zod";
import { syllable } from "syllable";

const text = z.string().trim().min(1).max(30000);
const id = z.string().min(1).max(120);
const clipDuration = z.union([z.literal(10), z.literal(13), z.literal(15)]);
const syllablesPerSecond = 4;
const dialogueBufferSeconds = 2;
const maxStoryDuration = 13;
export const maxStorySyllables = (maxStoryDuration - dialogueBufferSeconds) * syllablesPerSecond;

export class StoryDialogueBudgetError extends Error {}
export class UnscriptedVoiceError extends Error {
  constructor(message = "The Director added voice cues to a scene with no assigned dialogue. Your source is preserved.") { super(message); }
}


export function storyDialogueSyllables(prompt: string) {
  return syllablesInSpeech(spokenLines(prompt).join(" "));
}

function syllablesInSpeech(text: string) {
  const dialogue = text.replace(/\[[^\]]*\]/g, "");
  // The English estimator ignores digits; reserve time for their spoken form.
  return syllable(dialogue) + [...dialogue.matchAll(/[0-9]+/g)]
    .reduce((total, [digits]) => total + digits.length * 2, 0);
}

function storyDuration(prompt: string, requested: number) {
  const estimate = storyDialogueSyllables(prompt);
  if (estimate > maxStorySyllables)
    throw new StoryDialogueBudgetError(`The dialogue is estimated at ${estimate} syllables. Split it at a natural break so each 13-second clip has at most ${maxStorySyllables} syllables.`);
  const needed = estimate / syllablesPerSecond + dialogueBufferSeconds;
  return requested >= 13 || needed > 10 ? 13 : 10;
}
export const suggestedReferenceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(2400),
  category: z.enum(["Character", "Location", "Object"]).optional(),
  // "upload" asks the creator for a real screenshot or photo (their website,
  // app or product) instead of generating one, which would be invented.
  source: z.enum(["generate", "upload"]).optional(),
}).strict();
export const generatedClipSchema = z
  .object({
    title: text.max(160),
    description: text.max(6000),
    duration: clipDuration,
    referenceIds: z.array(id).max(9),
    suggestedReferences: z.array(suggestedReferenceSchema).max(4).optional(),
    mode: z.enum(["T2VA", "Ref2VA"]),
    technicalPrompt: text,
    endState: text.max(4000),
    // False cuts to this clip instead of continuing the previous one.
    continuesPrevious: z.boolean(),
  })
  .strict();
export type GeneratedClip = z.infer<typeof generatedClipSchema> & { narrationAudio?: import("./narration-workflow").NarrationAudio };
export const directorOutputSchema = z
  .object({ clips: z.array(generatedClipSchema).min(1).max(60) })
  .strict();
const categorizedClipSchema = generatedClipSchema.extend({
  suggestedReferences: z.array(suggestedReferenceSchema.required({ category: true, source: true })).max(4),
});
export const directorResponseSchema = z.object({
  clips: z.array(categorizedClipSchema).min(1).max(60),
}).strict();

export function directorResponseSchemaForReferences(referenceIds: string[]) {
  const allowed = [...new Set(referenceIds)];
  const references = allowed.length
    ? z.array(z.enum(allowed as [string, ...string[]])).max(Math.min(9, allowed.length))
    : z.array(id).max(0);
  return directorResponseSchema.extend({
    clips: z.array(categorizedClipSchema
      .extend({ referenceIds: references })).min(1).max(60),
  });
}
// Saved suggestions also carry Weavemotion's own image progress. Drop any field
// the Director does not use instead of refusing the whole project.
const savedSuggestionSchema = suggestedReferenceSchema.strip();
const inputClip = z.object({
  narrationText: z.string().max(6000).optional(),
  id,
  title: z.string().max(160),
  description: z.string().max(6000),
  duration: clipDuration,
  referenceIds: z.array(id).max(9),
  suggestedReferences: z.array(savedSuggestionSchema).max(4).optional(),
  status: z.enum(["draft", "ready", "validated"]),
  continuesPrevious: z.boolean().optional(),
  technicalPrompt: z.string().max(30000).optional(),
  endState: z.string().max(4000).optional(),
  pendingDescription: z.string().max(6000).optional(),
  requestedChange: z.string().max(4000).optional(),
  continuityStale: z.boolean().optional(),
});
export const directorInputSchema = z.object({
  action: z.enum(["plan", "revise"]),
  clipId: id.optional(),
  project: z.object({
    kind: z.enum(["scene", "idea", "narration"]).optional(),
    narrationBeats: z.array(z.object({ text: z.string().max(5000), sourceOffset: z.number().nonnegative(), duration: z.number().positive().max(10) })).max(60).optional(),
    id,
    title: text.max(160),
    story: z.string().trim().min(1).max(50000),
    style: text.max(200),
    ratio: z.enum(["16:9", "9:16", "1:1"]),
    quality: z.enum(["draft", "standard", "high"]).optional(),
    referenceIds: z.array(id).max(9),
    clips: z.array(inputClip).max(60),
  }),
  references: z
    .array(
      z.object({
        id,
        name: text.max(160),
        slug: z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/).max(160).optional(),
        description: z.string().max(4000),
        url: z.url().max(2000),
      }),
    )
    .max(9),
});
export type DirectorInput = z.infer<typeof directorInputSchema>;

const REF_ONLY_SECTIONS = ["subject_definitions", "summary", "retention_analysis"];
const H3_SECTION = /^\s*(subject_definitions|summary|retention_analysis|detailed_description|integrated_multimodal_description|overall_soundscape|non_diegetic_music)\s*:/;

/**
 * The Director occasionally labels a clip's prompt style inconsistently with its
 * images (a symbolic scene written as an image-reference prompt with no images,
 * or a text-only prompt that still lists images). When no prompt text points at a
 * picture, the clip is plainly text-only, so convert it instead of failing the plan.
 */
/**
 * The Director sometimes writes "<Subject 2> is Grace from <Picture 2>" but forgets
 * to attach that image. Fill the missing slots only when every line naming a label
 * matches exactly one project reference, and never reorder images it did attach.
 */
export function resolvePictureLabels(clip: { mode: "T2VA" | "Ref2VA"; referenceIds: string[]; technicalPrompt: string },
  references: readonly { id: string; name: string; slug?: string }[]) {
  const labels = [...clip.technicalPrompt.matchAll(/<Picture (\d+)>/gi)].map(match => Number(match[1]));
  const highest = Math.max(0, ...labels);
  if (highest <= clip.referenceIds.length || highest > 9) return;
  const words = (value: string) => value.toLowerCase().replace(/^@/, "").replace(/_\d+$/, "").replace(/[_-]+/g, " ").trim();
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const lines = clip.technicalPrompt.split("\n");
  const resolved: string[] = [];
  for (let label = 1; label <= highest; label++) {
    const context = lines.filter(line => new RegExp(`<Picture ${label}>(?!\\d)`, "i").test(line))
      .join(" ").replace(/<(?:Picture|Subject) \d+>/gi, " ");
    const found = references.filter(reference => [reference.name, reference.slug ?? ""].map(words).filter(Boolean)
      .some(name => new RegExp(`(^|[^a-z0-9])@?${escape(name)}([^a-z0-9]|$)`, "i").test(context)));
    if (found.length !== 1) return;
    resolved.push(found[0].id);
  }
  if (new Set(resolved).size !== resolved.length || clip.referenceIds.some((id, index) => resolved[index] !== id)) return;
  clip.referenceIds = resolved;
  clip.mode = "Ref2VA";
}

/**
 * Weavemotion attaches images only. The Director sometimes names the narrator's
 * voice "<Audio 1>" or a clip "<Video 1>"; describe them in words instead.
 */
export function withoutMediaLabels(prompt: string) {
  return prompt.replace(/<Audio \d+>/gi, "the narration audio").replace(/<Video \d+>/gi, "the scene");
}

export function reconcilePromptMode(clip: { mode: "T2VA" | "Ref2VA"; referenceIds: string[]; technicalPrompt: string }) {
  if (/<Picture \d+>/i.test(clip.technicalPrompt)) return;
  if (clip.mode === "T2VA" && clip.referenceIds.length) clip.referenceIds = [];
  const textOnly = clip.mode === "T2VA" || !clip.referenceIds.length;
  if (!textOnly || sectionHeading("integrated_multimodal_description").test(clip.technicalPrompt)) {
    if (textOnly) clip.mode = "T2VA";
    return;
  }
  // Text-only clip written with the image-reference layout: keep the scene and
  // sound blocks, drop the identity blocks that only make sense with images.
  const blocks: { name: string | null; lines: string[] }[] = [{ name: null, lines: [] }];
  for (const line of clip.technicalPrompt.split("\n")) {
    const heading = line.match(H3_SECTION);
    if (heading) blocks.push({ name: heading[1], lines: [line] });
    else blocks[blocks.length - 1].lines.push(line);
  }
  if (blocks.filter(block => block.name === "detailed_description").length !== 1) return;
  clip.technicalPrompt = blocks.filter(block => !REF_ONLY_SECTIONS.includes(block.name ?? ""))
    .map(block => block.name === "detailed_description"
      ? block.lines.join("\n").replace(/^(\s*)detailed_description(\s*:)/, "$1integrated_multimodal_description$2")
      : block.lines.join("\n"))
    .join("\n").trim();
  clip.mode = "T2VA";
}

function sectionHeading(section: string) {
  // H3 labels are line-based. Models occasionally indent a label even though
  // the block itself is otherwise complete, so accept harmless whitespace and
  // normalize it when the blocks are put back into their required order.
  return new RegExp(`^\\s*${section}\\s*:`, "m");
}

export function checkDirectorInput(input: DirectorInput) {
  const ids = input.references.map((r) => r.id);
  if (
    new Set(ids).size !== ids.length ||
    new Set(input.project.referenceIds).size !==
      input.project.referenceIds.length
  )
    throw new Error("Reference IDs must be unique.");
  if (
    input.project.referenceIds.some((id) => !ids.includes(id)) ||
    ids.some((id) => !input.project.referenceIds.includes(id))
  )
    throw new Error(
      "Some project references are unavailable. Reload your library.",
    );
  if (
    input.project.clips.some((c) =>
      c.referenceIds.some((id) => !ids.includes(id)),
    )
  )
    throw new Error("A clip contains an unavailable reference.");
  if (input.action === "plan" && input.project.clips.length && input.project.kind !== "narration")
    throw new Error(
      "This project already has clips. Revise them individually or start a new project.",
    );
  if (input.action === "revise") {
    const clip = input.project.clips.find((c) => c.id === input.clipId);
    if (!clip) throw new Error("Clip not found.");
    const blocked = directorContinuityBlock(input.project.clips, clip.id);
    if (blocked) throw new Error(blocked);
    if (!clip.pendingDescription?.trim() && !clip.description.trim())
      throw new Error("Describe this clip first.");
    const referenceError = referenceMentionError(clip.pendingDescription ?? clip.description, input.references, input.project.referenceIds);
    if (referenceError) throw new Error(referenceError);
  }
}

/**
 * A project may link at most nine images. New plans aim for about seven in
 * total, attached references plus distinct suggested images, leaving headroom.
 */
export const PLANNED_REFERENCE_BUDGET = 7;

/**
 * Keep at most `budget - attachedCount` distinct suggestions across a plan,
 * preferring the subjects on screen in the most clips (then the earliest).
 * Dropped subjects stay described in words; any @mention of them becomes the
 * plain name, so no unresolved handle is left behind.
 */
export function capSuggestedReferences(
  clips: Array<{ description: string; technicalPrompt: string; suggestedReferences?: { name: string }[] }>,
  attachedCount: number,
  budget = PLANNED_REFERENCE_BUDGET,
) {
  const allowed = Math.max(0, budget - attachedCount);
  const usage = new Map<string, { name: string; clips: number; first: number }>();
  clips.forEach((clip, index) => {
    for (const suggestion of clip.suggestedReferences ?? []) {
      const key = suggestion.name.toLowerCase();
      const entry = usage.get(key) ?? { name: suggestion.name, clips: 0, first: index };
      entry.clips += 1;
      usage.set(key, entry);
    }
  });
  if (usage.size <= allowed) return [];
  const kept = new Set([...usage.entries()]
    .sort(([, a], [, b]) => b.clips - a.clips || a.first - b.first)
    .slice(0, allowed).map(([key]) => key));
  const dropped = [...usage.entries()].filter(([key]) => !kept.has(key)).map(([, entry]) => entry.name);
  const plain = (text: string) => dropped.reduce((value, name) =>
    value.split(`@${name}`).join(name), text);
  for (const clip of clips) {
    clip.suggestedReferences = clip.suggestedReferences?.filter(s => kept.has(s.name.toLowerCase()));
    clip.description = plain(clip.description);
    clip.technicalPrompt = plain(clip.technicalPrompt);
  }
  return dropped;
}

export function splitStorySpeech(prompt: string) {
  const parts: { text: string; tagPrefix: string; sourceIndex: number; openTag: string; closeTag: string }[][] = [];
  let current: typeof parts[number] = [];
  const flush = () => {
    if (current.length) parts.push(current);
    current = [];
  };
  const fits = (next: string) =>
    syllablesInSpeech([...current.map(line => line.text), next].join(" ")) <= maxStorySyllables;
  let sourceIndex = -1;
  for (const match of prompt.matchAll(/(<(d|n)(?:\s[^>]*)?>)([\s\S]*?)<\/\2>/gi)) {
    sourceIndex++;
    const [, openTag, tag, tagged] = match;
    const source = { sourceIndex, openTag, closeTag: `</${tag}>` };
    const [, tagPrefix, speech] = tagged.trim().match(/^((?:\[[^\]]+\]\s*)*)([\s\S]*)$/)!;
    if (!speech) continue;
    if (syllablesInSpeech(speech) <= maxStorySyllables) {
      if (!fits(speech)) flush();
      current.push({ text: speech, tagPrefix, ...source });
      continue;
    }
    flush();
    const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(speech);
    for (const { segment } of sentences) {
      const sentence = segment.trim();
      if (syllablesInSpeech(sentence) <= maxStorySyllables) {
        if (current.length && !fits(sentence)) flush();
        if (current.length) current[0].text += " " + sentence;
        else current.push({ text: sentence, tagPrefix, ...source });
        continue;
      }
      for (const word of sentence.split(/\s+/)) {
        if (!fits(word)) flush();
        if (current.length) current[0].text += " " + word;
        else current.push({ text: word, tagPrefix, ...source });
      }
    }
    flush();
  }
  flush();
  return parts;
}

/** Keep valid draft clips in place and accept only complete, exact-word splits. */
export function mergeStoryDialogueRepairs(
  clips: GeneratedClip[],
  repairs: { index: number; clips: GeneratedClip[] }[],
) {
  const replacements = new Map(repairs.map(repair => [repair.index, repair.clips]));
  const overflow = clips.flatMap((clip, index) =>
    storyDialogueSyllables(clip.technicalPrompt) > maxStorySyllables ? [index] : []);
  if (repairs.length !== overflow.length || !overflow.every(index => replacements.has(index)))
    throw new Error("The timing repair did not cover every over-budget clip.");
  return clips.flatMap((original, index) => {
    const parts = replacements.get(index);
    if (!parts) return [original];
    const speech = (group: GeneratedClip[]) => group.flatMap(clip => spokenLines(clip.technicalPrompt)).join(" ").replace(/\s+/g, " ");
    if (parts.length < 2 || speech(parts) !== speech([original]) ||
        parts.some(clip => !spokenLines(clip.technicalPrompt).length ||
          storyDialogueSyllables(clip.technicalPrompt) > maxStorySyllables ||
          dialogueMismatch(clip.description, clip.technicalPrompt)))
      throw new Error("The timing repair could not preserve the exact dialogue within the clip budget.");
    return parts.map((clip, part) => ({
      ...clip,
      ...(part === 0 ? { continuesPrevious: original.continuesPrevious } : {}),
      ...(part === parts.length - 1 ? { endState: original.endState } : {}),
    }));
  });
}

export function directorVisualOnly(input: DirectorInput) {
  if (input.project.kind === "narration") return false;
  if (input.action === "plan") return visualOnlyStory(input.project.story);
  const target = input.project.clips.find(clip => clip.id === input.clipId);
  return Boolean(target && visualOnlyRevision(input.project.story, target.pendingDescription ?? target.description,
    target.requestedChange ?? "", target.technicalPrompt ?? ""));
}

/** `softenVoiceCues` is for output that was already retried once: a visual-only
 * clip is then cleaned up instead of failing the update. */
export function parseDirectorOutput(raw: string, input: DirectorInput, { softenVoiceCues = false } = {}) {
  const result = directorOutputSchema.parse(JSON.parse(raw));
  if (input.action === "plan") capSuggestedReferences(result.clips, input.project.referenceIds.length);
  const target = input.action === "revise" ? input.project.clips.find(clip => clip.id === input.clipId) : undefined;
  const splitRevision = Boolean(target && result.clips.length > 1);
  const visualOnly = directorVisualOnly(input);
  if (input.action === "revise" && result.clips.length > 3)
    throw new Error("A clip can be split into at most three proposed clips.");
  if (!visualOnly && splitRevision && target?.technicalPrompt && !target.pendingDescription?.trim() && !target.requestedChange?.trim() &&
      !dialogueMismatch(target.description, target.technicalPrompt) &&
      spokenTextIdentity(spokenLines(target.technicalPrompt).join(" ")) !==
        spokenTextIdentity(result.clips.flatMap(clip => spokenLines(clip.technicalPrompt)).join(" ")))
    throw new Error("A proposed split must preserve the existing dialogue in order. Your brief is preserved; please retry.");
  if (input.action === "plan" && input.project.kind === "narration" && input.project.narrationBeats?.length &&
      (result.clips.length !== input.project.narrationBeats.length || result.clips.some((clip, index) =>
        spokenTextIdentity(spokenLines(clip.technicalPrompt).join(" ")) !== spokenTextIdentity(input.project.narrationBeats![index].text))))
    throw new Error("The Director changed the narrator's words or their approved audio sections.");
  for (const clip of result.clips) {
    const narrationError = narrationGenerationError(input.project.kind, clip);
    if (narrationError) throw new Error(narrationError);
    if (clip.referenceIds.some(id => !input.project.referenceIds.includes(id)))
      throw new Error("The model returned an unknown or duplicate reference.");
    // Repeating the same owned image adds no identity information. Remove the
    // redundant slots while preserving every Picture label's original image.
    const originalIds = clip.referenceIds;
    const uniqueIds = [...new Set(originalIds)];
    if (uniqueIds.length !== originalIds.length) {
      clip.technicalPrompt = clip.technicalPrompt.replace(/<Picture (\d+)>/g, (label, number) => {
        const id = originalIds[Number(number) - 1];
        return id ? `<Picture ${uniqueIds.indexOf(id) + 1}>` : label;
      });
      clip.referenceIds = uniqueIds;
    }
    // Everyone who speaks needs their reference attached: it carries their
    // voice, and an unattached speaker gets a voice H3 makes up.
    // Text-only prompts have no reference sections; the Director rule covers them.
    if (clip.mode === "Ref2VA") clip.referenceIds = withDialogueSpeakers(clip.referenceIds,
      dialogueSpeakerIds(clip.technicalPrompt, input.references, input.project.referenceIds, clip.referenceIds));
    // Restore inline soundscape headings without touching exact spoken words.
    clip.technicalPrompt = clip.technicalPrompt.split(/(<d>[\s\S]*?<\/d>)/gi)
      .map(part => /^<d>/i.test(part) ? part : part.replace(/[^\S\n]+(overall_soundscape|non_diegetic_music)\s*:/gi, "\n\n$1:"))
      .join("");
    const beat = input.action === "plan" && input.project.kind === "narration"
      ? input.project.narrationBeats?.[result.clips.indexOf(clip)] : undefined;
    if (beat && spokenTextIdentity(spokenLines(clip.technicalPrompt).join(" ")) === spokenTextIdentity(beat.text))
      clip.description = alignApprovedNarrationBrief(clip.description, clip.technicalPrompt, beat.text);
    if (input.project.kind === "narration" || splitRevision) {
      const mismatch = dialogueMismatch(clip.description, clip.technicalPrompt);
      if (mismatch) throw new Error(mismatch);
    }
    if (input.action === "revise" && input.project.kind === "narration" && target &&
      spokenTextIdentity(spokenLines(target.technicalPrompt ?? "").join(" ")) !== spokenTextIdentity(spokenLines(clip.technicalPrompt).join(" ")))
      throw new Error("Change narration in Story, then recreate the clip plan + narration. Visual edits must preserve the spoken words.");
    if (input.project.kind === "narration") {
      if (input.action === "plan" && clip.duration === 13)
        throw new Error("Narration plans use the existing 10- or 15-second durations.");
      if (input.action === "revise" && target && clip.duration !== target.duration)
        throw new Error("The Director changed the selected clip duration. Your brief is preserved; please retry.");
    } else {
      if (visualOnly) {
        if (!spokenLines(clip.technicalPrompt).length) {
          clip.description = nonverbalStoryboardText(clip.description);
          clip.technicalPrompt = nonverbalStoryboardText(clip.technicalPrompt);
          clip.endState = nonverbalStoryboardText(clip.endState);
        }
        if (softenVoiceCues) {
          clip.description = withoutVoiceCues(clip.description);
          clip.technicalPrompt = withoutVoiceCues(clip.technicalPrompt);
          clip.endState = withoutVoiceCues(clip.endState);
        }
        if ([clip.description, clip.technicalPrompt, clip.endState].some(hasUnscriptedVoiceCue))
          throw new UnscriptedVoiceError(dialogueMismatch(clip.description, clip.technicalPrompt) ?? undefined);
      }
      clip.duration = storyDuration(clip.technicalPrompt, target && !splitRevision ? target.duration : clip.duration);
    }
    if (input.action === "revise" && target && !visualOnly && !target.requestedChange?.trim() && !splitRevision) {
      const sourceMismatch = dialogueMismatch(target.pendingDescription ?? target.description, clip.technicalPrompt);
      if (sourceMismatch === BRIEF_SPEECH_MESSAGE) throw new Error(sourceMismatch);
    }
    // Only speech the clip did not already have counts as "added"; keeping a
    // clip's existing narration or dialogue during a visual revision is not.
    if (input.action === "revise" && target && spokenLines(clip.technicalPrompt).length &&
        !spokenLines(target.technicalPrompt ?? "").length &&
        !assignsSpeech(target.pendingDescription ?? target.description) && !assignsSpeech(target.requestedChange ?? ""))
      throw new Error("The Director added speech to a scene with no assigned dialogue. Your brief is preserved; please retry.");
    if (input.action === "revise") {
      const saved = target?.suggestedReferences ?? [];
      if (splitRevision) {
        const mentions = referenceMentionParts(clip.description, saved.map(reference => ({ ...reference, id: reference.name })));
        const visible = new Set(mentions.flatMap(part => part.reference ? [part.reference.id] : []));
        clip.suggestedReferences = saved.filter(reference => visible.has(reference.name));
      } else clip.suggestedReferences = saved;
    }
    for (const reference of clip.suggestedReferences ?? []) {
      // An upload request is an instruction to the creator, not an image prompt.
      if (reference.source !== "upload") reference.description = withReferenceImageStyle(reference.description, input.project.style, input.project.ratio);
      if (reference.description.length > 2400) throw new Error("A reference image description is too long. Please retry.");
    }
    const suggestedNames = (clip.suggestedReferences ?? []).map((r) => r.name.toLowerCase());
    if (new Set(suggestedNames).size !== suggestedNames.length)
      throw new Error("The model returned duplicate reference suggestions.");
    if (
      new Set(clip.referenceIds).size !== clip.referenceIds.length ||
      clip.referenceIds.some((id) => !input.project.referenceIds.includes(id))
    )
      throw new Error("The model returned an unknown or duplicate reference.");
    const matched = matchProjectReferences(clip.description, input.references, input.project.referenceIds);
    clip.description = matched.description;
    // Preserve Picture identity when restoring the canonical mention order.
    if (matched.referenceIds.length === clip.referenceIds.length &&
        matched.referenceIds.every(id => clip.referenceIds.includes(id))) {
      const previousIds = clip.referenceIds;
      clip.technicalPrompt = clip.technicalPrompt.replace(/<Picture (\d+)>/g, (label, number) => {
        const id = previousIds[Number(number) - 1];
        const index = matched.referenceIds.indexOf(id);
        return index >= 0 ? `<Picture ${index + 1}>` : label;
      });
      clip.referenceIds = matched.referenceIds;
    }
    resolvePictureLabels(clip, input.references.filter(reference => input.project.referenceIds.includes(reference.id)));
    reconcilePromptMode(clip);
    if (clip.referenceIds.length > 0 !== (clip.mode === "Ref2VA"))
      throw new Error("Prompt mode does not match references.");
    // Some responses mix the text-only description label into an otherwise
    // complete reference-mode prompt. Only rename this unambiguous single
    // block; missing identity sections or multiple description blocks still fail.
    if (clip.mode === "Ref2VA" && !sectionHeading("detailed_description").test(clip.technicalPrompt) &&
        ["subject_definitions", "summary", "retention_analysis"].every(section => sectionHeading(section).test(clip.technicalPrompt)) &&
        [...clip.technicalPrompt.matchAll(/^\s*integrated_multimodal_description\s*:/gm)].length === 1) {
      clip.technicalPrompt = clip.technicalPrompt.replace(/^\s*integrated_multimodal_description\s*:/m, "detailed_description:");
    }
    // The model occasionally uses a variant name for subject_definitions.
    // Rename the first unambiguous match so the section-order check can proceed.
    if (clip.mode === "Ref2VA" && !sectionHeading("subject_definitions").test(clip.technicalPrompt)) {
      const variants = ["character_definitions", "identity_definitions", "character_identity", "subjects"];
      for (const variant of variants) {
        if (sectionHeading(variant).test(clip.technicalPrompt)) {
          clip.technicalPrompt = clip.technicalPrompt.replace(sectionHeading(variant), "subject_definitions:");
          break;
        }
      }
    }
    const sections =
      clip.mode === "Ref2VA"
        ? [
            "subject_definitions",
            "summary",
            "retention_analysis",
            "detailed_description",
            "overall_soundscape",
            "non_diegetic_music",
          ]
        : [
            "integrated_multimodal_description",
            "overall_soundscape",
            "non_diegetic_music",
          ];
    // Sound sections are sometimes omitted. Inject defaults rather than failing.
    // overall_soundscape must never be N/A — a missing section gets a neutral ambient
    // fallback so H3 still generates audio. non_diegetic_music defaults to N/A (no score).
    const soundFallbacks: Record<string, string> = {
      overall_soundscape: "Natural ambient room tone and environmental sounds continue throughout.",
      non_diegetic_music: "N/A",
    };
    for (const [section, fallback] of Object.entries(soundFallbacks)) {
      if (!sectionHeading(section).test(clip.technicalPrompt))
        clip.technicalPrompt += `\n\n${section}:\n${fallback}`;
    }
    // Ref2VA prompts require a summary between the subject definitions and
    // retention analysis. Some otherwise complete Director responses omit it;
    // recover it from the readable clip brief instead of rejecting the whole
    // plan. Collapse whitespace so a brief containing line breaks cannot
    // accidentally introduce another H3 heading into this fallback block.
    if (clip.mode === "Ref2VA" && !sectionHeading("summary").test(clip.technicalPrompt)) {
      const summary = clip.description.replace(/\s+/g, " ").trim().slice(0, 1200) ||
        "The scene unfolds as described in the clip brief.";
      clip.technicalPrompt += `\n\nsummary:\n${summary}`;
    }
    // The director occasionally writes every valid H3 block but swaps their
    // order. The blocks are self-contained, so restoring the documented order
    // is safe and avoids discarding an otherwise usable creative response.
    const matches = sections.map((section) => ({
      section,
      match: sectionHeading(section).exec(clip.technicalPrompt),
    }));
    if (matches.every(({ match }) => match)) {
      const orderedBySource = [...matches].sort(
        (a, b) => a.match!.index - b.match!.index,
      );
      const blocks = new Map(
        orderedBySource.map(({ section, match }, index) => [
          section,
          clip.technicalPrompt
            .slice(match!.index, orderedBySource[index + 1]?.match!.index)
            .trim(),
        ]),
      );
      clip.technicalPrompt = sections.map((section) => blocks.get(section)).join("\n\n");
    }
    let previous = -1;
    for (const section of sections) {
      const match = sectionHeading(section).exec(clip.technicalPrompt);
      if (!match || match.index <= previous)
        throw new Error(`The model returned an invalid H3 section order (missing or misplaced: ${section}).`);
      previous = match.index;
    }
    if (visualOnly && !clip.technicalPrompt.includes(SILENT_SCENE_AUDIO))
      clip.technicalPrompt = clip.technicalPrompt.replace(/\s*(^non_diegetic_music\s*:)/m, ` ${SILENT_SCENE_AUDIO}\n\n$1`);
    for (const match of clip.technicalPrompt.matchAll(/<Picture (\d+)>/g)) {
      if (+match[1] < 1 || +match[1] > clip.referenceIds.length)
        throw new Error("The prompt points to an unassigned picture.");
    }
    clip.technicalPrompt = withoutMediaLabels(clip.technicalPrompt);
    if (/<(?:Video|Audio) \d+>/.test(clip.technicalPrompt))
      throw new Error("Only image references are supported.");
    // A clip may carry project references its scene does not feature, and
    // revise is told to preserve the existing selection, so requiring every
    // assigned image to appear made such clips impossible to revise. The
    // bounds check above still rejects a <Picture N> with no reference behind it.
  }
  return result;
}
