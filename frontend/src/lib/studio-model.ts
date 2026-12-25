import { matchProjectReferences } from "./reference-mentions.ts";
import { referenceHandle } from "./reference-mentions.ts";
import type { GeneratedClip } from "./director-contract.ts";
import type { ReferenceSuggestion } from "./reference-suggestions.ts";
import { MATCH_REFERENCES } from "./visual-directions.ts";

export type ReferenceImage = {
  id: string;
  name: string;
  slug?: string;
  description: string;
  url: string;
  /** Private R2 source used by the browser only through the authenticated media proxy. */
  storagePath?: string;
  category: "Character" | "Location" | "Object";
  /** A private, licensed voice sample used as MiniMax H3 audio conditioning. */
  voiceStoragePath?: string;
  /** A platform voice selected from Weavemotion's managed voice catalogue. */
  platformVoiceId?: string;
  platformVoiceName?: string;
  /** A private generated voice owned by this creator. */
  userVoiceId?: string;
  userVoiceName?: string;
  sample?: boolean;
  /** Account-owned showcase copy or an owner-managed example source. */
  example?: boolean;
  /** Only owner source projects can be published to new accounts. */
  examplePublished?: boolean;
};

/**
 * A clip's visual references are declared in its readable description. Keep
 * the returned order identical to the mentions, since it also defines the
 * <Picture N> order used by the compiled H3 prompt.
 */
export function referenceIdsFromDescription(
  description: string,
  references: ReferenceImage[],
  projectReferenceIds: string[],
) {
  return matchProjectReferences(description, references, projectReferenceIds).referenceIds;
}

export type Soundtrack = "minimax" | "elevenlabs";

export type Clip = {
  soundtrackOverride?: Soundtrack;
  subtitlesOverride?: boolean;
  narrationText?: string;
  narratorVoice?: import("./narration").NarratorVoice | null;
  suggestedReferences?: ReferenceSuggestion[];
  id: string;
  title: string;
  description: string;
  duration: number;
  /** Render resolution is a clip setting, inherited by continued clips. */
  quality?: "draft" | "standard" | "high";
  /** Model precision is fixed for one continued take so its motion context stays compatible. */
  renderProfile?: RenderProfile;
  generationSpeed?: "slow" | "fast";
  referenceIds: string[];
  status: "draft" | "ready" | "validated";
  image: string;
  videoUrl?: string;
  videoStoragePath?: string;
  videoEdit?: import("./video-edits").VideoEdit;
  videoAssetId?: string;
  requestedChange?: string;
  pendingDescription?: string;
  technicalPrompt?: string;
  voiceMode?: import("./voice-mode").VoiceMode | null;
  mode?: "T2VA" | "Ref2VA";
  endState?: string;
  // False starts a new chain: the clip is generated with no motion context, so
  // the sequence cuts to it instead of morphing into it. The first clip always
  // starts one. Absent means "continues", which is how every project behaved
  // before chains existed.
  continuesPrevious?: boolean;
  continuityStale?: boolean;
  revision?: number;
  responseId?: string;
  promptHistory?: {
    description: string;
    technicalPrompt: string;
    referenceIds: string[];
    duration: number;
    endState?: string;
    savedAt: string;
  }[];
};

export type RenderProfile = "standard" | "enhanced";

export type Project = {
  /** Local-only draft shown in Story before the first clip plan is created. */
  draftOnly?: boolean;
  kind?: "scene" | "idea" | "narration" | "motion_graphics" | "book_scene" | "ai_edit" | "video_enhance" | "describe";
  defaultNarratorVoice?: import("./narration").NarratorVoice | null;
  id: string;
  title: string;
  story: string;
  ratio: "16:9" | "9:16" | "1:1";
  quality?: "draft" | "standard" | "high";
  defaultSubtitles?: boolean;
  defaultSoundtrack?: Soundtrack;
  /** Draw "Clip N" in the top-right corner of merged videos. Default on. */
  mergeClipNumbers?: boolean;
  playbackSubtitles?: boolean;
  generationSpeed?: "slow" | "fast";
  samplingPreset?: "baseline" | "ref2va-16step" | "ref2va-turbo-8step";
  motionAdapter?: "none" | "natural";
  firstRenderStartedAt?: string;
  style: string;
  image: string;
  referenceIds: string[];
  /** Maps reference_image_id → mention_name for per-project slug overrides. */
  referenceMentionNames?: Record<string, string>;
  clips: Clip[];
  updatedAt: string;
  sample?: boolean;
  /** Account-owned showcase copy or an owner-managed example source. */
  example?: boolean;
  /** Only owner source projects can be published to new accounts. */
  examplePublished?: boolean;
  /** Investor demo: all generation calls are faked with pre-existing data. */
  demo?: boolean;
};
export const FOREST =
  "https://images.unsplash.com/photo-1448375240586-882707db888b?auto=format&fit=crop&w=1600&q=85";
