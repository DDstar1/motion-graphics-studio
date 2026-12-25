"use client";

import { useEffect, useRef, useState } from "react";
import type { RefiningClip } from "@/lib/dialogue-status";
import { supabase } from "@/lib/supabase";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
} from "framer-motion";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  AudioLines,
  BookOpen,
  Check,
  ChevronRight,
  Clapperboard,
  Clock3,
  FolderOpen,
  Info,
  Leaf,
  LoaderCircle,
  LockKeyhole,
  Plus,
  Settings2,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { Photo } from "./ui";
import { NarrationSettings } from "./narration-settings";
import { StoryRunPause } from "./story-run-pause";
import { FrameShapePreview } from "@/components/frame-shape-preview";
import { PlaybackSelectors } from "./playback-settings";
import { ProjectMerge } from "./project-merge";
import {
  ClipEditor,
  SequenceClipThumbnail,
  clipAttentionReason,
  type RenderUiState,
} from "./clip-editor";
import { progressView } from "@/lib/render-progress";
import { clipRenderDuration } from "@/lib/render-workflow";
import {
  canChangeProjectSettings,
  chainIndexes,
  setClipContinuity,
  updateClip,
  type Clip,
  type Project,
  type ReferenceImage,
} from "@/lib/studio-model";
import {
  hasNarration,
  narrationPlanActionLabel,
  usesElevenNarration,
} from "@/lib/narration-workflow";
import { clipsNeedingPrompt } from "@/lib/clip-prompt-state";
import { referenceHandle } from "@/lib/reference-mentions";
import type { StudioRoute } from "@/lib/studio-route";
import { uploadOnlySuggestion, type ReferenceSuggestion } from "@/lib/reference-suggestions";
import { useStudioStore, type Dialog } from "@/lib/studio-store";

type Tab = "story" | "clips";

type BulkBatch = {
  id: string;
  status: "running" | "completed" | "failed" | "stopped" | "needs_review";
  done: number;
  total: number;
  stopRequested: boolean;
  error: string | null;
};

const clipDetailVariants = {
  initial: (ctx: { direction: number; distance: string }) => ({
    x: `${ctx.direction * 1}${ctx.distance.slice(1)}`,
    opacity: 0,
  }),
  visible: { x: "0%", opacity: 1 },
  exit: (ctx: { direction: number; distance: string }) => ({
    x: `${ctx.direction * -1}${ctx.distance.slice(1)}`,
    opacity: 0,
  }),
};

export interface ProjectStudioViewProps {
  project: Project;
  tab: Tab;
  clip: Clip | undefined;
  aiBusy: boolean;
  /** The narration cost dialog is open; nothing is being created yet. */
  awaitingNarrationApproval?: boolean;
  directorTargetId: string | null;
  directorError: { clipId: string; message: string } | null;
  setDirectorError: (v: { clipId: string; message: string } | null) => void;
  storyRunActive: boolean;
  storyPausedForFunds:boolean;
  onStoryResumed: () => Promise<void>;
  storyRunStarting: boolean;
  fullStoryStopping: boolean;
  fullStoryBlockNudge: boolean;
  setFullStoryBlockNudge: (v: boolean) => void;
  fullStoryButtonDisabled: boolean;
  fullStoryMessage: string | false | undefined;
  bulkRunning: boolean;
  bulkBatch: BulkBatch | null;
  bulkOffline: boolean;
  storyAtBottom: boolean;
  setStoryAtBottom: (v: boolean) => void;
  generatingRefNames: Set<string>;
  setGeneratingRefNames: React.Dispatch<React.SetStateAction<Set<string>>>;
  generatingRefs: boolean;
  setGeneratingRefs: (v: boolean) => void;
  regeneratingClipId: string | null;
  regenerationError: { clipId: string; message: string } | null;
  setRegenerationError: (v: { clipId: string; message: string } | null) => void;
  continuityChange: { clipId: string; continuesPrevious: boolean } | null;
  setContinuityChange: (v: { clipId: string; continuesPrevious: boolean } | null) => void;
  clipTransitionDirection: number;
  libraryPending: boolean;
  libraryError: string | undefined;
  generatedCount: number;
  projectError: string;
  loadAttempt: number;
  setLoadAttempt: React.Dispatch<React.SetStateAction<number>>;
  saveError: string;
  selectedReferences: ReferenceImage[];
  preview: ReferenceImage | null;
  setPreview: (v: ReferenceImage | null | ((prev: ReferenceImage | null) => ReferenceImage | null)) => void;
  storyTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  sequenceStickyBoundaryRef: React.RefObject<HTMLDivElement | null>;
  sequenceScale: import("framer-motion").MotionValue<number> | undefined;
  sequenceWidth: import("framer-motion").MotionValue<string> | undefined;
  navigate: (route: StudioRoute) => void;
  selectClip: (id: string) => void;
  modifyProject: (patch: Partial<Project>) => void;
  changeNarratorVoice: (voice: Project["defaultNarratorVoice"]) => Promise<void>;
  narrationVoiceProgress: { done: number; total: number } | null;
  beforeMerge: () => Promise<void>;
  saveProject: (p: Project) => void;
  exportDraft: () => void;
  addClip: () => void;
  removeClip: (id: string) => void;
  openProjectReferences: () => void;
  showMention: (name: string) => void;
  askDirector: (action: "plan" | "revise", clip?: Clip, patch?: Partial<Clip>) => Promise<void>;
  generateClip: (clip: Clip, rentalId?:string) => Promise<void>;
  generateSuggestedReference: (projectId: string, suggestion: ReferenceSuggestion) => Promise<{ refId: string } | undefined>;
  generateAllSuggestedReferences: (projectId: string) => Promise<void>;
  resolveReference: (refId: string) => void;
  startBulkPrompts: () => Promise<void>;
  stopBulkPrompts: () => Promise<void>;
  openFullStoryPicker: () => void;
  stopStoryRun: () => Promise<void>;
  renderStateFor: (clipId: string) => RenderUiState | undefined;
  reconcileCompletedRender: (clipId: string, projectId: string) => Promise<boolean>;
  isRendering: (clipId: string) => boolean;
  referenceSuggestion: ReferenceSuggestion | undefined;
  setReferenceSuggestion: React.Dispatch<React.SetStateAction<ReferenceSuggestion | undefined>>;
}

