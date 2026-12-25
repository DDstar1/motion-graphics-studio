"use client";

import { GpuRentalControl } from "./gpu-rental-control";
import { referenceHandle } from "@/lib/reference-mentions";
import { referenceImageSubject } from "@/lib/visual-directions";
import { dialogueMismatch } from "@/lib/clip-dialogue";
import { clipPromptState } from "@/lib/clip-prompt-state";
import { errorMessage } from "@/lib/error-message";
import { PlaybackSelectors } from "./playback-settings";
import { ClipVideoEditor } from "@/components/clip-video-editor";
import type { ReferenceSuggestion } from "@/lib/reference-suggestions";
import { ClipNarrationAudio } from "./clip-narration-audio";
import {
  usesElevenNarration,
  narrationAudioError,
} from "@/lib/narration-workflow";
import {
  narrationGenerationError,
} from "@/lib/narration";
import {
  matchProjectReferences,
  referenceMentionError,
} from "@/lib/reference-mentions";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Check,
  CircleAlert,
  Clock3,
  Copy,
  Gauge,
  ImageIcon,
  ImagePlus,
  Info,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Play,
  Scissors,
  Trash2,
  ArrowRight,
  Sparkles,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import {
  supabase,
} from "@/lib/supabase";
import { publicVideoForClient } from "@/lib/video-links";
import { clipRenderDuration, earlierClipBlock } from "@/lib/render-workflow";
import { IMAGE_STALLED_MESSAGE, suggestionProgress, uploadOnlySuggestion } from "@/lib/reference-suggestions";
import {
  chainMembers,
  referenceIdsFromDescription,
  type Clip,
  type Project,
  type ReferenceImage,
} from "@/lib/studio-model";
import {
  directorContinuityBlock,
  directorContinuityPredecessor,
} from "../lib/director-continuity";
import {
  formatDuration,
  formatRenderedDuration,
  progressView,
  type RenderProgress,
} from "@/lib/render-progress";
import { LinkedMessage } from "@/components/linked-message";
import { Mentions, MentionEditor, Modal, Photo, MediaVideo } from "./ui";

const ADD_REFERENCE_OPTION = "__add-reference__";

export type RenderUiState = {
  rentalChargeCents?:number;
  rentalSpeed?: "fast" | "slow";
  jobId?: string;
  status: string;
  error?: string;
  progress?: RenderProgress | null;
  startedAt?: string;
};

/** Copies a suggestion's image prompt; the button itself confirms for two seconds. */
function CopyImagePrompt({
  name,
  prompt,
  onError,
}: {
  name: string;
  prompt: string;
  onError: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="text-button"
      title={`Copy the image prompt for ${name}`}
      onClick={() => {
        void navigator.clipboard
          .writeText(prompt)
          .then(() => {
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 2000);
          })
          .catch(() =>
            onError(
              "Copying is blocked in this browser. Select the prompt text to copy it.",
            ),
          );
      }}
    >
      {copied ? <Check size={15} /> : <Copy size={15} />}{" "}
      <span aria-live="polite">{copied ? "Copied" : "Copy image prompt"}</span>
    </button>
  );
}

export function withMentionOverrides(refs: ReferenceImage[], project: Project): ReferenceImage[] {
  const overrides = project.referenceMentionNames;
  if (!overrides) return refs;
  return refs.map(ref => {
    const override = overrides[ref.id];
    return override ? { ...ref, slug: override } : ref;
  });
}

export function clipAttentionReason(
  clip: Clip,
  renderState?: RenderUiState,
  regenerationError?: string,
) {
  if (renderState?.status === "failed")
    return (
      renderState.error || "The last render failed. Generate this clip again."
    );
  if (regenerationError)
    return `A new version could not be prepared: ${regenerationError}`;
  if (clip.technicalPrompt) {
    const mismatch = dialogueMismatch(clip.description, clip.technicalPrompt);
    if (mismatch) return mismatch;
  }
  if (clip.continuityStale)
    return "Continuity review needed. Recompile this clip before generating.";
  if (clip.pendingDescription)
    return "The scene brief changed. Recompile the prompt before generating.";
  if (clip.requestedChange)
    return "A requested change is waiting to be compiled.";
  if (clip.suggestedReferences?.length)
    return "Resolve the suggested references before generating.";
  if (clip.description.trim() && !clip.technicalPrompt)
    return "This clip needs its H3 prompt compiled before generating.";
  return null;
}