export const PATH =
  "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1100&q=85";
export const MOUNTAIN =
  "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=1000&q=85";
export const sampleReferences: ReferenceImage[] = [
  {
    id: "ref-elena",
    name: "Elena",
    category: "Character",
    description:
      "Our protagonist. Curious, quietly determined, and drawn to the unknown.",
    url: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=600&q=85",
    sample: true,
  },
  {
    id: "ref-forest",
    name: "WhisperingForest",
    category: "Location",
    description:
      "An ancient evergreen forest. Tall trees, soft mist, and scattered morning light.",
    url: FOREST,
    sample: true,
  },
  {
    id: "ref-book",
    name: "OldJournal",
    category: "Object",
    description: "A worn journal that holds the clues to a forgotten story.",
    url: "https://images.unsplash.com/photo-1544947950-fa07a98d237f?auto=format&fit=crop&w=600&q=85",
    sample: true,
  },
  {
    id: "ref-mountain",
    name: "NorthernPeaks",
    category: "Location",
    description: "A distant mountain range beyond the edge of the forest.",
    url: MOUNTAIN,
    sample: true,
  },
];
export function createSampleProject(): Project {
  return {
    id: "sample-forest",
    title: "Where the forest remembers",
    story:
      "At the edge of the @WhisperingForest, @Elena pauses. The trees are older than the stories her grandmother used to tell. She opens the @OldJournal, its pages catching the first light of morning. A narrow path disappears into the mist. Somewhere beyond the trees, something is waiting to be found.",
    ratio: "16:9",
    style: "Cinematic",
    image: FOREST,
    referenceIds: ["ref-elena", "ref-forest", "ref-book"],
    sample: true,
    updatedAt: "2026-09-09T09:00:00.000Z",
    clips: [
      {
        id: "clip-1",
        title: "The forest wakes",
        description:
          "Morning mist drifts between ancient trees in @WhisperingForest. The camera slowly moves forward through the stillness, as soft sunlight finds its way through the canopy. A distant birdsong breaks the silence.",
        duration: 10,
        referenceIds: ["ref-forest"],
        status: "validated",
        image: FOREST,
      },
      {
        id: "clip-2",
        title: "A step into the unknown",
        description:
          "@Elena stands at the edge of @WhisperingForest, the @OldJournal held close to her chest. She takes a slow breath and steps onto the narrow path. The camera follows gently behind her, revealing the towering trees ahead. The mood is quiet, curious, and full of possibility.",
        duration: 10,
        referenceIds: ["ref-elena", "ref-forest", "ref-book"],
        status: "draft",
        image: PATH,
      },
      {
        id: "clip-3",
        title: "Between the pages",
        description:
          "A close view of @Elena opening the @OldJournal. Her fingers trace a faded drawing as dappled light moves across the paper. The forest falls softly out of focus behind her.",
        duration: 10,
        referenceIds: ["ref-elena", "ref-book"],
        status: "draft",
        image: sampleReferences[2].url,
      },
      {
        id: "clip-4",
        title: "The path remembers",
        description:
          "The camera moves past @Elena to reveal a winding path through @WhisperingForest. Mist begins to lift. She closes the journal and walks toward the light, her footsteps soft against the earth.",
        duration: 10,
        referenceIds: ["ref-elena", "ref-forest"],
        status: "draft",
        image: FOREST,
      },
    ],
  };
}
export function updateClip(
  project: Project,
  id: string,
  patch: Partial<Clip>,
): Project {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip) return project;
  const { status: _status, id: _id, ...editable } = patch;
  void _status;
  void _id;
  const index = project.clips.findIndex((candidate) => candidate.id === id);
  const { start, chain } = chainMembers(project.clips, index);
  // A continuation inherits render settings from the first clip in its chain.
  if (editable.quality && index !== start) delete editable.quality;
  if (editable.renderProfile && index !== start) delete editable.renderProfile;
  if (editable.generationSpeed && index !== start) delete editable.generationSpeed;
  const profileChanged = editable.renderProfile !== undefined
    && (clip.renderProfile ?? "standard") !== editable.renderProfile;
  const chainIds = chainIndexes(project.clips);
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    clips: project.clips.map((c, position) => {
      if (c.id === id) {
        return {
          ...c,
          ...editable,
          ...(patch.duration !== undefined || patch.referenceIds !== undefined
            ? { continuityStale: true }
            : {}),
        };
      }
      if ((editable.quality || editable.renderProfile || editable.generationSpeed) && chainIds[position] === chain) {
        return {
          ...c,
          ...(editable.quality ? { quality: editable.quality } : {}),
          ...(editable.renderProfile ? { renderProfile: editable.renderProfile } : {}),
          ...(editable.generationSpeed ? { generationSpeed: editable.generationSpeed } : {}),
          // Motion context is model-specific. Changing it starts a fresh
          // regeneration pass from this chain's first clip.
          ...(profileChanged ? { continuityStale: true } : {}),
        };
      }
      return c;
    }),
  };
}