export function ProjectStudioView(props: ProjectStudioViewProps) {
  const {
    project,
    tab,
    clip,
    aiBusy,
    awaitingNarrationApproval = false,
    directorTargetId,
    directorError,
    setDirectorError,
    storyRunActive,
    storyPausedForFunds,
    onStoryResumed,
    storyRunStarting,
    fullStoryStopping,
    fullStoryBlockNudge,
    setFullStoryBlockNudge,
    fullStoryButtonDisabled,
    fullStoryMessage,
    bulkRunning,
    bulkBatch,
    bulkOffline,
    storyAtBottom,
    setStoryAtBottom,
    generatingRefNames,
    setGeneratingRefNames,
    generatingRefs,
    setGeneratingRefs,
    regeneratingClipId,
    regenerationError,
    setRegenerationError,
    continuityChange,
    setContinuityChange,
    clipTransitionDirection,
    libraryPending,
    libraryError,
    generatedCount,
    projectError,
    loadAttempt,
    setLoadAttempt,
    saveError,
    selectedReferences,
    preview,
    setPreview,
    storyTextareaRef,
    sequenceStickyBoundaryRef,
    sequenceScale,
    sequenceWidth,
    navigate,
    selectClip,
    modifyProject,
    changeNarratorVoice,
    narrationVoiceProgress,
    beforeMerge,
    saveProject,
    exportDraft,
    addClip,
    removeClip,
    openProjectReferences,
    showMention,
    askDirector,
    generateClip,
    generateSuggestedReference,
    generateAllSuggestedReferences,
    resolveReference,
    startBulkPrompts,
    stopBulkPrompts,
    openFullStoryPicker,
    stopStoryRun,
    renderStateFor,
    reconcileCompletedRender,
    isRendering,
    referenceSuggestion,
    setReferenceSuggestion,
  } = props;

  const reduceMotion = useReducedMotion();

  const renders = useStudioStore((s) => s.renders);
  const renderDurations = useStudioStore((s) => s.renderDurations);
  const wallet = useStudioStore((s) => s.wallet);
  const references = useStudioStore((s) => s.references);
  const setDialog = useStudioStore((s) => s.setDialog);
  const notify = useStudioStore((s) => s.notify);
  const user = useStudioStore((s) => s.user);
  const userId = user?.id;
  const authReady = useStudioStore((s) => s.authReady);
  const [refining, setRefining] = useState<{ projectId: string; clips: RefiningClip[] }>();
  const seenRefining = useRef<{ projectId: string; clips: RefiningClip[] } | undefined>(undefined);
  const renderedSources = JSON.stringify(project.clips.flatMap(item => item.videoStoragePath ? [item.videoStoragePath] : []));
  useEffect(() => {
    if (!userId || !supabase || project.sample || tab !== "clips" || renderedSources === "[]") return;
    const client = supabase;
    const projectId = project.id;
    const request = new AbortController();
    let timer: number | undefined;
    let followUp = true;
    async function refresh() {
      try {
        const token = (await client.auth.getSession()).data.session?.access_token;
        if (!token || request.signal.aborted) return;
        const response = await fetch(`/api/projects/dialogue-status?projectId=${encodeURIComponent(projectId)}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: request.signal, cache: "no-store",
        });
        if (!response.ok) throw new Error("Dialogue progress unavailable.");
        const result = await response.json() as { clips: RefiningClip[] };
        if (request.signal.aborted) return;
        const previous = seenRefining.current;
        const next = { projectId, clips: result.clips };
        seenRefining.current = next;
        setRefining(next);
        // A completed mix can arrive after the render's ordinary status poll has stopped.
        if (previous?.projectId === projectId) {
          for (const item of previous.clips) {
            if (!result.clips.some(active => active.clipId === item.clipId && active.sourcePath === item.sourcePath))
              void reconcileCompletedRender(item.clipId, projectId).catch(() => undefined);
          }
        }
        if (result.clips.length || followUp) timer = window.setTimeout(refresh, 12_000);
      } catch {
        if (!request.signal.aborted && (followUp || (seenRefining.current?.clips.length ?? 0) > 0))
          timer = window.setTimeout(refresh, 12_000);
      } finally {
        followUp = false;
      }
    }
    void refresh();
    return () => {
      request.abort();
      window.clearTimeout(timer);
    };
  }, [userId, project.id, project.sample, tab, renderedSources, reconcileCompletedRender]);
  const isRefining = (item: Clip) => refining?.projectId === project.id && refining.clips.some(
    candidate => candidate.clipId === item.id && candidate.sourcePath === item.videoStoragePath,
  );

  const isMobile = useStudioStore((s) => s.isMobile);

  return (
    <motion.div
      key={project.id}
      className="project-page-transition"
      initial={reduceMotion ? false : { y: 18 }}
      animate={{ y: 0 }}
      transition={{
        duration: reduceMotion ? 0 : 0.28,
        ease: [0.22, 1, 0.36, 1],
      }}
    >
      <div className="project-hero">
        <Photo
          key={project.image}
          src={project.image}
          alt={
            project.sample
              ? "Forest atmosphere for the example story"
              : "Visual direction for your project"
          }
        />
        <div className="hero-shade" />
        <div className="hero-body">
          <div className="hero-nav">
            <button
              className="back-link"
              onClick={() => navigate({ view: "projects" })}
            >
              <ArrowLeft size={14} /> All projects
            </button>
            <div className="hero-nav-right">
              <span className="hero-status-pill">
                <span className="hero-status-dot" />
                {project.sample ? "Example project" : "Draft project"}
              </span>
              <button
                className="hero-icon-btn"
                aria-label="Project settings"
                onClick={() => setDialog("settings")}
              >
                <Settings2 size={15} />
              </button>
              <button
                className="hero-icon-btn"
                aria-label="Download project draft"
                title="Download project draft"
                onClick={() => exportDraft()}
              >
                <ArrowDownToLine size={15} />
              </button>
            </div>
          </div>
          <h2 className="hero-title">{project.title}</h2>
          <div className="hero-footer">
            <div className="hero-meta">
              <span>
                <Clapperboard size={13} />
                {project.clips.length} clips
              </span>
              <span>
                <Clock3 size={13} />
                {Math.round(
                  project.clips.reduce(
                    (n, c) =>
                      n +
                      (usesElevenNarration(project) &&
                      c.narratorVoice?.audio
                        ? c.narratorVoice.audio.duration
                        : c.duration),
                    0,
                  ) * 10,
                ) / 10}{" "}
                seconds planned
              </span>
              <span>{project.ratio}</span>
              <span>{project.style}</span>
            </div>
            <span className="hero-label">
              {project.sample
                ? "Reference imagery · example story"
                : "Your creative canvas"}
            </span>
          </div>
        </div>
      </div>
      <div className="studio-tabbar">
        <div
          className="tabs surface-tabs project-section-tabs"
          role="tablist"
          aria-label="Project sections"
        >
          {(
            [
              { id: "story", title: "Story", icon: BookOpen },
              { id: "clips", title: "Clips", icon: Clapperboard },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              role="tab"
              id={`project-tab-${t.id}`}
              aria-controls="project-panel"
              tabIndex={tab === t.id ? 0 : -1}
              aria-disabled={t.id === "clips" && project.clips.length === 0 ? true : undefined}
              onKeyDown={(event) => {
                const ids: Tab[] = ["story", "clips"];
                let target: Tab | undefined;
                if (event.key === "ArrowRight")
                  target = ids[(ids.indexOf(tab) + 1) % 2];
                if (event.key === "ArrowLeft")
                  target = ids[(ids.indexOf(tab) + 1) % 2];
                if (event.key === "Home") target = "story";
                if (event.key === "End") target = "clips";
                if (target) {
                  if (target === "clips" && project.clips.length === 0) {
                    notify("Create a clip plan on the Story tab first.", "error");
                    return;
                  }
                  event.preventDefault();
                  navigate({
                    view: "studio",
                    projectId: project.id,
                    tab: target,
                  });
                  document
                    .getElementById(`project-tab-${target}`)
                    ?.focus();
                }
              }}
              aria-selected={tab === t.id}
              className={`${tab === t.id ? "active" : ""}${t.id === "clips" && project.clips.length === 0 ? " disabled" : ""}`}
              onClick={() => {
                if (t.id === "clips" && project.clips.length === 0) {
                  notify("Create a clip plan on the Story tab first.", "error");
                  return;
                }
                navigate({
                  view: "studio",
                  projectId: project.id,
                  tab: t.id,
                });
              }}
            >
              <t.icon size={17} />
              {t.title}
              {t.id === "clips" && <span>{project.clips.length}</span>}
            </button>
          ))}
        </div>
        <span className="tab-helper">
          <span className="tiny-dot" />
          {generatedCount} of {project.clips.length} clips{" "}
          {project.sample ? "shown in example" : "generated"}
        </span>
      </div>

      <div
        id="project-panel"
        role="tabpanel"
        aria-labelledby={`project-tab-${tab}`}
      >
        {/* Stays mounted on every tab so a running merge or download keeps going. */}
        <div hidden={tab !== "clips"}>
          <ProjectMerge key={project.id} project={project} beforeMerge={beforeMerge} />
        </div>
        {tab === "story" && (
          <section className="story-layout" aria-label="Story editor">
            <div className="panel story-panel">
              {aiBusy && directorTargetId === null && (
                <div
                  className="clip-director-overlay story-planning-overlay"
                  role="status"
                  aria-live="polite"
                >
                  {awaitingNarrationApproval ? (
                    <div>
                      <strong>Waiting for your approval</strong>
                      <p>
                        Approve the narration cost to start your clip plan.
                        Nothing is created or charged until you do.
                      </p>
                    </div>
                  ) : (
                    <div>
                      <LoaderCircle
                        size={26}
                        className="spin"
                        aria-hidden="true"
                      />
                      <strong>Creating your clip plan</strong>
                      <p>
                        This usually takes a minute or two. Clips will
                        open when it's ready.
                      </p>
                    </div>
                  )}
                </div>
              )}
              <div className="section-heading">
                <div>
                  <span className="eyebrow">
                    THE BEGINNING OF EVERYTHING
                  </span>
                  <h2>Your story</h2>
                  <p>Set the scene. We'll help you find the frames.</p>
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <BookOpen size={23} />
                  <span
                    className="project-kind-badge"
                    data-kind={project.kind}
                  >
                    {project.kind === "narration"
                      ? "Narration"
                      : "Original idea"}
                  </span>
                </div>
              </div>
              <div className="story-field field">
                <div className="story-field-header">
                  <div className="story-field-label-group">
                    <span className="story-field-label">
                      {project.kind === "narration"
                        ? "Narration prompt"
                        : "Scene or video idea"}
                    </span>
                    <span className="story-field-helper">
                      Describe your video. This text drives the whole clip plan.
                    </span>
                  </div>
                </div>
                <div
                  className={`story-field-box${storyAtBottom ? " is-at-bottom" : ""}`}
                >
                  <textarea
                    id="story-textarea"
                    ref={storyTextareaRef}
                    value={project.story}
                    rows={11}
                    onChange={(e) =>
                      modifyProject({ story: e.target.value })
                    }
                    onScroll={(e) => {
                      const el = e.currentTarget;
                      setStoryAtBottom(
                        el.scrollTop + el.clientHeight >= el.scrollHeight - 4,
                      );
                    }}
                    placeholder="e.g. A warm kitchen at golden hour. A mother teaches her daughter to bake. No dialogue — just music, hands, and flour on the counter."
                  />
                  <span className="story-char-count">
                    {project.story.length} characters
                  </span>
                </div>
              </div>
              {hasNarration(project) && (
                <NarrationSettings
                  value={project.defaultNarratorVoice}
                  progress={narrationVoiceProgress}
                  disabled={
                    aiBusy ||
                    storyRunActive ||
                    project.clips.some((c) =>
                      [
                        "preparing",
                        "submitting",
                        "queued",
                        "running",
                      ].includes(renders[c.id]?.status),
                    )
                  }
                  onChange={(voice) => void changeNarratorVoice(voice)}
                />
              )}
              <div className="story-mention-row">
                <span>Mention a reference</span>
                {selectedReferences.map((r) => (
                  <button
                    className="reference-chip"
                    key={r.id}
                    onClick={() => setPreview(r)}
                  >
                    <Photo src={r.url} alt="" />@{referenceHandle(r)}
                  </button>
                ))}
                <button
                  className="project-reference-add"
                  onClick={openProjectReferences}
                >
                  <Plus size={15} /> Add reference to project
                </button>
              </div>
              <div className="panel-footer">
                <span className="small muted">
                  {
                    project.story.trim().split(/\s+/).filter(Boolean)
                      .length
                  }{" "}
                  words · Saved to your account
                </span>
                <button
                  className="button primary"
                  disabled={
                    !project.story.trim() ||
                    (project.clips.length > 0 &&
                      project.kind !== "narration") ||
                    project.clips.some((c) =>
                      [
                        "preparing",
                        "submitting",
                        "queued",
                        "running",
                      ].includes(renders[c.id]?.status),
                    ) ||
                    storyRunActive ||
                    aiBusy
                  }
                  aria-busy={aiBusy && directorTargetId === null}
                  onClick={() => void askDirector("plan")}
                >
                  {aiBusy && directorTargetId === null ? (
                    <>
                      <LoaderCircle
                        size={16}
                        className="spin"
                        aria-hidden="true"
                      />{" "}
                      Creating clip plan…
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} />{" "}
                      {narrationPlanActionLabel(project)}
                    </>
                  )}
                </button>
              </div>
            </div>
            <aside className="story-aside">
              <div className="panel">
                <div className="panel-heading-row">
                  <Settings2 size={20} className="panel-heading-icon" />
                  <div>
                    <span className="eyebrow">SET THE MOOD</span>
                    <h3>A world that feels like yours.</h3>
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="story-frame-shape">Frame shape</label>
                  <div className="setting-preview-row">
                    <select
                      id="story-frame-shape"
                      value={project.ratio}
                      disabled={
                        !canChangeProjectSettings(project) ||
                        project.clips.some((c) => isRendering(c.id))
                      }
                      onChange={(e) =>
                        modifyProject({
                          ratio: e.target.value as Project["ratio"],
                        })
                      }
                    >
                      <option value="16:9">Landscape · 16:9</option>
                      <option value="9:16">Portrait · 9:16</option>
                      <option value="1:1">Square · 1:1</option>
                    </select>
                    <FrameShapePreview ratio={project.ratio} />
                  </div>
                </div>
{/* Motion continuity hidden — bf16 unified worker */}
                <div className="field">
                  <label htmlFor="story-quality">
                    Quality
                  </label>
                  <select
                    id="story-quality"
                    value={project.quality ?? "standard"}
                    disabled={
                      !canChangeProjectSettings(project) ||
                      project.clips.some((c) => isRendering(c.id))
                    }
                    onChange={(e) =>
                      modifyProject({
                        quality: e.target.value as Project["quality"],
                      })
                    }
                  >
                    <option value="draft">Draft</option>
                    <option value="standard">Standard</option>
                    <option value="high" disabled={!wallet.is_admin}>
                      {wallet.is_admin ? "High" : "High (coming soon)"}
                    </option>
                  </select>
                  <span className="field-hint">
                    Default quality for new clips.
                  </span>
                </div>
                {!canChangeProjectSettings(project) && (
                  <p className="small muted lock-note">
                    <LockKeyhole size={13} aria-hidden="true" />
                    <span>
                      Frame shape and quality lock after the first render.
                    </span>
                  </p>
                )}
                <div className="field">
                  <label htmlFor="story-generation-speed">Generation speed</label>
                  <select
                    id="story-generation-speed"
                    value={wallet.is_admin ? project.generationSpeed ?? "slow" : "slow"}
                    disabled={!wallet.is_admin || storyRunStarting || storyRunActive ||
                      project.clips.some((c) => isRendering(c.id) || renders[c.id]?.status === "submitting")}
                    onChange={(event) =>
                      modifyProject({ generationSpeed: event.target.value === "fast" ? "fast" : "slow" })
                    }
                  >
                    <option value="slow">Standard</option>
                    <option value="fast" disabled={!wallet.is_admin}>
                      {wallet.is_admin ? "Fast (datacenter GPU)" : "Fast (rent a GPU)"}
                    </option>
                  </select>
                  <span className="field-hint">{wallet.is_admin
                    ? "Default for clips without a speed override."
                    : "To render faster, rent a GPU from the Clips tab."}</span>
                </div>
                <PlaybackSelectors
                  value={{ soundtrack: project.defaultSoundtrack, subtitles: project.playbackSubtitles ?? project.defaultSubtitles }}
                  showSoundtrack={project.kind !== "narration"}
                  onChange={patch => modifyProject("soundtrack" in patch
                    ? { defaultSoundtrack: patch.soundtrack }
                    : { defaultSubtitles: patch.subtitles, playbackSubtitles: patch.subtitles })}
                />
                <div className="field">
                  <label htmlFor="story-merge-clip-numbers">Clip numbers</label>
                  <select
                    id="story-merge-clip-numbers"
                    value={project.mergeClipNumbers === false ? "off" : "on"}
                    onChange={(event) => modifyProject({ mergeClipNumbers: event.target.value === "on" })}
                  >
                    <option value="on">On</option>
                    <option value="off">Off</option>
                  </select>
                  <span className="field-hint">Shows “Clip 1”, “Clip 2”… in the top-right corner of clip previews and merged videos.</span>
                </div>
              </div>
              <div className="writing-tip">
                <Sparkles size={21} />
                <h3>Think in moments.</h3>
                <p>
                  A glance over the shoulder. The light through a
                  window. Small, specific details make a scene feel
                  real.
                </p>
                <span>YOUR STORYTELLING COMPANION</span>
              </div>
            </aside>
          </section>
        )}

        {tab === "clips" && (
          <section className="clips-section">
            <div className="section-heading">
              <div>
                <h2>Your story, frame by frame.</h2>
                <p>
                  Shape each moment. When it feels right, make it part
                  of the story.
                </p>
              </div>
              <div className="clip-heading-actions">
                {(() => {
                  const pendingCount = clipsNeedingPrompt(
                    project.clips,
                  ).length;
                  const running = bulkRunning;
                  const rendering = project.clips.some((c) =>
                    ["preparing", "submitting", "queued", "running"].includes(
                      renders[c.id]?.status,
                    ),
                  );
                  const blocked = project.sample
                    ? "Start your own project to update prompts."
                    : libraryPending
                      ? "Loading your reference library…"
                      : storyRunActive
                        ? "Wait for the full-story generation to finish."
                        : rendering
                          ? "Wait for running generations to finish."
                          : aiBusy
                            ? "A prompt update is already running."
                            : pendingCount === 0
                              ? "All prompts are up to date."
                              : null;
                  const unavailable = running
                    ? Boolean(bulkBatch?.stopRequested)
                    : Boolean(blocked);
                  return (
                    <button
                      type="button"
                      className="button secondary"
                      aria-disabled={unavailable || undefined}
                      style={
                        unavailable
                          ? { opacity: 0.55, cursor: "not-allowed" }
                          : undefined
                      }
                      title={
                        running
                          ? "Stop after the current clip"
                          : (blocked ?? undefined)
                      }
                      onClick={() => {
                        if (unavailable) {
                          notify(
                            running
                              ? "Stopping after the clip being updated."
                              : (blocked ?? ""),
                          );
                          return;
                        }
                        if (running) void stopBulkPrompts();
                        else void startBulkPrompts();
                      }}
                    >
                      {running ? (
                        <LoaderCircle size={16} className="spin" />
                      ) : (
                        <WandSparkles size={16} aria-hidden="true" />
                      )}{" "}
                      {running
                        ? bulkBatch?.stopRequested
                          ? "Stopping…"
                          : `Updating ${Math.min((bulkBatch?.done ?? 0) + 1, bulkBatch?.total ?? 1)} of ${bulkBatch?.total ?? 0}${bulkOffline ? " · reconnecting…" : " · Stop"}`
                        : pendingCount
                          ? `Update all prompts (${pendingCount})`
                          : "Update all prompts"}
                    </button>
                  );
                })()}
                <button className="button secondary" onClick={addClip}>
                  <Plus size={16} /> Add clip
                </button>
              </div>
            </div>
            {project.clips.length ? (
              <div className="clip-workspace">
                <div
                  ref={sequenceStickyBoundaryRef}
                  className="clip-sequence-boundary"
                  aria-hidden="true"
                />
                <motion.div
                  className="clip-sequence"
                  style={
                    isMobile
                      ? { scale: sequenceScale, width: sequenceWidth }
                      : undefined
                  }
                >
                  <div
                    className={`clip-sequence-sticky-header${fullStoryButtonDisabled && !storyRunStarting && !fullStoryStopping ? " is-blocked" : ""}`}
                    onClick={() => {
                      if (
                        fullStoryButtonDisabled &&
                        !storyRunStarting &&
                        !fullStoryStopping
                      )
                        setFullStoryBlockNudge(true);
                    }}
                  >
                    {!storyPausedForFunds && <button
                      type="button"
                      className={`button primary generate-full-story${storyRunActive ? " stop-full-story working" : ""}${storyRunStarting ? " working starting-full-story" : ""}${fullStoryStopping ? " stopping-full-story" : ""}`}
                      disabled={fullStoryButtonDisabled}
                      title={fullStoryMessage || undefined}
                      aria-describedby={
                        fullStoryMessage
                          ? "generate-full-story-reason"
                          : undefined
                      }
                      onClick={() => {
                        if (storyRunStarting) return;
                        if (storyRunActive) void stopStoryRun();
                        else openFullStoryPicker();
                      }}
                    >
                      {storyRunStarting || fullStoryStopping ? (
                        <LoaderCircle
                          size={16}
                          className={
                            fullStoryStopping
                              ? "stop-story-loader"
                              : "spin"
                          }
                        />
                      ) : (
                        <Clapperboard size={16} />
                      )}
                      {storyRunStarting ? (
                        "Starting full story…"
                      ) : fullStoryStopping ? (
                        <>
                          <span>Stopping full story</span>
                          <span
                            className="stop-story-status-dots"
                            aria-hidden="true"
                          >
                            <i />
                            <i />
                            <i />
                          </span>
                        </>
                      ) : storyRunActive ? (
                        "Stop full story"
                      ) : (
                        "Generate full story"
                      )}
                    </button>}
                    {storyPausedForFunds && <StoryRunPause
                      message={fullStoryMessage || "Your progress is saved. Resume when you’re ready."}
                      isAdmin={wallet.is_admin}
                      onAddFunds={()=>setDialog("rental-wallet")}
                      onResume={async()=>{
                        const token=(await supabase?.auth.getSession())?.data.session?.access_token;
                        if(!token)throw new Error("Sign in again to resume this story.");
                        const response=await fetch("/api/story-runs",{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},
                          body:JSON.stringify({action:"continue_free",projectId:project.id})});
                        const result=await response.json();
                        if(!response.ok || result.action==="paused_funds" || result.action==="failed")
                          throw new Error(result.error || result.run?.error_message || "Could not resume generation. Please try again.");
                        await onStoryResumed();
                      }} />}
                    {fullStoryMessage && !storyPausedForFunds && (
                      <p
                        id="generate-full-story-reason"
                        className={`generate-full-story-reason${storyRunActive || storyRunStarting ? " is-status" : ""}${fullStoryBlockNudge ? " shake" : ""}`}
                        role="status"
                        onAnimationEnd={() =>
                          setFullStoryBlockNudge(false)
                        }
                      >
                        {fullStoryMessage}
                      </p>
                    )}
                    <div className="sequence-header">
                      <span>CLIP SEQUENCE</span>
                      <span>
                        {String(project.clips.length).padStart(2, "0")}
                      </span>
                    </div>
                  </div>
                  <div className="clip-track">
                    {(() => {
                      const chains = chainIndexes(project.clips);
                      const groups: { chain: number; clips: Clip[] }[] =
                        [];
                      project.clips.forEach((c, i) => {
                        const last = groups[groups.length - 1];
                        if (last && last.chain === chains[i])
                          last.clips.push(c);
                        else
                          groups.push({ chain: chains[i], clips: [c] });
                      });
                      let position = 0;
                      return groups.map((group) => {
                        const startIndex = position;
                        position += group.clips.length;
                        return (
                          <div
                            key={group.chain}
                            className={`chain-group${group.clips.length > 1 ? " chain-group-connected" : ""}`}
                          >
                            {group.clips.map((c, offset) => {
                              const index = startIndex + offset;
                              const renderState = renderStateFor(c.id);
                              const refiningSound = !isRendering(c.id) && isRefining(c);
                              const attention = clipAttentionReason(
                                c,
                                renderState,
                                regenerationError?.clipId === c.id
                                  ? regenerationError.message
                                  : undefined,
                              );
                              return (
                                <button
                                  key={c.id}
                                  className={`clip-card ${clip?.id === c.id ? "selected" : ""} ${isRendering(c.id) || (aiBusy && directorTargetId === c.id) ? "generating" : ""}${attention ? " needs-attention" : ""}`}
                                  aria-busy={
                                    isRendering(c.id) ||
                                    (aiBusy &&
                                      directorTargetId === c.id)
                                  }
                                  onClick={() => selectClip(c.id)}
                                  aria-pressed={clip?.id === c.id}
                                >
                                  {offset > 0 && (
                                    <span
                                      className="clip-chain-link"
                                      role="img"
                                      aria-label="Continues from the previous clip"
                                    >
                                      <ArrowDown
                                        size={32}
                                        strokeWidth={2.25}
                                        aria-hidden="true"
                                      />
                                    </span>
                                  )}
                                  <span className="clip-number">
                                    {String(index + 1).padStart(2, "0")}
                                  </span>
                                  {attention && (
                                    <span
                                      className="clip-attention"
                                      role="img"
                                      aria-label={`Needs attention: ${attention}`}
                                      title={attention}
                                    >
                                      <Info
                                        size={13}
                                        aria-hidden="true"
                                      />
                                    </span>
                                  )}
                                  <div className="clip-thumb">
                                    <SequenceClipThumbnail
                                      clip={c}
                                      emptyWhenUnavailable
                                    />
                                    <span className="duration">
                                      {clipRenderDuration(project.kind, c.duration)}s
                                    </span>
                                  </div>
                                  <div className="clip-card-content">
                                    <div className="clip-card-title">
                                      <strong>{c.title}</strong>
                                      <ChevronRight size={15} />
                                    </div>
                                    <p>
                                      {(
                                        c.pendingDescription ??
                                        c.description
                                      ).replace(/@/g, "") ||
                                        "A new moment, waiting to be written."}
                                    </p>
                                    <div className="clip-card-bottom">
                                      <span
                                        className={`status ${refiningSound ? "refining-sound" : c.status === "validated" ? "approved" : ""}`}
                                        aria-live="polite"
                                      >
                                        {isRendering(c.id) ? (
                                          <LoaderCircle
                                            size={12}
                                            className="spin"
                                            aria-hidden="true"
                                          />
                                        ) : refiningSound ? (
                                          <span className="voice-waveform" aria-hidden="true"><i /><i /><i /><i /></span>
                                        ) : c.status === "validated" ? (
                                          <Check size={12} />
                                        ) : (
                                          <span className="tiny-dot" />
                                        )}
                                        {isRendering(c.id)
                                          ? (() => {
                                              const state =
                                                renderStateFor(c.id);
                                              const percent =
                                                progressView(
                                                  state?.progress,
                                                  state?.startedAt ??
                                                    new Date(
                                                      0,
                                                    ).toISOString(),
                                                ).percent;
                                              return percent ===
                                                null ? (
                                                "Generating"
                                              ) : (
                                                <>
                                                  <b className="render-percent">
                                                    {percent}%
                                                  </b>{" "}
                                                  Generating
                                                </>
                                              );
                                            })()
                                          : refiningSound
                                            ? "Refining sound…"
                                            : c.status === "validated"
                                              ? "Generated"
                                              : c.pendingDescription || c.requestedChange
                                                ? "Revision pending"
                                                : c.videoUrl
                                                  ? "Needs new version"
                                                  : "Draft"}
                                      </span>
                                      <span>
                                        {c.referenceIds.length}{" "}
                                        references
                                      </span>
                                    </div>
                                  </div>
                                  {(isRendering(c.id) ||
                                    (aiBusy &&
                                      directorTargetId === c.id)) && (
                                    <span
                                      className="clip-generating-overlay"
                                      aria-hidden="true"
                                    >
                                      <LoaderCircle
                                        size={24}
                                        className="spin"
                                      />
                                      <span>
                                        {aiBusy &&
                                        directorTargetId === c.id
                                          ? "Updating prompt"
                                          : "Generating video"}
                                      </span>
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        );
                      });
                    })()}
                  </div>
                  <div className="continuity-note">
                    <AudioLines size={18} />
                    <p>
                      Every clip carries the story forward.
                      <br />
                      <strong>Continuity is part of the plan.</strong>
                    </p>
                  </div>
                </motion.div>
                <div className="clip-detail-slider">
                  <AnimatePresence
                    mode="popLayout"
                    initial={false}
                    custom={{
                      direction: clipTransitionDirection,
                      distance: reduceMotion ? "0%" : "108%",
                    }}
                  >
                    {clip && (
                      <motion.div
                        key={clip.id}
                        custom={{
                          direction: clipTransitionDirection,
                          distance: reduceMotion ? "0%" : "108%",
                        }}
                        variants={clipDetailVariants}
                        initial="initial"
                        animate="visible"
                        exit="exit"
                        transition={{
                          duration: reduceMotion ? 0 : 0.46,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                      >
                        <ClipEditor
                          key={`${clip.id}:${clip.revision ?? 0}`}
                          adminRenderAccess={wallet.is_admin}
                          project={project}
                          clip={clip}
                          references={references}
                          onResolveReference={resolveReference}
                          onRetryAutoReferences={() =>
                            generateAllSuggestedReferences(project.id)
                          }
                          onGenerateReference={async (suggestion) => {
                            setGeneratingRefNames((prev) => new Set([...prev, suggestion.name]));
                            setGeneratingRefs(true);
                            try {
                              await generateSuggestedReference(project.id, suggestion);
                            } finally {
                              setGeneratingRefNames((prev) => {
                                const next = new Set(prev);
                                next.delete(suggestion.name);
                                return next;
                              });
                            }
                          }}
                          onGenerateAllReferences={async () => {
                            const names = new Set(
                              (clip?.suggestedReferences ?? [])
                                .filter((s) => !uploadOnlySuggestion(s))
                                .map((s) => s.name),
                            );
                            setGeneratingRefNames((prev) => new Set([...prev, ...names]));
                            setGeneratingRefs(true);
                            try {
                              await generateAllSuggestedReferences(project.id);
                            } finally {
                              setGeneratingRefNames((prev) => {
                                const next = new Set(prev);
                                for (const n of names) next.delete(n);
                                return next;
                              });
                            }
                          }}
                          generatingReferenceNames={generatingRefNames}
                          onUploadReference={(suggestion) => {
                            setReferenceSuggestion(suggestion);
                            setDialog(user ? "upload" : "auth");
                          }}
                          onChange={(patch) =>
                            saveProject(
                              updateClip(project, clip.id, patch),
                            )
                          }
                          onChangeContinuity={() => {
                            if (aiBusy) {
                              notify(
                                "A prompt update is already running for this project. Wait for it to finish before editing continuity or recompiling another clip.",
                              );
                              return;
                            }
                            const continuesPrevious =
                              clip.continuesPrevious === false;
                            if (
                              clip.status === "validated" &&
                              clip.videoUrl
                            ) {
                              setContinuityChange({
                                clipId: clip.id,
                                continuesPrevious,
                              });
                              setDialog("regenerate");
                              return;
                            }
                            saveProject(
                              setClipContinuity(
                                project,
                                clip.id,
                                continuesPrevious,
                              ),
                            );
                          }}
                          onMention={showMention}
                          onCompile={(patch) =>
                            askDirector("revise", clip, patch)
                          }
                          directorBusy={
                            aiBusy && directorTargetId === clip.id
                          }
                          projectDirectorBusy={aiBusy || bulkRunning}
                          directorError={
                            directorError?.clipId === clip.id
                              ? directorError.message
                              : undefined
                          }
                          onDismissDirectorError={() =>
                            setDirectorError(null)
                          }
                          renderState={renderStateFor(clip.id)}
                          refiningSound={isRefining(clip)}
                          renderedSeconds={renderDurations[clip.id]}
                          fullStoryActive={storyRunActive}
                          regenerating={regeneratingClipId === clip.id}
                          regenerationError={
                            regenerationError?.clipId === clip.id
                              ? regenerationError.message
                              : undefined
                          }
                          referenceLibraryLoading={libraryPending}
                          referenceLibraryMessage={
                            libraryPending
                              ? "Loading your reference library…"
                              : libraryError
                                ? "Your reference library could not be loaded. Reload the page and try again."
                                : undefined
                          }
                          onGenerate={rentalId => generateClip(clip,rentalId)}
                          onRegenerate={() => {
                            setRegenerationError(null);
                            setContinuityChange(null);
                            setDialog("regenerate");
                          }}
                          onRemove={() => removeClip(clip.id)}
                          onNotice={notify}
                          onAddReference={openProjectReferences}
                          onNext={() => {
                            const next =
                              project.clips[
                                project.clips.findIndex(
                                  (c) => c.id === clip.id,
                                ) + 1
                              ];
                            if (next) selectClip(next.id);
                          }}
                          onOpenStory={() =>
                            navigate({
                              view: "studio",
                              projectId: project.id,
                              tab: "story",
                            })
                          }
                          onSelectClip={selectClip}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            ) : (
              <div className="empty-state panel">
                <span className="empty-icon">
                  <Clapperboard size={30} />
                </span>
                <h3>Your next scene starts here.</h3>
                <p>
                  Add a clip draft yourself, or connect the writing
                  assistant to turn your story into a clip plan.
                </p>
                <div>
                  <button
                    className="button secondary"
                    onClick={addClip}
                  >
                    <Plus size={16} /> Add a clip draft
                  </button>
                  <button
                    className="button primary"
                    disabled={aiBusy}
                    aria-busy={aiBusy && directorTargetId === null}
                    onClick={() => void askDirector("plan")}
                  >
                    {aiBusy && directorTargetId === null ? (
                      <>
                        <LoaderCircle
                          size={16}
                          className="spin"
                          aria-hidden="true"
                        />{" "}
                        Creating clip plan…
                      </>
                    ) : (
                      <>
                        <Sparkles size={16} />{" "}
                        {narrationPlanActionLabel(project)}
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
      <footer className="page-footer">
        <span>
          <Leaf size={14} /> Made for the stories only you can tell.
        </span>
        <span>
          Weavemotion is operated by DTECH SOFTWARE LAB ENTERPRISE, a
          business registered in Nigeria.
        </span>
      </footer>
    </motion.div>
  );
}

export function ProjectStudioLoading({
  projectError,
  loadAttempt,
  setLoadAttempt,
  navigate,
}: {
  projectError: string;
  loadAttempt: number;
  setLoadAttempt: React.Dispatch<React.SetStateAction<number>>;
  navigate: (route: StudioRoute) => void;
}) {
  const reduceMotion = useReducedMotion();
  const authReady = useStudioStore((s) => s.authReady);
  const user = useStudioStore((s) => s.user);
  const userId = user?.id;
  const setDialog = useStudioStore((s) => s.setDialog);

  return (
    <motion.div
      className="empty-state panel"
      initial={reduceMotion ? false : { y: 10 }}
      animate={{ y: 0 }}
      transition={{
        duration: reduceMotion ? 0 : 0.18,
        ease: [0.22, 1, 0.36, 1],
      }}
    >
      {!authReady || (userId && !projectError) ? (
        <LoaderCircle size={32} className="spin" />
      ) : (
        <FolderOpen size={32} />
      )}
      <h2>
        {!authReady
          ? "Loading your account..."
          : !userId
            ? "Sign in to open this project"
            : projectError
              ? "Project unavailable"
              : "Loading project..."}
      </h2>
      <p role="status">
        {projectError ||
          (!userId && authReady
            ? "Use the account where this project was created."
            : "Fetching the saved project and clips.")}
      </p>
      <div>
        {!userId && authReady && (
          <button
            className="button primary"
            onClick={() => setDialog("auth")}
          >
            Sign in
          </button>
        )}
        {projectError && (
          <button
            className="button secondary"
            onClick={() => setLoadAttempt((n) => n + 1)}
          >
            Retry
          </button>
        )}
        <button
          className={`button ${!userId && authReady ? "secondary" : "primary"}`}
          onClick={() => navigate({ view: "projects" })}
        >
          Go to projects
        </button>
      </div>
    </motion.div>
  );
}
