import type { Project, Clip } from "./studio-model";
import type { ReferenceSuggestion } from "./reference-suggestions";
import type { RenderProgress } from "./render-progress";

export const DEMO_TEMPLATE_KEY = "ded5d12f-eaad-469a-a6de-b8c49d389b2e";

export function isDemoProject(project: Project | null | undefined): boolean {
  return Boolean(project?.demo);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// --- Per-project demo state ---------------------------------------------------
// Tracks what's been "revealed" through the fake generation flow so the UI can
// progressively show clips and videos as the investor walks through the demo.

type DemoState = { clipsRevealed: boolean; revealedVideos: Set<string>; resolvedRefNames: Set<string> };
const stateByProject = new Map<string, DemoState>();

function state(projectId: string): DemoState {
  let s = stateByProject.get(projectId);
  if (!s) { s = { clipsRevealed: false, revealedVideos: new Set(), resolvedRefNames: new Set() }; stateByProject.set(projectId, s); }
  return s;
}

export function demoRevealClips(projectId: string) { state(projectId).clipsRevealed = true; }
export function demoRevealVideo(projectId: string, clipId: string) { state(projectId).revealedVideos.add(clipId); }
export function demoResolveRefName(projectId: string, name: string) { state(projectId).resolvedRefNames.add(name); }

/**
 * Strips unrevealed data from a demo project so it looks fresh:
 * - Clips are removed until the user runs "Create clip plan"
 * - Video URLs are removed until the user "generates" each clip
 */
export function demoStripProject(project: Project): Project {
  if (!isDemoProject(project)) return project;
  const s = state(project.id);
  if (!s.clipsRevealed) return { ...project, clips: [] };
  const mentionNames = project.referenceMentionNames ?? {};
  return {
    ...project,
    clips: project.clips.map((clip) => {
      if (s.revealedVideos.has(clip.id)) return clip;
      const { videoUrl, videoStoragePath, ...rest } = clip;
      // Synthesize suggested references from already-attached references so
      // the investor sees the "resolve references" workflow step.
      if (clip.referenceIds.length && !clip.suggestedReferences?.length) {
        const suggestions: ReferenceSuggestion[] = clip.referenceIds
          .map((id) => ({
            name: mentionNames[id] ?? id.slice(0, 8),
            description: "Reference image for this scene",
            category: "Character" as const,
          }))
          .filter((sug) => !s.resolvedRefNames.has(sug.name));
        if (suggestions.length) {
          return { ...rest, referenceIds: [], suggestedReferences: suggestions } as Clip;
        }
      }
      return rest as Clip;
    }),
  };
}

// --- Fake generation functions ------------------------------------------------

type SetRenders = (
  fn: (
    current: Record<string, { jobId?: string; status: string; error?: string; progress?: RenderProgress | null; startedAt?: string }>,
  ) => Record<string, { jobId?: string; status: string; error?: string; progress?: RenderProgress | null; startedAt?: string }>,
) => void;

const DEMO_SAMPLING_STEPS = 15;

const DEMO_SCHEDULE: { delayMs: number; step: number }[] = [
  { delayMs: 1200, step: 1 },
  { delayMs: 1200, step: 3 },
  { delayMs: 1200, step: 5 },
  { delayMs: 1200, step: 7 },
  { delayMs: 1200, step: 9 },
  { delayMs: 1200, step: 11 },
  { delayMs: 1200, step: 13 },
  { delayMs: 800, step: 15 },
];

export async function demoRender(
  project: Project,
  clip: Clip,
  setRenders: SetRenders,
): Promise<boolean> {
  if (!isDemoProject(project)) return false;

  const clipId = clip.id;
  const now = new Date().toISOString();
  const fakeJobId = `demo:${clipId}`;

  setRenders((current) => ({
    ...current,
    [clipId]: { jobId: fakeJobId, status: "preparing", startedAt: now },
  }));
  await sleep(1500);

  setRenders((current) => ({
    ...current,
    [clipId]: { ...current[clipId], status: "queued" },
  }));
  await sleep(2000);

  setRenders((current) => ({
    ...current,
    [clipId]: {
      ...current[clipId],
      status: "running",
      progress: { stage: "loading", updated_at: new Date().toISOString(), started_at: now },
    },
  }));
  await sleep(2000);

  for (const tick of DEMO_SCHEDULE) {
    await sleep(tick.delayMs);
    const tickNow = new Date().toISOString();
    setRenders((current) => ({
      ...current,
      [clipId]: {
        ...current[clipId],
        status: "running",
        progress: {
          stage: "sampling",
          step: tick.step,
          total: DEMO_SAMPLING_STEPS,
          updated_at: tickNow,
          started_at: now,
          sampling_started_at: now,
        },
      },
    }));
  }

  await sleep(1500);
  setRenders((current) => ({
    ...current,
    [clipId]: {
      ...current[clipId],
      status: "running",
      progress: { stage: "saving", updated_at: new Date().toISOString(), started_at: now },
    },
  }));
  await sleep(1500);

  demoRevealVideo(project.id, clipId);

  setRenders((current) => ({
    ...current,
    [clipId]: { jobId: fakeJobId, status: "completed" },
  }));

  return true;
}

export async function demoPlanClips(project: Project): Promise<boolean> {
  if (!isDemoProject(project)) return false;
  await sleep(3000);
  demoRevealClips(project.id);
  return true;
}

export async function demoGenerateReference(
  project: Project,
  suggestionName?: string,
): Promise<boolean> {
  if (!isDemoProject(project)) return false;
  await sleep(2500);
  if (suggestionName) demoResolveRefName(project.id, suggestionName);
  return true;
}

export function demoBlockUpload(project: Project | null | undefined): string | null {
  if (!isDemoProject(project)) return null;
  return "This is a demo project — reference images are pre-selected.";
}