/** Change whether a draft clip continues the previous one and give every
 * resulting chain the render settings selected by its first clip. */
export function setClipContinuity(
  project: Project,
  id: string,
  continuesPrevious: boolean,
): Project {
  const index = project.clips.findIndex((clip) => clip.id === id);
  if (index <= 0) return project;
  const updated = project.clips.map((clip) =>
    clip.id === id ? { ...clip, continuesPrevious } : clip,
  );
  const chains = chainIndexes(updated);
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    clips: updated.map((clip, position) => {
      const chainStart = chains.indexOf(chains[position]);
      const quality = updated[chainStart].quality ?? "standard";
      const renderProfile = updated[chainStart].renderProfile ?? "standard";
      const generationSpeed = updated[chainStart].generationSpeed;
      return clip.quality === quality && clip.renderProfile === renderProfile && clip.generationSpeed === generationSpeed
        ? clip
        : { ...clip, quality, renderProfile, generationSpeed };
    }),
  };
}
/** Chain number for each clip. A clip that does not continue the previous one
 *  starts a new chain, and each chain renders with its own motion-context cache. */
export function chainIndexes(clips: Clip[]): number[] {
  let chain = -1;
  return clips.map((clip, index) => {
    if (index === 0 || clip.continuesPrevious === false) chain += 1;
    return chain;
  });
}

/** The clips sharing a chain with `index`, and where that chain starts. */
export function chainMembers(clips: Clip[], index: number) {
  const chains = chainIndexes(clips);
  const chain = chains[index];
  const start = chains.indexOf(chain);
  return {
    chain,
    start,
    members: clips.filter((_, position) => chains[position] === chain),
  };
}