export function renderSeconds(start: unknown, end: unknown) {
  if (typeof start !== "string" || typeof end !== "string") return null;
  const seconds = (Date.parse(end) - Date.parse(start)) / 1000;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

export function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function VolumeBackedVideo({ assetId }: { assetId: string }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    void (async () => {
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      if (!token) throw new Error("Sign in to play this video.");
      const response = await fetch(`/api/videos/${assetId}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok)
        throw new Error(
          "The video could not be loaded from the render volume.",
        );
      objectUrl = URL.createObjectURL(await response.blob());
      if (active) setSrc(objectUrl);
    })().catch((reason) => {
      if (active)
        setError(
          reason instanceof Error
            ? reason.message
            : "The video could not be loaded.",
        );
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assetId]);
  if (error) return <p className="modal-intro">{error}</p>;
  if (!src)
    return (
      <p className="modal-intro">
        <LoaderCircle size={16} className="spin" /> Loading video from render
        storage…
      </p>
    );
  return <MediaVideo className="video-preview" controls src={src} />;
}

export function SequenceClipThumbnail({
  clip,
  className = "",
  emptyWhenUnavailable = false,
}: {
  clip: Clip;
  className?: string;
  emptyWhenUnavailable?: boolean;
}) {
  const [volumeVideo, setVolumeVideo] = useState<{
    assetId: string;
    url: string;
  } | null>(null);
  const publicStorageVideo = (() => {
    const path = clip.videoStoragePath;
    if (!supabase || !path || path.startsWith("comfytr-cache/")) return "";
    try {
      return publicVideoForClient(supabase, path);
    } catch {
      return "";
    }
  })();

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    const assetId = clip.videoAssetId;
    if (!assetId || clip.videoUrl) return () => {};
    void (async () => {
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      if (!token) return;
      const response = await fetch(`/api/videos/${assetId}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) return;
      objectUrl = URL.createObjectURL(await response.blob());
      if (active) setVolumeVideo({ assetId, url: objectUrl });
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [clip.videoAssetId, clip.videoUrl]);

  const source =
    (clip.videoEdit?.sourcePath === clip.videoStoragePath
      ? clip.videoEdit?.videoUrl
      : "") ||
    publicStorageVideo ||
    clip.videoUrl ||
    (volumeVideo?.assetId === clip.videoAssetId
      ? (volumeVideo?.url ?? "")
      : "");
  if (!source) {
    if (emptyWhenUnavailable) {
      return (
        <span
          className={`scene-preview-placeholder ${className}`}
          aria-label="No generated video yet"
        >
          <ImageIcon size={30} aria-hidden="true" />
        </span>
      );
    }
    return (
      <Photo
        className={className}
        src={clip.image}
        alt={`${clip.title} reference still`}
      />
    );
  }
  return (
    <MediaVideo
      className={`clip-thumb-video ${className}`}
      src={source}
      muted
      playsInline
      preload="metadata"
      onLoadedData={(event) => {
        event.currentTarget.currentTime = 0.01;
      }}
      aria-label={`${clip.title} generated video first frame`}
    />
  );
}

export function ClipEditor({
  adminRenderAccess,
  project,
  clip,
  references,
  onChange,
  onChangeContinuity,
  onMention,
  renderState,
  refiningSound,
  renderedSeconds,
  fullStoryActive,
  regenerating,
  regenerationError,
  referenceLibraryMessage,
  referenceLibraryLoading,
  onGenerate,
  onRegenerate,
  onCompile,
  directorBusy,
  projectDirectorBusy,
  directorError,
  onDismissDirectorError,
  onRemove,
  onNotice,
  onNext,
  onOpenStory,
  onSelectClip,
  onResolveReference,
  onRetryAutoReferences,
  onGenerateReference,
  onGenerateAllReferences,
  generatingReferenceNames,
  onUploadReference,
  onAddReference,
}: {
  adminRenderAccess: boolean;
  project: Project;
  clip: Clip;
  references: ReferenceImage[];
  onChange: (patch: Partial<Clip>) => void;
  onChangeContinuity: () => void;
  onMention: (name: string) => void;
  renderState?: RenderUiState;
  refiningSound?: boolean;
  renderedSeconds?: number;
  fullStoryActive: boolean;
  regenerating: boolean;
  regenerationError?: string;
  referenceLibraryMessage?: string;
  referenceLibraryLoading: boolean;
  onGenerate: (rentalId?:string) => void | Promise<void>;
  onRegenerate: () => void;
  onCompile: (patch?: Partial<Clip>) => Promise<void>;
  directorBusy: boolean;
  projectDirectorBusy: boolean;
  directorError?: string;
  onDismissDirectorError: () => void;
  onRemove: () => void;
  onNotice: (message: string) => void;
  onNext: () => void;
  onOpenStory?: () => void;
  onSelectClip: (id: string) => void;
  onResolveReference: (name: string, image?: ReferenceImage) => void;
  onRetryAutoReferences: () => Promise<void>;
  onGenerateReference: (suggestion: ReferenceSuggestion) => Promise<void>;
  onGenerateAllReferences: () => Promise<void>;
  generatingReferenceNames: Set<string>;
  onUploadReference: (suggestion: ReferenceSuggestion) => void;
  onAddReference: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [retryingAutoReferences, setRetryingAutoReferences] = useState(false);
  const generatableRefs = (clip.suggestedReferences ?? []).filter(
    (s) => !uploadOnlySuggestion(s),
  );
  const generatingAllRefs = generatableRefs.length > 0 && generatableRefs.every(
    (s) => generatingReferenceNames.has(s.name),
  ) && generatingReferenceNames.size > 0;
  const [expandedSuggestions, setExpandedSuggestions] = useState<Set<string>>(
    new Set(),
  );
  const [editTab, setEditTab] = useState<"quick" | "full">("quick");
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [description, setDescription] = useState(
    clip.pendingDescription ?? clip.description,
  );
  const request = clip.requestedChange ?? "";
  // A suggested image may only be filled from this project's references: the
  // ones linked to the project, plus library images @mentioned in its Story.
  // Anything else goes through "Add reference…", which links it first.
  const visibleReferences = references.filter(
    (r) => project.sample || !r.sample,
  );
  const storyMentionIds = new Set(
    referenceIdsFromDescription(
      project.story ?? "",
      visibleReferences,
      visibleReferences.map((r) => r.id),
    ),
  );
  const suggestionChoices = visibleReferences.filter(
    (r) => project.referenceIds.includes(r.id) || storyMentionIds.has(r.id),
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewEditing, setPreviewEditing] = useState(false);
  const durationOptions = usesElevenNarration(project)
    ? [...new Set([10, 15, clip.duration])]
    : [...new Set([10, clip.duration])];
  const [openLockHelp, setOpenLockHelp] = useState<
    "duration" | "quality" | "renderProfile" | "generationSpeed" | null
  >(null);
  useEffect(() => {
    if (!openLockHelp) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        target.closest("[data-clip-help]")?.getAttribute("data-clip-help") !==
          `${clip.id}:${openLockHelp}`
      ) {
        setOpenLockHelp(null);
      }
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenLockHelp(null);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("keydown", dismissEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("keydown", dismissEscape);
    };
  }, [clip.id, openLockHelp]);
  const [shakeGenerate, setShakeGenerate] = useState(false);
  const generated = Boolean(clip.videoUrl);
  const fullStoryGenerationMessage =
    "A full-story generation is running. Individual clip generation is temporarily unavailable.";
  // Completed clips remain editable.
  const locked = false;
  const rendering =
    !!renderState &&
    ["preparing", "submitting", "queued", "running"].includes(renderState.status);
  const renderSettingsLocked = rendering || regenerating || fullStoryActive;
  const now = useNow(rendering);
  const view = progressView(
    renderState?.progress,
    renderState?.startedAt ?? new Date(now).toISOString(),
    now,
    renderState?.status,
  );
  const index = project.clips.findIndex((c) => c.id === clip.id);
  const compilationBlock = directorContinuityBlock(project.clips, clip.id);
  const predecessor = directorContinuityPredecessor(project.clips, clip.id);
  const promptState = clipPromptState(clip, directorBusy, directorError);
  const narrationError = narrationGenerationError(project.kind, clip);
  const [serverNarrationState, setServerNarrationState] = useState<
    "checking" | "ready" | "changed"
  >("checking");
  const elevenAudioIssue =
    narrationAudioError(project, clip) ??
    (usesElevenNarration(project)
      ? serverNarrationState === "checking"
        ? "Checking this clip’s narration…"
        : serverNarrationState === "changed"
          ? "This clip’s saved narration needs attention before generating video."
          : null
      : null);
  const videoNarrationStale =
    usesElevenNarration(project) &&
    Boolean(
      clip.videoUrl &&
      clip.narratorVoice?.audio &&
      !clip.videoEdit?.backgroundSounds?.some(
        (sound) => sound.soundId === clip.narratorVoice?.audio?.soundId,
      ),
    );
  const projectRefs = withMentionOverrides(references, project);
  const briefReferenceError =
    !referenceLibraryLoading && !referenceLibraryMessage
      ? referenceMentionError(
          clip.pendingDescription ?? clip.description,
          projectRefs,
          project.referenceIds,
        )
      : null;
  const editedReferenceError =
    !referenceLibraryLoading && !referenceLibraryMessage
      ? referenceMentionError(description, projectRefs, project.referenceIds)
      : null;
  const promptUpdateBlock = directorBusy
    ? "Your prompt is updating."
    : projectDirectorBusy
      ? "Another prompt in this project is updating. Wait for it to finish."
      : rendering || regenerating
        ? "Wait for this clip’s generation to finish before updating its prompt."
        : fullStoryActive
          ? "Wait for the full-story generation to finish before updating prompts."
          : project.sample
            ? "Start your own project to update prompts."
            : (referenceLibraryMessage ??
              briefReferenceError ??
              compilationBlock ??
              (clip.suggestedReferences?.length
                ? "Add or remove the suggested references above, then update the prompt."
                : null) ??
              (!(clip.pendingDescription ?? clip.description).trim()
                ? "Add a scene brief before updating the prompt."
                : null));
  function updatePrompt() {
    if (promptUpdateBlock) return;
    setEditing(false);
    void onCompile(
      request.trim() ? { requestedChange: request.trim() } : undefined,
    );
  }
  // The first clip always starts a chain; there is nothing before it to continue.
  const continues = index > 0 && clip.continuesPrevious !== false;
  const { start: chainStart } = chainMembers(project.clips, index);
  const isChainFollower = index > chainStart;
  const canEditStory = !locked;
  const playback = {
    soundtrack: project.kind === "narration" ? "elevenlabs" as const :
      clip.soundtrackOverride ?? project.defaultSoundtrack ?? "elevenlabs",
    subtitles: clip.subtitlesOverride ?? project.playbackSubtitles,
  };
  const playbackSelectors = canEditStory && <PlaybackSelectors inherit
    value={{ soundtrack: clip.soundtrackOverride, subtitles: clip.subtitlesOverride }}
    inherited={{ soundtrack: project.defaultSoundtrack ?? "elevenlabs", subtitles: project.playbackSubtitles }}
    showSoundtrack={project.kind !== "narration"}
    onChange={patch => onChange("soundtrack" in patch
      ? { soundtrackOverride: patch.soundtrack } : { subtitlesOverride: patch.subtitles })} />;

  const chainQuality = project.clips[chainStart]?.quality ?? "standard";
  const chainGenerationSpeed = project.clips[chainStart]?.generationSpeed ?? project.generationSpeed ?? "slow";
  const chainRenderProfile =
    project.clips[chainStart]?.renderProfile ?? "standard";
  const sceneBrief = matchProjectReferences(
    (clip.pendingDescription ?? clip.description) ||
      "Describe this moment: what we see, how it feels, and where the camera goes.",
    references,
    project.referenceIds,
  ).description;
  const canExpandDescription = sceneBrief.length > 260;
  const referenceDescription = editing ? description : sceneBrief;
  const usedRefIds = referenceIdsFromDescription(
    referenceDescription,
    references,
    project.referenceIds,
  );
  const usedRefs = usedRefIds.flatMap((id) =>
    references.filter((reference) => reference.id === id),
  );
  const earlierBlock = project.sample ? null : earlierClipBlock(project.clips, index);
  // The video is older than this clip's prompt, or than a clip it continues.
  const outdatedVideo = generated && clip.status !== "validated" && !project.sample && !project.demo;
  const nextExists = index < project.clips.length - 1;
  // Shared with both the note text above the action button and the button's own
  // click guard, so the two can never disagree about why generating is blocked.
  // A routine, brief check: the footer keeps its layout and does not warn.
  const narrationChecking =
    Boolean(elevenAudioIssue) && serverNarrationState === "checking";
  const generateBlockReason = referenceLibraryMessage
    ? referenceLibraryMessage
    : briefReferenceError
      ? briefReferenceError
      : narrationError
        ? narrationError
        : elevenAudioIssue
          ? elevenAudioIssue
          : projectDirectorBusy
            ? directorBusy
              ? "Your prompt is updating. You can generate once it finishes."
              : "Wait for the current prompt update to finish before generating."
            : earlierBlock
              ? earlierBlock
              : project.sample
                ? "This is an example project. Start your own to generate real clips."
                : clip.suggestedReferences?.length
                  ? "Resolve the suggested references above before generating this clip."
                  : promptState.needsUpdate
                    ? "Update this clip’s prompt first, then generate the video."
                    : null;
  const showReferenceLibraryLoading =
    referenceLibraryLoading &&
    !regenerating &&
    !rendering &&
    !generated &&
    !fullStoryActive;
  const editorRef = useRef<HTMLDivElement>(null);
  const updatingPanelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = updatingPanelRef.current;
    if (!panel) return;
    const before = panel.getBoundingClientRect().height;
    panel.style.height = directorBusy ? "70svh" : "";
    const after = panel.getBoundingClientRect().height;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const animation =
      before !== after && !reduced
        ? panel.animate([{ height: `${before}px` }, { height: `${after}px` }], {
            duration: 280,
            easing: "ease-out",
          })
        : null;
    if (directorBusy)
      panel.scrollIntoView({
        behavior: reduced ? "instant" : "smooth",
        block: "start",
      });
    return () => animation?.cancel();
  }, [directorBusy]);

  async function saveEdit() {
    if (
      !description.trim() ||
      editedReferenceError ||
      referenceLibraryLoading ||
      referenceLibraryMessage
    )
      return;
    setEditing(false);
    await onCompile({
      pendingDescription: description.trim(),
      referenceIds: usedRefIds,
    });
  }
  const showRefiningSound = refiningSound && !directorBusy && !briefReferenceError &&
    !elevenAudioIssue && !videoNarrationStale && !narrationError && !promptState.needsUpdate;

  return (
    <article
      ref={updatingPanelRef}
      className={`clip-editor panel${directorBusy ? " director-working" : ""}`}
    >
      {directorBusy && (
        <div className="clip-director-overlay" role="status" aria-live="polite">
          <div>
            <LoaderCircle size={27} className="spin" aria-hidden="true" />
            <strong>Updating this clip’s prompt</strong>
            <p>
              Weavemotion Director is reviewing the scene, references, continuity,
              and H3 requirements. You can leave this clip and continue working
              while the update runs.
            </p>
          </div>
        </div>
      )}
      {directorError && (
        <div className="clip-director-error" role="alert">
          <span>
            <strong>Prompt update could not finish.</strong> <LinkedMessage text={directorError} />
          </span>
          <button
            type="button"
            onClick={onDismissDirectorError}
            aria-label="Dismiss prompt update error"
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div className="editor-heading">
        <div>
          <span className="eyebrow clip-position">
            CLIP {index + 1}/{project.clips.length}
          </span>
          <h3>{clip.title}</h3>
        </div>
        <div className="editor-heading-actions">
          {index > 0 && (
            <button
              className={`clip-continuity ${continues ? "joined" : "cut"}`}
              onClick={() =>
                locked
                  ? onNotice(
                      "Generate a new version after changing this clip’s continuity.",
                    )
                  : onChangeContinuity()
              }
              aria-pressed={continues}
              title={
                continues
                  ? "Continues the previous clip as one take. Click to cut instead."
                  : "Cuts to this clip. Click to continue the previous one instead."
              }
            >
              {continues ? <Link2 size={13} /> : <Scissors size={13} />}
              {continues ? "Continues" : "Cuts here"}
            </button>
          )}
          <span
            aria-live="polite"
            className={`badge ${showRefiningSound ? "refining-sound" : generated && !promptState.needsUpdate && !narrationError && !elevenAudioIssue && !videoNarrationStale && !briefReferenceError && !outdatedVideo ? "green" : "ochre"}`}
          >
            {directorBusy ? (
              <LoaderCircle size={12} className="spin" />
            ) : showRefiningSound ? (
              <span className="voice-waveform" aria-hidden="true"><i /><i /><i /><i /></span>
            ) : generated && !promptState.needsUpdate && !outdatedVideo ? (
              <Check size={12} />
            ) : (
              <span className="tiny-dot" />
            )}
            {directorBusy
              ? "Updating prompt"
              : briefReferenceError
                ? "References need attention"
                : elevenAudioIssue
                  ? serverNarrationState === "checking"
                    ? "Checking narration"
                    : "Narration changed"
                  : videoNarrationStale
                    ? "Video needs updating"
                    : narrationError
                      ? "Narration needs updating"
                      : promptState.needsUpdate
                        ? "Prompt update needed"
                        : showRefiningSound
                          ? "Refining sound…"
                          : outdatedVideo
                            ? "Needs new version"
                            : generated
                              ? "Generated"
                              : "Ready to generate"}
          </span>
          {canEditStory && (
            <button
              className="clip-remove"
              onClick={onRemove}
              title="Remove this clip"
              aria-label={`Remove clip ${index + 1}, ${clip.title}`}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>
      {playbackSelectors && <div className="clip-playback-settings">{playbackSelectors}</div>}
      <div className="scene-preview-wrap">
        <button
          className="scene-preview"
          onClick={() => {
            setPreviewEditing(false);
            setPreviewOpen(true);
          }}
          aria-label={
            clip.videoUrl || clip.videoAssetId
              ? "Open generated clip preview"
              : "Open reference still"
          }
        >
          <SequenceClipThumbnail
            clip={clip}
            className="scene-preview-media"
            emptyWhenUnavailable
          />
          <span className="preview-gradient" />
          <span className="preview-caption">
            <span>
              <ImageIcon size={14} />
              {clip.videoUrl || clip.videoAssetId
                ? "View clip preview"
                : "No generated video yet"}
            </span>
            <span>
              {usesElevenNarration(project) && clip.narratorVoice?.audio
                ? clip.narratorVoice.audio.duration.toFixed(1)
                : clip.duration}
              s planned
            </span>
          </span>
          {(clip.videoUrl || clip.videoAssetId) && (
            <span className="preview-play" aria-hidden="true">
              <Play size={22} fill="currentColor" />
            </span>
          )}
        </button>
        {canEditStory && clip.videoUrl && !clip.videoAssetId && (
          <button
            type="button"
            className="scene-preview-edit"
            onClick={() => {
              setPreviewEditing(true);
              setPreviewOpen(true);
            }}
            aria-label={`Edit video for ${clip.title}`}
          >
            <Scissors size={12} aria-hidden="true" /> Edit
          </button>
        )}
      </div>
      <div className="editor-body">
        <div className="description-heading">
          <div>
            <span className="scene-brief-label">Scene brief</span>
            <p className="scene-brief-help">
              The readable version of this moment.
            </p>
          </div>
          {canEditStory && (
            <button
              className="text-button"
              onClick={() => {
                setDescription(clip.pendingDescription ?? clip.description);
                setEditTab("quick");
                setEditing(true);
              }}
            >
              Edit prompt <WandSparkles size={13} />
            </button>
          )}
        </div>
        <div
          className={`scene-description-wrap${descriptionExpanded ? " expanded" : ""}`}
        >
          <p className="scene-description">
            <Mentions
              text={sceneBrief}
              references={references.filter((reference) =>
                project.referenceIds.includes(reference.id),
              )}
              onMention={onMention}
              loading={referenceLibraryLoading || !!referenceLibraryMessage}
              onMissingMention={() => {
                setDescription(clip.pendingDescription ?? clip.description);
                setEditTab("quick");
                setEditing(true);
              }}
            />
          </p>
        </div>
        {canExpandDescription && !editing && (
          <div className="scene-description-footer">
            <div className="scene-description-footer-status" role="status">
              {directorBusy ? (
                <LoaderCircle size={13} className="spin" aria-hidden="true" />
              ) : promptState.needsUpdate ? (
                <CircleAlert size={13} aria-hidden="true" />
              ) : (
                <Check size={13} aria-hidden="true" />
              )}
              <span>{promptState.message}</span>
            </div>
            <button
              className="scene-description-toggle"
              onClick={() => setDescriptionExpanded((expanded) => !expanded)}
              aria-expanded={descriptionExpanded}
            >
              {descriptionExpanded ? "Show less" : "Read full description"}
            </button>
          </div>
        )}
        {canExpandDescription && editing && (
          <button
            className="scene-description-toggle"
            onClick={() => setDescriptionExpanded((expanded) => !expanded)}
            aria-expanded={descriptionExpanded}
          >
            {descriptionExpanded ? "Show less" : "Read full description"}
          </button>
        )}
        {!!clip.suggestedReferences?.length && (
          <>
            <div className="clip-references-heading">
              <span>
                Suggested references{" "}
                <span>{clip.suggestedReferences.length}</span>
              </span>
              {canEditStory && generatableRefs.length > 0 && (
                <button
                  type="button"
                  className="text-button"
                  disabled={rendering || generatingAllRefs}
                  onClick={() => {
                    void onGenerateAllReferences()
                      .catch((error) =>
                        onNotice(
                          errorMessage(error, "Could not generate reference images."),
                        ),
                      );
                  }}
                >
                  {generatingAllRefs ? (
                    <LoaderCircle size={14} className="spin" aria-hidden="true" />
                  ) : (
                    <Sparkles size={14} aria-hidden="true" />
                  )}{" "}
                  Generate all
                </button>
              )}
            </div>
            <div
              className="suggested-references"
              role="region"
              aria-label="Suggested references"
              tabIndex={0}
            >
              {clip.suggestedReferences.map((suggestion) => {
                const isGeneratingThis = generatingReferenceNames.has(suggestion.name);
                const progress = suggestionProgress(suggestion);
                const autoWorking = isGeneratingThis || progress === "working";
                const autoFailed = !isGeneratingThis && progress === "failed";
                // Real screens and products must be uploaded; generating one would invent it.
                const uploadOnly = uploadOnlySuggestion(suggestion);
                return (
                  <div
                    className={`reference-missing${autoWorking ? " reference-pending" : ""}${autoFailed ? " reference-failed" : ""}`}
                    key={suggestion.name}
                  >
                    {canEditStory && (
                      <button
                        type="button"
                        className="suggestion-remove"
                        disabled={rendering || autoWorking || generatingAllRefs}
                        title={`Remove ${suggestion.name} suggestion`}
                        aria-label={`Remove ${suggestion.name} suggestion`}
                        onClick={() => onResolveReference(suggestion.name)}
                      >
                        <Trash2 size={17} />
                      </button>
                    )}
                    <div>
                      <ImagePlus size={16} />
                      <strong>{suggestion.name}</strong>
                      {autoWorking ? (
                        <span className="suggestion-auto-state">
                          <LoaderCircle
                            size={14}
                            className="spin"
                            aria-hidden="true"
                          />{" "}
                          Generating image…
                        </span>
                      ) : autoFailed ? (
                        <span>Image creation failed</span>
                      ) : uploadOnly ? (
                        <span>Upload a real screenshot</span>
                      ) : (
                        <span>Image needed</span>
                      )}
                    </div>
                    <div className="suggestion-desc-row">
                      <p
                        className={
                          expandedSuggestions.has(suggestion.name)
                            ? undefined
                            : "suggestion-desc-collapsed"
                        }
                      >
                        {referenceImageSubject(suggestion.description)}
                      </p>
                      <button
                        type="button"
                        className="text-button suggestion-readmore"
                        onClick={() =>
                          setExpandedSuggestions((prev) => {
                            const next = new Set(prev);
                            if (next.has(suggestion.name))
                              next.delete(suggestion.name);
                            else next.add(suggestion.name);
                            return next;
                          })
                        }
                      >
                        {expandedSuggestions.has(suggestion.name)
                          ? "Read less"
                          : "Read more"}
                      </button>
                    </div>
                    {autoFailed && (
                      <p className="suggestion-auto-error" role="alert">
                        {suggestion.autoError ??
                          (suggestion.autoStatus === "generating"
                            ? IMAGE_STALLED_MESSAGE
                            : "We couldn't create this image. Try again or upload one manually.")}
                      </p>
                    )}
                    {canEditStory && (
                      <div className="suggestion-actions">
                        {!uploadOnly && (
                        <div className="suggestion-generate-row">
                          <button
                            type="button"
                            className="text-button"
                            disabled={rendering || autoWorking || generatingAllRefs}
                            onClick={() => {
                              void onGenerateReference(suggestion)
                                .catch((error) =>
                                  onNotice(
                                    errorMessage(error, "Could not generate the reference image."),
                                  ),
                                );
                            }}
                          >
                            {isGeneratingThis ? (
                              <LoaderCircle size={15} className="spin" aria-hidden="true" />
                            ) : (
                              <Sparkles size={15} aria-hidden="true" />
                            )}{" "}
                            Generate image
                          </button>
                          {/* Copy the image-specific prompt shown on the card. */}
                          <CopyImagePrompt
                            name={suggestion.name}
                            prompt={referenceImageSubject(suggestion.description)}
                            onError={(message) => onNotice(message)}
                          />
                        </div>
                        )}
                        <div className="suggestion-upload-row">
                          <button
                            className="text-button"
                            disabled={rendering || autoWorking || generatingAllRefs}
                            onClick={() => onUploadReference(suggestion)}
                          >
                            <Upload size={15} /> {uploadOnly ? "Upload screenshot" : "Upload image"}
                          </button>
                          <select
                          aria-label={`Choose image for ${suggestion.name}`}
                          value=""
                          disabled={
                            rendering || autoWorking || retryingAutoReferences
                          }
                          onChange={(e) => {
                            if (e.target.value === ADD_REFERENCE_OPTION) {
                              onAddReference();
                              return;
                            }
                            const image = suggestionChoices.find(
                              (r) => r.id === e.target.value,
                            );
                            if (image)
                              onResolveReference(suggestion.name, image);
                          }}
                        >
                          <option value="">Choose a project reference</option>
                          {suggestionChoices.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                          {!suggestionChoices.length && (
                            <option value="" disabled>
                              No references in this project yet
                            </option>
                          )}
                          <option value="" disabled>
                            ──────────
                          </option>
                          <option value={ADD_REFERENCE_OPTION}>
                            ＋ Add reference…
                          </option>
                        </select>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {!editing && (
          <div
            className={`clip-prompt-status${promptState.needsUpdate ? " needs-update" : ""}`}
          >
            {(!canExpandDescription || promptState.needsUpdate) && (
              <div className="clip-prompt-status-copy" role="status">
                {directorBusy ? (
                  <LoaderCircle size={15} className="spin" aria-hidden="true" />
                ) : promptState.needsUpdate ? (
                  <CircleAlert size={15} aria-hidden="true" />
                ) : (
                  <Check size={15} aria-hidden="true" />
                )}
                <span>{promptState.message}</span>
              </div>
            )}
            {promptState.needsUpdate && !directorBusy && (
              <button
                type="button"
                className="button secondary"
                disabled={!!promptUpdateBlock}
                title={promptUpdateBlock ?? undefined}
                onClick={updatePrompt}
              >
                <WandSparkles size={14} aria-hidden="true" />{" "}
                {promptState.label}
              </button>
            )}
            {clip.pendingDescription && !directorBusy && (
              <button
                type="button"
                className="text-button"
                disabled={
                  projectDirectorBusy ||
                  rendering ||
                  regenerating ||
                  fullStoryActive
                }
                onClick={() => {
                  onChange({ pendingDescription: undefined });
                  setDescription(clip.description);
                  onNotice(
                    "Pending brief edit discarded. The original description is restored.",
                  );
                }}
              >
                Discard brief edit
              </button>
            )}
          </div>
        )}
        {usesElevenNarration(project) && (
          <ClipNarrationAudio
            key={`${clip.id}:${clip.narratorVoice?.audio?.soundId ?? "none"}:${project.defaultNarratorVoice?.elevenVoiceId ?? "none"}`}
            project={project}
            clip={clip}
            onOpenStory={
              onOpenStory ??
              (() => {
                window.location.assign(
                  `/studio/projects/${project.id}?tab=story`,
                );
              })
            }
            disabled={rendering || directorBusy || fullStoryActive}
            onStatusChange={setServerNarrationState}
          />
        )}
        {narrationError && (
          <div className="clip-reference-error" role="alert">
            <strong>Narration needs to be compiled.</strong>
            <div><LinkedMessage text={narrationError} /></div>
            <button
              type="button"
              className="text-button"
              disabled={rendering || directorBusy || fullStoryActive}
              onClick={() => {
                setDescription(clip.pendingDescription ?? clip.description);
                setEditTab("quick");
                setEditing(true);
              }}
            >
              Edit narrator lines
            </button>
          </div>
        )}
        {(!!usedRefs.length || !clip.suggestedReferences?.length) && (
          <>
            <div className="clip-references-heading">
              <span>
                IN THIS CLIP <span>{usedRefs.length}/9</span>
              </span>
            </div>
            <div className="reference-chips">
              {usedRefs.map((r) => (
                <button
                  key={r.id}
                  className="reference-chip reference-linked"
                  onClick={() => onMention(r.name)}
                >
                  <Photo src={r.url} alt="" />
                  {r.name}
                  <Check size={13} /> <span>Linked</span>
                </button>
              ))}
              {!usedRefs.length && !clip.suggestedReferences?.length && (
                <span className="small muted">
                  Mention project images in the description to add them here.
                </span>
              )}
            </div>
          </>
        )}
        <div>
          {!canEditStory ? (
            <div className="locked-note">
              <span>
                <LockKeyhole size={18} />
              </span>
              <div>
                <strong>This moment is part of your story.</strong>
                <p>
                  Make a new version to change its description, references,
                  duration, resolution, or motion fidelity.
                  {project.sample
                    ? " This example demonstrates the approved state; no video was generated."
                    : ""}
                </p>
              </div>
            </div>
          ) : null}
          <div className="clip-settings-line">
            <div className="clip-settings-group">
              <label htmlFor="clip-duration">
                <Clock3 size={14} /> {project.kind === "narration" ? "Duration" : "Render duration"}
              </label>
              {project.kind === "narration" ? (
                <span className="locked-option">
                  <select
                    id="clip-duration"
                    value={clip.duration}
                    disabled={renderSettingsLocked}
                    onChange={(e) =>
                      onChange({ duration: Number(e.target.value) })
                    }
                  >
                    {durationOptions.map((d) => (
                      <option key={d} value={d}>
                        {d} seconds
                      </option>
                    ))}
                  </select>
                  {renderSettingsLocked && (
                    <span
                      className="option-lock-wrap"
                      data-clip-help={`${clip.id}:duration`}
                    >
                      <button
                        type="button"
                        className="option-lock"
                        aria-label="Why duration is locked"
                        aria-expanded={openLockHelp === "duration"}
                        onClick={() =>
                          setOpenLockHelp((current) =>
                            current === "duration" ? null : "duration",
                          )
                        }
                      >
                        <LockKeyhole size={13} />
                      </button>
                      {openLockHelp === "duration" && (
                        <span className="option-tooltip" role="tooltip">
                          You can change the duration after generation finishes.
                        </span>
                      )}
                    </span>
                  )}
                </span>
              ) : (
                <output id="clip-duration" className="clip-duration-value">
                  {clipRenderDuration(project.kind, clip.duration)} seconds
                </output>
              )}
            </div>
            <div className="clip-settings-group">
              <label htmlFor="clip-quality">
                <Sparkles size={14} /> Quality
              </label>
              <span className="locked-option">
                <select
                  id="clip-quality"
                  value={chainQuality}
                  disabled={renderSettingsLocked || isChainFollower}
                  onChange={(e) =>
                    onChange({ quality: e.target.value as Clip["quality"] })
                  }
                >
                  <option value="draft">Draft</option>
                  <option value="standard">Standard</option>
                  <option value="high" disabled={!adminRenderAccess}>
                    {adminRenderAccess ? "High" : "High (coming soon)"}
                  </option>
                </select>
                {(renderSettingsLocked || isChainFollower) && (
                  <span
                    className="option-lock-wrap"
                    data-clip-help={`${clip.id}:quality`}
                  >
                    <button
                      type="button"
                      className="option-lock"
                      aria-label={
                        isChainFollower
                          ? "Why this quality is inherited"
                          : "Why quality is locked"
                      }
                      aria-expanded={openLockHelp === "quality"}
                      onClick={() =>
                        setOpenLockHelp((current) =>
                          current === "quality" ? null : "quality",
                        )
                      }
                    >
                      <LockKeyhole size={13} />
                    </button>
                    {openLockHelp === "quality" && (
                      <span className="option-tooltip" role="tooltip">
                        {isChainFollower
                          ? "This quality comes from the first clip in this take."
                          : "You can change the quality after generation finishes."}
                      </span>
                    )}
                  </span>
                )}
              </span>
            </div>
            <div className="clip-settings-group">
              <label htmlFor="clip-generation-speed">
                <Gauge size={14} /> <span>Generation speed</span>
              </label>
              <span className="locked-option">
                <select
                  id="clip-generation-speed"
                  value={rendering && renderState?.rentalSpeed ? renderState.rentalSpeed : adminRenderAccess ? chainGenerationSpeed : "slow"}
                  disabled={!adminRenderAccess || renderSettingsLocked || isChainFollower}
                  onChange={(event) =>
                    onChange({ generationSpeed: event.target.value === "fast" ? "fast" : "slow" })
                  }
                >
                  <option value="slow">Standard</option>
                  <option value="fast" disabled={!adminRenderAccess}>
                    {adminRenderAccess || renderState?.rentalSpeed === "fast" ? "Fast (datacenter)" : "Fast (rent a GPU)"}
                  </option>
                </select>
                {isChainFollower && (
                  <span className="option-lock-wrap" data-clip-help={`${clip.id}:generationSpeed`}>
                    <button
                      type="button"
                      className="option-lock"
                      aria-label="Why generation speed is inherited"
                      aria-expanded={openLockHelp === "generationSpeed"}
                      onClick={() => setOpenLockHelp(current => current === "generationSpeed" ? null : "generationSpeed")}
                    >
                      <LockKeyhole size={13} />
                    </button>
                    {openLockHelp === "generationSpeed" && (
                      <span className="option-tooltip" role="tooltip">
                        Generation speed comes from the first clip in this take.
                      </span>
                    )}
                  </span>
                )}
              </span>
            </div>
            {renderSettingsLocked ? (
              <span>Settings are locked during generation.</span>
            ) : isChainFollower ? (
              <span>Set by the first clip in this take</span>
            ) : (
              <span>Draft timing · checked before rendering</span>
            )}
          </div>
        </div>
      </div>
      {renderState?.status === "failed" && renderState.error && (
        <p className="render-status-error" role="alert">
          Render status: {renderState.error}
        </p>
      )}
      {regenerationError && (
        <p className="form-error" role="alert">
          Could not prepare a new version: {regenerationError}
        </p>
      )}
      <div className="editor-footer">
        {(!promptState.needsUpdate || regenerating || rendering) && (
          <div>
            <span
              id="generate-block-reason"
              className={`small muted${!generated && generateBlockReason && !narrationChecking ? " warning" : ""}${showReferenceLibraryLoading ? " loading-inline" : ""}${shakeGenerate ? " shake" : ""}`}
              onAnimationEnd={() => setShakeGenerate(false)}
            >
              {showReferenceLibraryLoading && (
                <LoaderCircle size={11} className="spin" aria-hidden="true" />
              )}
              {regenerating
                ? "Preparing a new version. Your current video stays until it is ready."
                : rendering
                  ? (renderState?.status === "preparing" ||
                      renderState?.status === "queued") &&
                    (!renderState?.progress ||
                      [
                        "waiting",
                        "image",
                        "runtime",
                        "downloading",
                        "booting",
                        "handoff",
                      ].includes(renderState.progress.stage))
                    ? "Your render will start when your GPU is ready."
                    : fullStoryActive
                      ? "This clip is generating as part of the full-story sequence."
                      : "Your clip is rendering."
                  : generated && elevenAudioIssue && !narrationChecking
                    ? elevenAudioIssue
                    : outdatedVideo || (generated && earlierBlock)
                      ? (generateBlockReason ?? "This video was made before the latest change to this scene. Regenerate to update it.")
                    : generated
                      ? `${renderedSeconds === undefined ? "" : `Rendered in ${formatRenderedDuration(renderedSeconds)}. `}This generated clip is now the motion context for the next continued clip.`
                      : fullStoryActive
                        ? fullStoryGenerationMessage
                        : (generateBlockReason ??
                          "Your story. Your creative direction.")}
            </span>
            {project.sample && (
              <span className="example-label">EXAMPLE WORKSPACE</span>
            )}
          </div>
        )}
        {regenerating ? (
          <div
            className="regeneration-progress"
            role="status"
            aria-live="polite"
          >
            <span>Preparing your new version…</span>
            <LoaderCircle size={16} className="spin" aria-hidden="true" />
          </div>
        ) : rendering ? (
          <div className="render-progress">
            <button className="button primary working" disabled>
              <LoaderCircle size={16} className="spin" />
              {view.label}
            </button>
            <div
              className={`render-progress-bar${view.percent === null ? " indeterminate" : ""}`}
              role="progressbar"
              aria-label={
                view.percentLabel ? `${view.percentLabel} progress` : view.label
              }
              aria-valuetext={view.label}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={view.percent ?? undefined}
            >
              <span
                style={
                  view.percent === null
                    ? undefined
                    : { width: `${view.percent}%` }
                }
              />
            </div>
            <dl className="render-progress-stats">
              <div>
                <dt>Elapsed</dt>
                <dd>{formatDuration(view.elapsedSeconds)}</dd>
              </div>
              {view.queueEstimate ? (
                <div style={{ gridColumn: "span 2" }}>
                  <dt>Estimated start</dt>
                  <dd>{view.queueEstimate}</dd>
                </div>
              ) : <div>
                <dt>
                  {view.percentLabel === "Sampling"
                    ? "Sampling time left"
                    : "Time left"}
                </dt>
                <dd>
                  {view.remainingSeconds === null ? (view.preparing ? "Estimating…" : "—") : `about ${formatDuration(view.remainingSeconds)}`}
                </dd>
              </div>}
              {!view.queueEstimate && (!view.preparing || view.percent !== null) && <div>
                <dt>{view.percentLabel ?? "Progress"}</dt>
                <dd>{view.percent === null ? "—" : `${view.percent}%`}</dd>
              </div>}
            </dl>
          </div>
        ) : promptState.needsUpdate ? (
          <div className="prompt-workflow">
            <p
              id="generate-block-reason"
              className="prompt-next-step"
              role="status"
            >
              <strong>
                {directorBusy
                  ? "Updating your prompt"
                  : `Next: ${promptState.label.toLowerCase()}`}
              </strong>
              <span>
                {promptUpdateBlock ??
                  "Apply your saved changes first. Updating the prompt does not generate a video."}
              </span>
            </p>
            <div className="editor-footer-actions">
              {compilationBlock &&
              predecessor !== null &&
              !projectDirectorBusy &&
              !fullStoryActive ? (
                <button
                  type="button"
                  className="button primary"
                  onClick={() => onSelectClip(project.clips[predecessor].id)}
                >
                  Go to Clip {predecessor + 1}{" "}
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  className="button primary"
                  disabled={!!promptUpdateBlock}
                  title={promptUpdateBlock ?? undefined}
                  onClick={updatePrompt}
                >
                  {directorBusy ? (
                    <LoaderCircle
                      size={16}
                      className="spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <WandSparkles size={16} aria-hidden="true" />
                  )}{" "}
                  {promptState.label}
                </button>
              )}
              <button
                type="button"
                className="button secondary"
                disabled
                aria-describedby="generate-block-reason"
              >
                <Sparkles size={16} aria-hidden="true" />{" "}
                {usesElevenNarration(project)
                  ? "Generate video"
                  : "Generate clip"}
              </button>
            </div>
          </div>
        ) : generated ? (
          <div className="editor-footer-actions">
            <button
              className="button secondary"
              disabled={fullStoryActive || !!generateBlockReason}
              title={
                fullStoryActive
                  ? fullStoryGenerationMessage
                  : (generateBlockReason ?? undefined)
              }
              onClick={onRegenerate}
            >
              <Sparkles size={16} /> Regenerate
            </button>
            <button
              className="button primary"
              disabled={!nextExists}
              onClick={onNext}
            >
              Next clip <ArrowRight size={16} />
            </button>
          </div>
        ) : (
          <button
            className="button primary"
            aria-disabled={!!generateBlockReason || fullStoryActive}
            aria-describedby={
              generateBlockReason || fullStoryActive
                ? "generate-block-reason"
                : undefined
            }
            title={
              fullStoryActive
                ? fullStoryGenerationMessage
                : (generateBlockReason ?? undefined)
            }
            onClick={() => {
              if (generateBlockReason || fullStoryActive) {
                // Reset first so repeated blocked attempts replay the animation.
                setShakeGenerate(false);
                requestAnimationFrame(() => setShakeGenerate(true));
                return;
              }
              onGenerate();
            }}
          >
            <Sparkles size={16} />{" "}
            Generate video
          </button>
        )}
      </div>
      {renderState?.rentalChargeCents != null && <p className="small muted">Dedicated GPU charge for this clip · ${(renderState.rentalChargeCents/100).toFixed(2)}</p>}
      {adminRenderAccess && !project.sample && !project.demo && ((!rendering && !generated && !generateBlockReason && !fullStoryActive) || renderState?.status === "queued" || generated) && (
        <GpuRentalControl profile={clip.renderProfile} jobId={renderState?.status === "queued" ? renderState.jobId : undefined}
          story={fullStoryActive} manageOnly={generated} queueAhead={renderState?.progress?.queue_ahead} queueEstimate={view.queueEstimate} disabled={generated || rendering && !renderState?.jobId} onConfirm={onGenerate}/>
      )}
      {editing && (
        <Modal
          title={`Edit prompt — Clip ${index + 1}`}
          eyebrow="PLAIN-LANGUAGE STORY NOTE"
          onClose={() => setEditing(false)}
        >
          <div
            className="prompt-edit-tabs"
            role="tablist"
            aria-label="Prompt editing mode"
          >
            <button
              type="button"
              role="tab"
              id="quick-edit-tab"
              aria-selected={editTab === "quick"}
              aria-controls="quick-edit-panel"
              onClick={() => setEditTab("quick")}
            >
              Quick edit
            </button>
            <button
              type="button"
              role="tab"
              id="full-prompt-tab"
              aria-selected={editTab === "full"}
              aria-controls="full-prompt-panel"
              onClick={() => setEditTab("full")}
            >
              Full prompt
            </button>
          </div>
          {directorBusy && (
            <div className="prompt-modal-progress" role="status">
              <LoaderCircle size={20} className="spin" />
              <span>
                Updating this clip’s prompt. Your changes are being applied.
              </span>
            </div>
          )}
          <fieldset disabled={directorBusy} className="prompt-edit-fields">
            <div
              role="tabpanel"
              id="quick-edit-panel"
              aria-labelledby="quick-edit-tab"
              hidden={editTab !== "quick"}
            >
              <div className="revision-box">
                <div>
                  <Sparkles size={17} />
                  <label htmlFor="revision-request">
                    What would you like to change?
                  </label>
                </div>
                <textarea
                  id="revision-request"
                  rows={2}
                  value={request}
                  onChange={(e) => {
                    onChange({ requestedChange: e.target.value });
                  }}
                  placeholder="Make the light warmer, move the camera closer…"
                />
                <div className="revision-bottom">
                  <span>Describe your change, then choose Update prompt.</span>
                  <button
                    type="button"
                    className="revision-submit"
                    disabled={!request.trim() || !!promptUpdateBlock}
                    title={promptUpdateBlock ?? undefined}
                    onClick={updatePrompt}
                  >
                    Update prompt <ArrowRight size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
            <div
              role="tabpanel"
              id="full-prompt-panel"
              aria-labelledby="full-prompt-tab"
              hidden={editTab !== "full"}
            >
              <span
                className="prompt-edit-hint"
                title={
                  project.kind === "narration"
                    ? "Describe each character's opening position, emotion, and first action, then the setting, camera, and sound in plain language. Keep narration unchanged here — change it in Story and recreate the plan. Save & update prompt applies your edits to the generation prompt; it does not generate a video."
                    : "Describe each character's opening position, emotion, and first action, then the setting, camera, and sound in plain language. Include any spoken words in quotation marks. Save & update prompt applies your edits to the generation prompt; it does not generate a video."
                }
                aria-label="Editing tips"
              >
                <Info size={14} aria-hidden="true" /> Editing tips
              </span>
              <div className="description-edit">
                <div className="description-textarea-wrap">
                  <MentionEditor
                    editorRef={editorRef}
                    text={description}
                    references={references.filter((reference) =>
                      project.referenceIds.includes(reference.id),
                    )}
                    onChange={setDescription}
                    onAddReference={onAddReference}
                  />
                </div>
                {editedReferenceError && (
                  <p className="clip-reference-error" role="alert">
                    {editedReferenceError}
                  </p>
                )}
                <div className="description-edit-actions">
                  <button
                    className="button secondary"
                    onClick={() => setEditing(false)}
                  >
                    Cancel
                  </button>
                  <button
                    className="button primary"
                    disabled={
                      !description.trim() ||
                      !!editedReferenceError ||
                      referenceLibraryLoading ||
                      !!referenceLibraryMessage ||
                      projectDirectorBusy ||
                      rendering ||
                      regenerating ||
                      fullStoryActive
                    }
                    onClick={() => void saveEdit()}
                  >
                    Save &amp; update prompt <Check size={14} />
                  </button>
                </div>
              </div>
            </div>
          </fieldset>
        </Modal>
      )}
      {previewOpen && (
        <Modal
          title={clip.title}
          eyebrow={
            previewEditing
              ? "EDIT VIDEO"
              : clip.videoUrl || clip.videoAssetId
                ? "GENERATED CLIP"
                : "REFERENCE STILL"
          }
          onClose={() => setPreviewOpen(false)}
          wide
        >
          {clip.videoUrl || clip.videoAssetId ? (
            clip.videoAssetId ? (
              <VolumeBackedVideo assetId={clip.videoAssetId} />
            ) : (
              <ClipVideoEditor
                key={`${clip.id}:${clip.videoStoragePath}`}
                startEditing={previewEditing}
                playback={project.sample || project.demo ? undefined : playback}
                playbackControls={playbackSelectors}
                clipNumber={project.mergeClipNumbers === false || index < 0 ? undefined : index + 1}
                clip={clip}
                projectId={project.id}
                onSaved={(videoEdit) => onChange({ videoEdit })}
              />
            )
          ) : (
            <>
              <Photo
                className="reference-preview"
                src={clip.image || usedRefs[0]?.url}
                alt={`${clip.title} reference still`}
              />
              <p className="modal-intro">
                This image sets the visual direction. A generated video will
                appear here once the rendering backend is connected.
              </p>
            </>
          )}
        </Modal>
      )}
    </article>
  );
}