export function canChangeProjectSettings(project: Project) {
  return !project.firstRenderStartedAt && !project.clips.some(c => c.videoUrl || c.videoStoragePath);
}
export function newProject(
  title: string,
  story: string,
  settings: Pick<Project, "ratio" | "quality"> = { ratio: "16:9" },
): Project {
  return {
    id: crypto.randomUUID(),
    title,
    story,
    ...settings,
    quality: settings.quality ?? "standard",
    samplingPreset: "ref2va-16step",
    motionAdapter: "natural",
    style: MATCH_REFERENCES,
    image: "",
    referenceIds: [],
    clips: [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Starts a clean production pass from an existing plan. The original project
 * remains untouched: approved clips and their rendered media stay available
 * there for reference, while the copy has fresh clip ids and no render state.
 */
export function duplicateProjectAsDraft(project: Project): Project {
  const now = new Date().toISOString();
  return {
    ...project,
    id: crypto.randomUUID(),
    title: `${project.title} — new version`,
    sample: undefined,
    firstRenderStartedAt: undefined,
    // A saved clip may retain references even when the project's link list is
    // incomplete. A version must keep those images available to its prompts.
    referenceIds: projectReferenceIds(project),
    updatedAt: now,
    clips: project.clips.map((clip) => ({
      id: crypto.randomUUID(),
      title: clip.title,
      description: clip.description,
      narrationText: clip.narrationText,
      narratorVoice: clip.narratorVoice?.audio ? { ...clip.narratorVoice, audio: undefined } : clip.narratorVoice,
      duration: clip.duration,
      quality: clip.quality,
      renderProfile: clip.renderProfile,
      generationSpeed: clip.generationSpeed,
      referenceIds: [...clip.referenceIds],
      suggestedReferences: clip.suggestedReferences
        ? clip.suggestedReferences.map((reference) => ({ ...reference }))
        : undefined,
      status: "draft",
      image: clip.image,
      technicalPrompt: clip.technicalPrompt,
      mode: clip.mode,
      endState: clip.endState,
      continuesPrevious: clip.continuesPrevious,
      continuityStale: false,
      revision: undefined,
      videoUrl: undefined,
      videoStoragePath: undefined,
      requestedChange: undefined,
      pendingDescription: undefined,
      responseId: undefined,
      promptHistory: undefined,
    })),
  };
}

export function projectReferenceIds(project: Pick<Project, "referenceIds" | "clips">): string[] {
  return [...new Set([...project.referenceIds, ...project.clips.flatMap(clip => clip.referenceIds)])];
}
export function resolveSuggestedReference(project: Project, name: string, image?: ReferenceImage): Project {
  const matches = (clip: Clip) =>
    clip.suggestedReferences?.some((ref) => ref.name === name);
  if (image && !project.referenceIds.includes(image.id) && project.referenceIds.length >= 9)
    throw new Error("A project can use up to nine reference images.");
  if (image && project.clips.some((clip) => matches(clip) && !clip.referenceIds.includes(image.id) && clip.referenceIds.length >= 9))
    throw new Error("One of these clips already has nine reference images.");
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    referenceIds: image ? [...new Set([...project.referenceIds, image.id])] : project.referenceIds,
    clips: project.clips.map((clip) => matches(clip) ? {
      ...clip,
      suggestedReferences: clip.suggestedReferences?.filter((ref) => ref.name !== name),
      ...(image ? {
        // Linking an uploaded image writes its @mention into the readable
        // description; compilation then derives referenceIds from that text.
        pendingDescription: `${clip.pendingDescription ?? clip.description}${(clip.pendingDescription ?? clip.description).includes(`@${referenceHandle(image)}`) ? "" : ` @${referenceHandle(image)}`}`.trim(),
        requestedChange: [clip.requestedChange, `Use the linked image @${referenceHandle(image)} (ID ${image.id}) as the visual reference for ${name}.`].filter(Boolean).join("\n").slice(0, 4000),
        continuityStale: true,
        status: "draft" as const,
      } : {}),
    } : clip),
  };
}
export function newClip(index: number): Clip {
  return {
    id: crypto.randomUUID(),
    title: `Clip ${String(index + 1).padStart(2, "0")}`,
    description: "",
    duration: 10,
    quality: "standard",
    renderProfile: "standard",
    referenceIds: [],
    status: "draft",
    image: "",
  };
}

function descriptionWords(text: string) {
  return new Set(text.toLowerCase().match(/[a-z0-9']+/g) ?? []);
}

// A recompile sends the whole project and expects the target clip back. The
// director has occasionally answered with another clip instead (clip 6's scene
// returned for clip 2), which was then saved over the target. False when the
// returned description clearly covers another clip's brief and not the target's.
//
// Words are weighted by how few clips use them. Clips in one scene share their
// characters, place and lighting, so counting every word alike rejected correct
// rewrites that only restated the setting (2026-12-15). Measured on 150 real
// responses: wrong scenes led by 0.44 or more, correct ones by at most 0.16.
const OTHER_SCENE_LEAD = 0.3;

export function reviseResultMatchesTarget(
  project: Project,
  targetId: string,
  expectedDescription: string,
  returnedDescription: string,
) {
  const briefs = project.clips.map((clip) => ({
    id: clip.id,
    words: descriptionWords(clip.id === targetId ? expectedDescription : clip.pendingDescription ?? clip.description),
  }));
  const returned = descriptionWords(returnedDescription);
  const clipsUsing = new Map<string, number>();
  for (const { words } of briefs)
    for (const word of words) clipsUsing.set(word, (clipsUsing.get(word) ?? 0) + 1);
  // Share of a brief's distinctive words that the returned description contains.
  const coverage = (words: Set<string>) => {
    let found = 0, total = 0;
    for (const word of words) {
      const weight = Math.log(briefs.length / clipsUsing.get(word)!);
      total += weight;
      if (returned.has(word)) found += weight;
    }
    return total ? found / total : 0;
  };
  const own = coverage(descriptionWords(expectedDescription));
  return !briefs.some(({ id, words }) => id !== targetId && coverage(words) > own + OTHER_SCENE_LEAD);
}

// A first compile preserves the creator's readable brief and has no earlier H3
// prompt to overwrite. Related planned scenes can share a lot of language, so
// applying the cross-scene guard then can wrongly block a safe first compile.
// Keep it for recompiles, which replace a prompt the creator has reviewed.
export function shouldRejectReviseResult(
  project: Project,
  target: Clip,
  expectedDescription: string,
  returnedDescription: string,
) {
  return Boolean(target.technicalPrompt) && !reviseResultMatchesTarget(
    project,
    target.id,
    expectedDescription,
    returnedDescription,
  );
}

export function applyCompiledClip(
  project: Project,
  id: string,
  result: GeneratedClip,
  responseId: string,
): Project {
  const index = project.clips.findIndex((c) => c.id === id);
  const current = project.clips[index];
  if (!current) return project;
  const history = [...(current.promptHistory ?? [])];
  if (current.technicalPrompt)
    history.push({
      description: current.description,
      technicalPrompt: current.technicalPrompt,
      referenceIds: current.referenceIds,
      duration: current.duration,
      endState: current.endState,
      savedAt: new Date().toISOString(),
    });
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    clips: project.clips.map((clip, i) => {
      if (i === index)
        return {
          ...clip,
          ...result,
          status: "draft",
          videoUrl: undefined,
          pendingDescription: undefined,
          requestedChange: undefined,
          continuityStale: false,
          revision: (clip.revision ?? 0) + 1,
          responseId,
          promptHistory: history,
        };
      if (i > index)
        return { ...clip, continuityStale: true };
      return clip;
    }),
  };
}
