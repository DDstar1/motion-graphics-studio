"use client";

import { storyRunFailureResolved } from "@/lib/story-run-failure";
import { toolDebug } from "@/lib/debug-log";
import { LinkedMessage } from "@/components/linked-message";
import { ProjectCardCover } from "./project-card-cover";

import { referenceHandle } from "@/lib/reference-mentions";

import { clipsNeedingPrompt } from "@/lib/clip-prompt-state";
import { errorMessage } from "@/lib/error-message";
import { FrameShapePreview } from "@/components/frame-shape-preview";
import { suggestionProgress, uploadOnlySuggestion, type ReferenceSuggestion } from "@/lib/reference-suggestions";
import { NarrationSettings } from "./narration-settings";
import {
  narrationPlanActionLabel,
  usesElevenNarration,
} from "@/lib/narration-workflow";
import {
  clipNarration,
  narrationGenerationError,
  MISSING_NARRATION_MESSAGE,
  CONFLICTING_NARRATION_MESSAGE,
} from "@/lib/narration";
import { clipVoiceMode, voiceModeFromPrompt } from "@/lib/voice-mode";
import {
  clearAccountRequests,
  loadWallet,
  walletCache,
  loadPlatformCatalog,
} from "@/lib/account-requests";
import { markStudioReady, traceStudioRequest } from "@/lib/studio-performance";
import {
  matchProjectReferences,
  referenceMentionError,
} from "@/lib/reference-mentions";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { VISUAL_DIRECTIONS } from "@/lib/visual-directions";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { trackEvent } from "@/lib/mixpanel";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from "framer-motion";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CircleAlert,
  Clapperboard,
  Copy,
  Monitor,
  Smartphone,
  Square,
  Clock3,
  CreditCard,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Grid2X2,
  ImageIcon,
  ImagePlus,
  Info,
  Leaf,
  List,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Menu,
  Music2,
  Plus,
  Play,
  Scissors,
  Trash2,
  Search,
  Settings2,
  Captions,
  Sparkles,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import type { User } from "@supabase/supabase-js";
import {
  supabase,
  CLIP_TABLE,
  REFERENCE_BUCKET,
  REFERENCE_TABLE,
  PROJECT_REFERENCE_TABLE,
  RENDER_JOB_TABLE,
} from "@/lib/supabase";
import {
  videoEditForSource,
  loadAccountProject,
  loadClipPromptHistory,
  loadProjectSummaries,
  saveAccountProject,
  type ProjectSummary,
} from "@/lib/project-store";
import { publicVideoForClient } from "@/lib/video-links";
import { publicR2MediaUrl } from "@/lib/media-links";
import {
  readStudioRoute,
  studioUrl,
  type StudioRoute,
} from "@/lib/studio-route";
import {
  applyCompiledClip,
  canChangeProjectSettings,
  chainIndexes,
  chainMembers,
  createSampleProject,
  setClipContinuity,
  duplicateProjectAsDraft,
  newClip,
  newProject,
  sampleReferences,
  referenceIdsFromDescription,
  resolveSuggestedReference,
  shouldRejectReviseResult,
  updateClip,
  type Clip,
  type Project,
  type ReferenceImage,
  type RenderProfile,
} from "@/lib/studio-model";
import {
  AuthForm,
  NewProjectForm,
  UploadForm,
  VoiceReferenceForm,
} from "./studio-forms";
import { useStudioStore, type Dialog } from "@/lib/studio-store";
import { rebindProjectReferences } from "@/lib/reference-linking";
import { ProjectsView } from "./projects-view";
import { AiEditsView, EnhanceView, DescribeView } from "./tool-views";
import {
  directorOutputSchema,
  type GeneratedClip,
} from "@/lib/director-contract";
import { assembleH3Workflow } from "@/lib/render-workflow";
import {
  isTransientRenderStatusError,
  readRenderStatus,
} from "@/lib/render-status";
import {
  formatDuration,
  formatRenderedDuration,
  progressView,
  type RenderProgress,
} from "@/lib/render-progress";
import { Mentions, MentionEditor, Modal, Photo, MediaVideo } from "./ui";
import {
  storyReadyPrefix,
  storyClipBlockReason,
} from "../lib/story-ready-prefix";
import { ProjectMerge } from "./project-merge";
import {
  directorContinuityBlock,
  directorContinuityPredecessor,
} from "../lib/director-continuity";
import ReferralPanel from "./referral-panel";
import { VoicesView } from "./voices-view";
import { BackgroundSoundsView } from "./background-sounds-view";
import { LibraryView } from "./library-view";
import { WorkspaceDialogs } from "./workspace-dialogs";
import { WorkspaceSidebar } from "./workspace-sidebar";
import { WorkspaceHeader } from "./workspace-header";
import { ProjectStudioView, ProjectStudioLoading } from "./project-studio-view";
import { RenderNotifications } from "./render-notifications";
import { AiEditStudio, AiEditUploadForm } from "./ai-edit-studio";
import { VideoEnhanceStudio } from "./video-enhance-studio";
import { DescribeStudio } from "./describe-studio";
import { MotionGraphicsProject } from "./motion-graphics-project";
import type { ToolVideoListHandle } from "./tool-video-list";
import { isDemoProject, demoPlanClips, demoGenerateReference, demoRender, demoBlockUpload } from "@/lib/demo-mode";
import {
  ClipEditor,
  SequenceClipThumbnail,
  clipAttentionReason,
  renderSeconds,
  useNow,
  withMentionOverrides,
  type RenderUiState,
} from "./clip-editor";

/** Select value for the "Add reference…" action in a suggested image's picker. */

type BulkBatch = {
  id: string;
  status: "running" | "completed" | "failed" | "stopped" | "needs_review";
  done: number;
  total: number;
  stopRequested: boolean;
  error: string | null;
};
function toBulkBatch(row: unknown): BulkBatch | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.status !== "string") return null;
  return {
    id: r.id,
    status: r.status as BulkBatch["status"],
    done: Number(r.done ?? 0),
    total: Number(r.total ?? 0),
    stopRequested: r.stop_requested === true,
    error: typeof r.error === "string" ? r.error : null,
  };
}

/** Override each reference's slug with the project-specific mention_name so that
 *  @handles written by the Director match even when the library image has a different name. */
type Tab = "story" | "clips";
// Dialog type imported from studio-store
type Route = StudioRoute;
type StoryRun = {
  id: string;
  status: "running" | "stopped" | "completed" | "failed" | "paused_funds";
  next_position: number;
  active_clip_id: string | null;
  stop_requested: boolean;
  error_message: string | null;
  selected_clip_ids?: string[];
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
};

type ClipTransition = { direction: 1 | -1; distance: string };
const clipDetailVariants = {
  initial: (transition: ClipTransition = { direction: 1, distance: "0%" }) => ({
    x:
      transition.direction === 1
        ? transition.distance
        : `-${transition.distance}`,
  }),
  visible: { x: 0, y: 0 },
  exit: (transition: ClipTransition = { direction: 1, distance: "0%" }) => ({
    x:
      transition.direction === 1
        ? `-${transition.distance}`
        : transition.distance,
  }),
};

export default function Studio({
  initialRoute = { view: "projects" },
}: {
  initialRoute?: Route;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  useEffect(() => {
    if (!supabase) {
      queueMicrotask(() => setAuthReady(true));
      return;
    }
    let active = true;
    markStudioReady("mounted");
    void traceStudioRequest("session", supabase.auth.getSession()).then(
      ({ data }) => {
        if (active) {
          setUser(data.session?.user ?? null);
          setAuthReady(true);
        }
      },
    );
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) clearAccountRequests();
      if (active) {
        setUser(session?.user ?? null);
        setAuthReady(true);
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    useStudioStore.getState().setUser(user);
    useStudioStore.getState().setAuthReady(authReady);
  }, [user, authReady]);
  // The studio is for signed-in accounts only. Wait for the session check to
  // finish first so confirmation, recovery and Google links can sign in here.
  const router = useRouter();
  const signedOut = Boolean(supabase) && authReady && !user;
  useEffect(() => {
    if (signedOut) router.replace("/");
  }, [signedOut, router]);
  return (
    <Workspace
      key={user?.id ?? "guest"}
      user={user}
      authReady={authReady && !signedOut}
      initialRoute={initialRoute}
    />
  );
}

function Workspace({
  user,
  authReady,
  initialRoute,
}: {
  user: User | null;
  authReady: boolean;
  initialRoute: Route;
}) {
  // Supabase hands back a new user object on every auth event, including token
  // refreshes and tab focus. Effects keyed on the object itself therefore
  // re-ran and replaced local state with the database, discarding edits that
  // had not finished saving. Key them on the stable id instead.
  const userId = user?.id ?? null;
  const reduceMotion = useReducedMotion();
  const projects = useStudioStore((s) => s.projects);
  const setProjects = useStudioStore((s) => s.setProjects);
  const summaries = useStudioStore((s) => s.summaries);
  const setSummaries = useStudioStore((s) => s.setSummaries);
  const route = useStudioStore((s) => s.route);
  const setRoute = useStudioStore((s) => s.setRoute);
  // Sync initial values into store on mount
  useEffect(() => {
    useStudioStore.setState({ projects: [createSampleProject()], route: initialRoute });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [loadedProjectId, setLoadedProjectId] = useState<string>();
  const [projectError, setProjectError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [clipId, setClipId] = useState("clip-2");
  const [clipTransitionDirection, setClipTransitionDirection] = useState<
    1 | -1
  >(1);
  const references = useStudioStore((s) => s.references);
  const setReferences = useStudioStore((s) => s.setReferences);
  useEffect(() => {
    useStudioStore.setState({ references: sampleReferences });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const dialog = useStudioStore((s) => s.dialog);
  const setDialog = useStudioStore((s) => s.setDialog);
  // In-app credit consent. A native confirm() is auto-dismissed (answered
  // "Cancel") when the tab is in the background, which silently ended runs.
  const [narrationConsent, setNarrationConsent] = useState<{
    characters: number;
    credits: number;
  } | null>(null);
  const narrationConsentAnswer = useRef<((approved: boolean) => void) | null>(
    null,
  );
  const askNarrationConsent = useCallback(
    (estimate: { characters: number; credits: number }) =>
      new Promise<boolean>((resolve) => {
        narrationConsentAnswer.current?.(false);
        narrationConsentAnswer.current = resolve;
        setNarrationConsent({
          characters: estimate.characters,
          credits: estimate.credits,
        });
      }),
    [],
  );
  const answerNarrationConsent = useCallback((approved: boolean) => {
    const answer = narrationConsentAnswer.current;
    narrationConsentAnswer.current = null;
    setNarrationConsent(null);
    answer?.(approved);
  }, []);
  useEffect(() => () => narrationConsentAnswer.current?.(false), []);
  // Shown once per cold start: when a render queues and no GPU is running.
  const [coldStartNotice, setColdStartNotice] = useState(false);
  const coldStartNoticeShownAt = useRef(0);
  const [accountNotificationTarget, setAccountNotificationTarget] =
    useState<HTMLDivElement | null>(null);
  const [regeneratingClipId, setRegeneratingClipId] = useState<string | null>(
    null,
  );
  const [regenerationError, setRegenerationError] = useState<{
    clipId: string;
    message: string;
  } | null>(null);
  const [continuityChange, setContinuityChange] = useState<{
    clipId: string;
    continuesPrevious: boolean;
  } | null>(null);
  const regenerating = regeneratingClipId !== null;
  const [quickSettingsProject, setQuickSettingsProject] =
    useState<Project | null>(null);
  const [openingSettingsProjectId, setOpeningSettingsProjectId] = useState<
    string | null
  >(null);
  const renders = useStudioStore((s) => s.renders);
  const setRenders = useStudioStore((s) => s.setRenders);
  const renderDurations = useStudioStore((s) => s.renderDurations);
  const setRenderDurations = useStudioStore((s) => s.setRenderDurations);
  const wallet = useStudioStore((s) => s.wallet);
  const setWallet = useStudioStore((s) => s.setWallet);
  useEffect(() => {
    const cached = user ? walletCache.peek(user.id) : undefined;
    useStudioStore.setState({ wallet: cached ?? useStudioStore.getInitialState().wallet });
  }, [user]);
  const [aiBusy, setAiBusy] = useState(false);
  const [directorTargetId, setDirectorTargetId] = useState<string | null>(null);
  const [directorError, setDirectorError] = useState<{
    clipId: string;
    message: string;
  } | null>(null);
  const [generatingRefs, setGeneratingRefs] = useState(false);
  const [generatingRefNames, setGeneratingRefNames] = useState<Set<string>>(new Set());
  // A pending brief is stored before the Director request starts. If a reload
  // interrupts that request, resume it once after the project finishes loading.
  const submittedDirectorJob = useRef<string | null>(null);
  const submittingDirectorJob = useRef(false);
  const observedDirectorJob = useRef<string | null>(null);
  const directorReviewJob = useRef<string | null>(null);
  // "Update all prompts" runs on the server (/api/director/batches), one clip at
  // a time, and keeps going if this page closes. This is only its progress.
  const [bulkBatch, setBulkBatch] = useState<{
    id: string;
    status: "running" | "completed" | "failed" | "stopped" | "needs_review";
    done: number;
    total: number;
    stopRequested: boolean;
    error: string | null;
  } | null>(null);
  const bulkSeenRunning = useRef<string | null>(null);
  const bulkLastDone = useRef(0);
  // True while the last check of the batch failed (offline or slow network).
  const [bulkOffline, setBulkOffline] = useState(false);
  const [splitProposal, setSplitProposal] = useState<{
    project: Project;
    targetId: string;
    clips: ReturnType<typeof directorOutputSchema.parse>["clips"];
    responseId?: string;
  } | null>(null);
  const [preview, setPreview] = useState<ReferenceImage | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All projects");
  const [refFilter, setRefFilter] = useState("All references");
  const [referenceSuggestion, setReferenceSuggestion] =
    useState<ReferenceSuggestion>();
  const [referenceUploadProjectId, setReferenceUploadProjectId] = useState<
    string | null
  >(null);
  const [voiceReference, setVoiceReference] = useState<ReferenceImage | null>(
    null,
  );
  const [referenceSettings, setReferenceSettings] =
    useState<ReferenceImage | null>(null);
  const [referenceDeleteBlock, setReferenceDeleteBlock] = useState<{
    referenceId: string;
    projects: Array<{ id: string; title: string }>;
  } | null>(null);
  const [referenceDeleteError, setReferenceDeleteError] = useState("");
  const [deletingReferenceId, setDeletingReferenceId] = useState<string | null>(
    null,
  );
  const voicePreviewAudio = useRef<HTMLAudioElement | null>(null);
  const [previewingReferenceVoiceId, setPreviewingReferenceVoiceId] = useState<
    string | null
  >(null);
  const [loadingReferenceVoiceId, setLoadingReferenceVoiceId] = useState<
    string | null
  >(null);
  const [listView, setListView] = useState(false);
  const mobileNav = useStudioStore((s) => s.mobileNav);
  const setMobileNav = useStudioStore((s) => s.setMobileNav);
  const isMobile = useStudioStore((s) => s.isMobile);
  const setIsMobile = useStudioStore((s) => s.setIsMobile);
  const navRef = useRef<HTMLElement>(null);
  const sequenceStickyBoundaryRef = useRef<HTMLDivElement>(null);
  const describeListRef = useRef<ToolVideoListHandle>(null);
  const enhanceListRef = useRef<ToolVideoListHandle>(null);
  const [sequenceStickyStartY, setSequenceStickyStartY] = useState(
    Number.MAX_SAFE_INTEGER,
  );
  const [fullStoryBlockNudge, setFullStoryBlockNudge] = useState(false);
  const [storyRun, setStoryRun] = useState<StoryRun | null>(null);
  const [storyRunStarting, setStoryRunStarting] = useState(false);
  const [fullStorySelection, setFullStorySelection] = useState<string[]>([]);
  const storyRunAdvancingRef = useRef<string | null>(null);
  const storyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [storyAtBottom, setStoryAtBottom] = useState(false);
  // Jobs with a polling loop running; one loop per job, however often the
  // story run or a reload asks to follow it.
  const followedJobsRef = useRef(new Set<string>());
  const notice = useStudioStore((s) => s.notice);
  const noticeKind = useStudioStore((s) => s.noticeKind);
  const noticeId = useStudioStore((s) => s.noticeId);
  const toastRef = useRef<HTMLDivElement>(null);
  const { scrollY } = useScroll();
  const [saveError, setSaveError] = useState("");
  const [narrationVoiceProgress, setNarrationVoiceProgress] = useState<{ done: number; total: number } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [settingsAction, setSettingsAction] = useState<
    "duplicate" | "publish" | "delete" | null
  >(null);
  const [libraryError, setLibraryError] = useState("");
  const [libraryLoading, setLibraryLoading] = useState(false);
  const libraryRequestVersion = useRef(0);
  const [libraryLoadedForUserId, setLibraryLoadedForUserId] = useState<
    string | null
  >(null);
  const ready = useStudioStore((s) => s.ready);
  const setReady = useStudioStore((s) => s.setReady);
  const saveQueue = useRef(Promise.resolve());
  const creatingMotionProject = useRef(false);
  const deletingOrDeletedProjects = useRef(new Set<string>());
  // Last state known to match the database, keyed by project id. Project
  // objects are replaced immutably on edit, so identity is the change signal.
  // Without this the autosave rewrote every project whenever the reference
  // library finished loading, letting one project's incomplete in-memory state
  // reach the database with no user action.
  const persisted = useRef(new Map<string, Project>());
  const notify = useStudioStore((s) => s.notify);
  const walletRefreshRevision = useRef(0);
  const refreshWallet = useCallback(
    async (force = true) => {
      if (!userId || !supabase) return;
      const ticket = ++walletRefreshRevision.current;
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session || data.session.user.id !== userId) return;
        const balance = await loadWallet(
          userId,
          data.session.access_token,
          force,
        );
        if (ticket === walletRefreshRevision.current) setWallet(balance);
      } catch {
        /* Keep the last balance; billing still validates server-side. */
      }
    },
    [userId],
  );
  useEffect(() => {
    queueMicrotask(() => void refreshWallet(false));
    const revision = walletRefreshRevision;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      timer = setTimeout(() => void refreshWallet(), 100);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("weavemotion:wallet-changed", refresh);
    return () => {
      clearTimeout(timer);
      revision.current++;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("weavemotion:wallet-changed", refresh);
    };
  }, [refreshWallet]);
  // Notice timer cleanup handled by the store.
  useEffect(() => {
    const toast = toastRef.current;
    if (notice && toast?.showPopover) toast.showPopover();
  }, [notice, noticeId]);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 720px)");
    const visualViewport = window.visualViewport;
    const update = () => {
      // Read the same media query that controls the stylesheet. Browser device
      // emulation occasionally skips its change event, so observe the root
      // layout too and clear the mobile-only animation state on desktop.
      const mobile = media.matches;
      setIsMobile(mobile);
      if (!mobile) {
        setMobileNav(false);
        setSequenceStickyStartY(Number.MAX_SAFE_INTEGER);
      }
    };
    const layoutObserver = new ResizeObserver(update);
    layoutObserver.observe(document.documentElement);
    update();
    media.addEventListener("change", update);
    window.addEventListener("resize", update);
    visualViewport?.addEventListener("resize", update);
    return () => {
      layoutObserver.disconnect();
      media.removeEventListener("change", update);
      window.removeEventListener("resize", update);
      visualViewport?.removeEventListener("resize", update);
    };
  }, []);
  useEffect(() => {
    if (!mobileNav || !isMobile) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    navRef.current?.querySelector<HTMLElement>("button, a[href]")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileNav(false);
        return;
      }
      if (event.key !== "Tab") return;
      const controls = navRef.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), a[href]",
      );
      if (!controls?.length) return;
      const first = controls[0],
        last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [mobileNav, isMobile]);

  useEffect(() => {
    const syncRoute = () => {
      const next = readStudioRoute(new URL(window.location.href));
      if (/^#\/?(project|projects|library)(\/|$)/.test(window.location.hash))
        window.history.replaceState(null, "", studioUrl(next));
      setRoute(next);
    };
    syncRoute();
    window.addEventListener("hashchange", syncRoute);
    window.addEventListener("popstate", syncRoute);
    return () => {
      window.removeEventListener("hashchange", syncRoute);
      window.removeEventListener("popstate", syncRoute);
    };
  }, []);

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    if (!userId || !supabase) {
      queueMicrotask(() => {
        if (active) {
          setReady(true);
          markStudioReady("summaries-ready");
        }
      });
      return () => {
        active = false;
      };
    }
    queueMicrotask(() => {
      if (active) {
        setReady(false);
        setSaveError("");
      }
    });
    // Existing projects render independently of optional example preparation.
    // Refresh summaries only after successful seeding, keeping the list visible.
    const client = supabase;
    const initialSummaries = traceStudioRequest(
      "summaries",
      loadProjectSummaries(client, userId),
    );
    void (async () => {
      const { data } = await client.auth.getSession();
      if (!active || !data.session) return;
      const response = await fetch("/api/showcase/seed", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session.access_token}` },
      });
      if (!active || !response.ok) return;
      await initialSummaries;
      if (!active) return;
      const refreshed = await loadProjectSummaries(client, userId);
      if (active) setSummaries(refreshed);
    })().catch(() => undefined);
    void initialSummaries
      .then((saved) => {
        if (!active) return;
        setSummaries(saved);
      })
      .catch((error: unknown) => {
        if (active)
          setSaveError(
            error instanceof Error
              ? error.message
              : "Your projects could not be loaded from Supabase.",
          );
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, [authReady, userId]);

  // Keep cards current when work finishes, including work started in another tab.
  useEffect(() => {
    if (!authReady || !userId || !supabase || route.view !== "projects") return;
    const client = supabase;
    let active = true;
    let refreshing = false;
    async function refresh() {
      if (refreshing || document.visibilityState === "hidden") return;
      refreshing = true;
      try {
        const saved = await loadProjectSummaries(client, userId!);
        if (active) setSummaries(saved);
      } catch {
        // Keep the last known cards visible during a temporary connection issue.
      } finally {
        refreshing = false;
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [authReady, userId, route.view]);

  useEffect(() => {
    if (authReady) markStudioReady("account-ready");
    if (ready && userId) markStudioReady("project-list-visible");
  }, [authReady, ready, userId]);

  // Keep the request effect independent of local edits and token refreshes.
  const latest = useRef({ projects, references });
  useEffect(() => {
    latest.current = { projects, references };
  }, [projects, references]);
  // Critical actions such as regeneration must not race the delayed autosave.
  // Write the exact revision through the same queue before an API route reloads
  // the project, otherwise that reload can restore an older prompt snapshot.
  const persistProjectNow = useCallback(
    async (next: Project) => {
      if (!userId || !supabase || next.sample || next.draftOnly) return;
      const client = supabase;
      const pending = saveQueue.current.then(async () => {
        if (deletingOrDeletedProjects.current.has(next.id))
          throw new Error("This project is being deleted or has been deleted.");
        await saveAccountProject(
          client,
          userId,
          next,
          latest.current.references,
          persisted.current.get(next.id),
        );
        persisted.current.set(next.id, next);
      });
      saveQueue.current = pending.then(() => {}).catch(() => {});
      await pending;
    },
    [userId],
  );
  const selectedProjectId =
    route.view === "studio" || route.view === "library"
      ? route.projectId
      : undefined;
  useEffect(() => {
    if (
      !authReady ||
      !userId ||
      !supabase ||
      !selectedProjectId ||
      selectedProjectId === "sample-forest"
    )
      return;
    let active = true;
    const client = supabase;
    queueMicrotask(() => {
      if (active) {
        setProjectError("");
        setLoadedProjectId(undefined);
      }
    });
    const localProject = latest.current.projects.find(
      (item) => item.id === selectedProjectId,
    );
    if (localProject?.draftOnly) {
      setLoadedProjectId(localProject.id);
      setClipId(localProject.clips[0]?.id ?? "");
      markStudioReady("project-data-ready");
      return;
    }
    const selectedNeedsSave = Boolean(
      localProject &&
      !localProject.sample &&
      persisted.current.get(localProject.id) !== localProject,
    );
    // A new project has no database row yet. Save that one project and use the
    // local version; do not re-read every project after saving. Existing
    // projects load only when navigating to them (or choosing Retry), while
    // the autosave effect below persists edits without a detail reload.
    const request =
      selectedNeedsSave && localProject
        ? saveQueue.current.then(async () => {
            if (deletingOrDeletedProjects.current.has(localProject.id)) return;
            if (persisted.current.get(localProject.id) !== localProject) {
              await saveAccountProject(
                client,
                userId,
                localProject,
                latest.current.references,
                persisted.current.get(localProject.id),
              );
              persisted.current.set(localProject.id, localProject);
            }
            return localProject;
          })
        : Promise.resolve(undefined);
    if (selectedNeedsSave)
      saveQueue.current = request.then(() => {}).catch(() => {});
    void request
      .then((saved) =>
        saved
          ? [saved]
          : traceStudioRequest(
              "project-detail",
              loadAccountProject(client, userId, selectedProjectId),
            ),
      )
      .then((saved) => {
        if (!active || deletingOrDeletedProjects.current.has(selectedProjectId)) return;
        const loaded = saved[0];
        if (!loaded)
          throw new Error(
            "This project is unavailable or belongs to another account.",
          );
        persisted.current.set(loaded.id, loaded);
        setProjects((current) => [
          ...current.filter((p) => p.id !== loaded.id),
          loaded,
        ]);
        setClipId(loaded.clips[0]?.id ?? "");
        setLoadedProjectId(loaded.id);
        markStudioReady("project-data-ready");
      })
      .catch((error: unknown) => {
        if (active)
          setProjectError(
            error instanceof Error
              ? error.message
              : "This project could not be loaded. Try again.",
          );
      });
    return () => {
      active = false;
    };
  }, [authReady, userId, selectedProjectId, loadAttempt]);

  useEffect(() => {
    if (!ready || !userId || !supabase) return;
    const client = supabase;
    const changed = projects.filter(
      (item) => !item.sample && !item.draftOnly && persisted.current.get(item.id) !== item,
    );
    if (!changed.length) return;
    const timer = setTimeout(() => {
      saveQueue.current = saveQueue.current
        .then(async () => {
          // One project that cannot be saved must not stop the others.
          let failed = false;
          let failure: unknown;
          for (const changedItem of changed) {
            // The timer may belong to an older render. Resolve the newest
            // project by id at execution time so it can never overwrite a
            // revision that was saved after this timer was scheduled.
            const item = latest.current.projects.find(
              (project) => project.id === changedItem.id,
            );
            if (!item || item.sample || deletingOrDeletedProjects.current.has(item.id) ||
                persisted.current.get(item.id) === item)
              continue;
            try {
              await saveAccountProject(
                client,
                userId,
                item,
                latest.current.references,
                persisted.current.get(item.id),
              );
              persisted.current.set(item.id, item);
            } catch (error) {
              if (!failed) failure = error;
              failed = true;
            }
          }
          if (failed) throw failure;
        })
        .then(() => setSaveError(""))
        .catch((error: unknown) =>
          setSaveError(
            errorMessage(error, "Your project could not be saved to Supabase."),
          ),
        );
    }, 800);
    return () => clearTimeout(timer);
  }, [projects, ready, references, userId]);

  const loadLibrary = useCallback(async () => {
    if (!userId || !supabase) return;
    const requestVersion = ++libraryRequestVersion.current;
    setLibraryLoading(true);
    setLibraryError("");
    try {
      const { data, error } = await supabase
        .from(REFERENCE_TABLE)
        .select(
          "id,name,slug,description,storage_path,voice_storage_path,platform_voice_id,platform_voice_name,user_voice_id,user_voice_name,category",
        )
        .eq("owner_id", userId)
        .is("archived_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const client = supabase;
      const missingVoiceNames = data
        .filter((row) => row.platform_voice_id && !row.platform_voice_name)
        .map((row) => row.platform_voice_id as string);
      const platformVoiceNames = new Map<string, string>();
      if (missingVoiceNames.length) {
        const session = await client.auth.getSession();
        const access = session.data.session?.access_token;
        if (access) {
          const voices = await loadPlatformCatalog(userId, access);
          for (const voice of voices)
            platformVoiceNames.set(voice.id, voice.name);
        }
      }
      const accountReferences = data.map((row) => {
        const voiceStoragePath = row.voice_storage_path as string | null;
        const platformVoiceId = row.platform_voice_id as string | null;
        const platformVoiceName =
          (row.platform_voice_name as string | null) ??
          (platformVoiceId
            ? platformVoiceNames.get(platformVoiceId)
            : undefined);
        const userVoiceId = row.user_voice_id as string | null;
        const userVoiceName = row.user_voice_name as string | null;
        return {
          id: row.id,
          name: row.name,
          slug: row.slug,
          description: row.description,
          category:
            row.category === "Location" || row.category === "Object"
              ? row.category
              : "Character",
          ...(String(row.storage_path).startsWith("r2:")
            ? { storagePath: String(row.storage_path) }
            : {}),
          url: String(row.storage_path).startsWith("r2:")
            ? publicR2MediaUrl(String(row.storage_path))
            : client.storage
                .from(REFERENCE_BUCKET)
                .getPublicUrl(row.storage_path).data.publicUrl,
          ...(voiceStoragePath
            ? { voiceStoragePath }
            : platformVoiceId
              ? {
                  voiceStoragePath: `platform/${platformVoiceId}/voice.wav`,
                  platformVoiceId,
                  ...(platformVoiceName ? { platformVoiceName } : {}),
                }
              : userVoiceId
                ? {
                    voiceStoragePath: `personal/${userVoiceId}/voice.wav`,
                    userVoiceId,
                    ...(userVoiceName ? { userVoiceName } : {}),
                  }
                : {}),
        };
      });
      if (requestVersion !== libraryRequestVersion.current) return;
      setReferences([...accountReferences, ...sampleReferences]);
    } catch (err) {
      if (requestVersion !== libraryRequestVersion.current) return;
      setLibraryError(
        err instanceof Error
          ? err.message
          : typeof err === "object" &&
              err &&
              "message" in err &&
              typeof err.message === "string"
            ? err.message
            : "Your reference library could not be loaded.",
      );
    } finally {
      if (requestVersion === libraryRequestVersion.current) {
        setLibraryLoading(false);
        setLibraryLoadedForUserId(userId);
      }
    }
  }, [userId]);
  useEffect(() => {
    // References belong to the account, not the selected project. Keep this
    // workspace's loaded library across navigation; mutations update it below
    // and the retry action explicitly reloads it. Workspace is keyed by user ID.
    if (userId) queueMicrotask(() => void loadLibrary());
  }, [userId, loadLibrary]);

  const project = projects.find(
    (p) =>
      p.id === route.projectId &&
      (p.sample || p.draftOnly || loadedProjectId === route.projectId || p.id === selectedProjectId),
  );
  const settingsProject = project ?? quickSettingsProject;
  const clip = project?.clips.find((c) => c.id === clipId) ?? project?.clips[0];
  const tab = route.tab === "clips" && project && project.clips.length === 0 ? "story" : (route.tab ?? "clips");
  const sequenceScale = useTransform(
    scrollY,
    [sequenceStickyStartY, sequenceStickyStartY + 132],
    reduceMotion ? [1, 1] : [1, 0.5],
  );
  const sequenceWidth = useTransform(
    sequenceScale,
    (scale) => `${100 / scale}vw`,
  );
  useLayoutEffect(() => {
    const boundary = sequenceStickyBoundaryRef.current;
    if (!isMobile || !boundary || tab !== "clips") {
      setSequenceStickyStartY(Number.MAX_SAFE_INTEGER);
      return;
    }
    const measure = () =>
      setSequenceStickyStartY(
        boundary.getBoundingClientRect().top + window.scrollY,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(boundary);
    return () => observer.disconnect();
  }, [isMobile, project?.id, tab]);
  function selectClip(nextId: string) {
    if (!project || !clip || nextId === clip.id) {
      setClipId(nextId);
      return;
    }
    const currentIndex = project.clips.findIndex((item) => item.id === clip.id);
    const nextIndex = project.clips.findIndex((item) => item.id === nextId);
    if (nextIndex >= 0 && currentIndex >= 0) {
      setClipTransitionDirection(nextIndex > currentIndex ? 1 : -1);
    }
    setClipId(nextId);
  }
  function navigate(next: Route) {
    window.history.pushState(null, "", studioUrl(next));
    setRoute(next);
    setQuery("");
    setMobileNav(false);
  }
  function saveProject(next: Project) {
    // Keep timer and action handlers in step with React's pending state; the
    // autosave queue must never observe an earlier project object.
    latest.current = {
      ...latest.current,
      projects: latest.current.projects.map((project) =>
        project.id === next.id ? next : project,
      ),
    };
    setProjects((prev) => prev.map((p) => (p.id === next.id ? next : p)));
  }
  const storyRunActive = storyRun?.status === "running";
  const activeStoryClipId = storyRunActive ? storyRun.active_clip_id : null;
  const renderStateFor = (clipId: string) =>
    renders[clipId] ??
    (activeStoryClipId === clipId ? { status: "running" } : undefined);
  const isRendering = (clipId: string) =>
    ["preparing", "queued", "running"].includes(
      renderStateFor(clipId)?.status ?? "",
    );
  const readyStoryClips = storyReadyPrefix(
    project?.clips ?? [],
    references
      .filter((reference) => project?.referenceIds.includes(reference.id))
      .map((reference) => reference.id),
    references,
    project?.kind,
    project?.defaultNarratorVoice,
  );
  const readyStoryIds = new Set(
    readyStoryClips.map((candidate) => candidate.id),
  );
  const fullStoryBlockReason = aiBusy
    ? "Wait for the active prompt update to finish."
    : project?.clips.some((candidate) => isRendering(candidate.id))
      ? "Wait for the active render to finish."
      : !readyStoryClips.length
        ? ((project?.clips[0]
            ? storyClipBlockReason(
                project.clips[0],
                references
                  .filter((reference) =>
                    project.referenceIds.includes(reference.id),
                  )
                  .map((reference) => reference.id),
                references,
                project.kind,
                project.defaultNarratorVoice,
              )
            : null) ??
          "Resolve the first clip’s prompt and references before generating.")
        : undefined;
  const fullStoryStopping = Boolean(storyRunActive && storyRun?.stop_requested);
  const fullStoryButtonDisabled =
    storyRunStarting ||
    fullStoryStopping ||
    (!storyRunActive && Boolean(fullStoryBlockReason));
  const activeStoryClip = activeStoryClipId
    ? project?.clips.find((candidate) => candidate.id === activeStoryClipId)
    : undefined;
  const activeStoryClipNumber = activeStoryClip
    ? (project?.clips.findIndex(
        (candidate) => candidate.id === activeStoryClip.id,
      ) ?? -1) + 1
    : 0;
  const savedStoryError = storyRun?.error_message;
  const currentStoryError =
    savedStoryError ===
      "Add narration text and compile this clip before generating." ||
    savedStoryError === MISSING_NARRATION_MESSAGE ||
    savedStoryError === CONFLICTING_NARRATION_MESSAGE
      ? project?.clips
          .map((clip) => narrationGenerationError(project.kind, clip))
          .find(Boolean)
      : savedStoryError;
  const fullStoryMessage = storyRun?.status === "paused_funds" ? `Story paused before clip ${(project?.clips.findIndex(c=>c.id===storyRun.active_clip_id) ?? -1)+1 || storyRun.next_position}. ${storyRun.error_message ?? "Add funds to resume."}` : storyRunStarting
    ? "Saving your full-story run…"
    : storyRunActive
      ? storyRun.stop_requested
        ? "Stopping after the current clip finishes."
        : activeStoryClip
          ? `Generating clip ${activeStoryClipNumber} of ${project?.clips.length ?? 0} — ${activeStoryClip.title}. You can safely reload this page.`
          : "Full-story generation is saved. You can safely reload this page."
      : storyRun?.status === "failed" && currentStoryError &&
          !storyRunFailureResolved(storyRun, project?.clips)
        ? `Full-story generation stopped: ${currentStoryError}`
        : fullStoryBlockReason;
  // A worker can finish and publish its file while a RunPod status read is
  // delayed or expires. The clip row is the durable source of truth in that
  // case, so reconcile it before showing an error that would force a reload.
  const reconcileCompletedRender = useCallback(
    async (clipId: string, projectId: string) => {
      const client = supabase;
      if (!client || !userId) return false;
      const { data: clip, error } = await client
        .from(CLIP_TABLE)
        .select("status,video_url")
        .eq("owner_id", userId)
        .eq("id", clipId)
        .eq("project_id", projectId)
        .maybeSingle();
      const storagePath = clip?.video_url;
      if (error || clip?.status !== "validated" || !storagePath) return false;
      const { data: edit, error: editError } = await client
        .from("comfyTR_clip_video_edits")
        .select("*")
        .eq("owner_id", userId)
        .eq("clip_id", clipId)
        .eq("source_path", storagePath)
        .maybeSingle();
      if (editError) return false;
      const videoEdit = videoEditForSource(client, edit, storagePath);
      const currentProject = latest.current.projects.find(
        (item) => item.id === projectId,
      );
      const currentClip = currentProject?.clips.find(
        (item) => item.id === clipId,
      );
      if (
        currentProject &&
        usesElevenNarration(currentProject) &&
        !videoEdit?.backgroundSounds?.some(
          (sound) =>
            sound.soundId === currentClip?.narratorVoice?.audio?.soundId,
        )
      )
        return false;
      const publicUrl = publicVideoForClient(client, storagePath);
      if (!publicUrl) return false;
      setProjects((current) =>
        current.map((item) =>
          item.id !== projectId
            ? item
            : {
                ...item,
                updatedAt: new Date().toISOString(),
                clips: item.clips.map((candidate) =>
                  candidate.id !== clipId
                    ? candidate
                    : {
                        ...candidate,
                        status: "validated" as const,
                        videoUrl: publicUrl,
                        videoStoragePath: storagePath,
                        videoEdit,
                      },
                ),
              },
        ),
      );
      return true;
    },
    [userId],
  );
  function markProjectRendered(projectId: string) {
    setProjects((current) =>
      current.map((item) =>
        item.id === projectId && !item.firstRenderStartedAt
          ? { ...item, firstRenderStartedAt: new Date().toISOString() }
          : item,
      ),
    );
  }

  function modifyProject(patch: Partial<Project>) {
    if (
      project &&
      (patch.ratio || patch.style || patch.quality || patch.motionAdapter) &&
      (!canChangeProjectSettings(project) ||
        project.clips.some((c) => isRendering(c.id)))
    ) {
      notify(
        "Create a new project version to change output settings after its first render.",
      );
      return;
    }
    if (project)
      saveProject({
        ...project,
        ...patch,
        updatedAt: new Date().toISOString(),
      });
  }
  async function changeNarratorVoice(voice: Project["defaultNarratorVoice"]) {
    if (!project) return;
    const next = { ...project, defaultNarratorVoice: voice, updatedAt: new Date().toISOString() };
    modifyProject({ defaultNarratorVoice: voice });
    if (!voice || voice.engine !== "elevenlabs") return;
    const clips = project.clips.filter((candidate) => {
      const mode = clipVoiceMode(project, candidate);
      return mode === "narration" || mode === "mixed";
    });
    if (!clips.length || !supabase) return;
    setNarrationVoiceProgress({ done: 0, total: clips.length });
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      if (!token) throw new Error("Your session expired. Sign in again and retry.");
      await persistProjectNow(next);
      let done = 0;
      for (const candidate of clips) {
        const response = await fetch(`/api/narration/clips/${candidate.id}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error ?? "Narration audio could not be updated.");
        }
        const result = await response.json();
        const current = latest.current.projects.find((item) => item.id === project.id) ?? next;
        const updated = { ...current, clips: current.clips.map((item) => item.id === candidate.id ? { ...item, narratorVoice: result.narratorVoice, narrationText: result.narratorVoice?.audio?.text ?? item.narrationText } : item), updatedAt: new Date().toISOString() };
        saveProject(updated);
        done += 1;
        setNarrationVoiceProgress({ done, total: clips.length });
      }
      const current = latest.current.projects.find((item) => item.id === project.id);
      if (current) await persistProjectNow(current);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Narration audio could not be updated.");
    } finally {
      setNarrationVoiceProgress(null);
    }
  }
  async function resolveReference(name: string, image?: ReferenceImage) {
    if (!project) return;

    if (project.clips.some((c) => isRendering(c.id))) {
      notify("Wait for the current render before changing references.");
      return;
    }
    try {
      const current =
        latest.current.projects.find((item) => item.id === project.id) ??
        project;
      const next = rebindProjectReferences(resolveSuggestedReference(current, name, image), image ? [image, ...references.filter(ref => ref.id !== image.id)] : references);
      saveProject(next);
      await persistProjectNow(next);
      notify(
        image
          ? "Image link saved. Choose Update prompt on each affected clip before generating."
          : "Suggestion removal saved.",
      );
    } catch (error) {
      notify(errorMessage(error, "Could not update references."), "error");
    }
  }
  async function generateSuggestedReference(
    projectId: string,
    suggestion: { name: string; description: string; category?: string },
  ): Promise<{ refId: string }> {
    if (!supabase || !user)
      throw new Error("Sign in to generate reference images.");
    if (project && isDemoProject(project)) {
      await demoGenerateReference(project, suggestion.name);
      setProjects((current) => current.map((p) => p.id === projectId ? { ...p, updatedAt: new Date().toISOString() } : p));
      throw new Error("Generated images are unavailable in sample projects.");
    }
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new Error("Sign in to generate reference images.");
    const response = await fetch("/api/references/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session.access_token}`,
      },
      body: JSON.stringify({ projectId, suggestion }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        typeof result.error === "string"
          ? result.error
          : "Could not generate the reference image.",
      );
    const [refreshed] = await loadAccountProject(supabase, user.id, projectId);
    if (refreshed) {
      setProjects((current) =>
        current.map((item) => (item.id === projectId ? refreshed : item)),
      );
      persisted.current.set(projectId, refreshed);
    }
    void loadLibrary();
    if (typeof (result as { refId?: unknown }).refId !== "string") throw new Error("The reference image was created but could not be attached.");
    return { refId: (result as { refId: string }).refId };
  }

  const motionAccessToken = useCallback(async () => {
    if (!supabase) throw new Error("Sign in to continue.");
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new Error("Sign in to continue.");
    return data.session.access_token;
  }, []);

  async function generateAllSuggestedReferences(projectId: string) {
    if (!supabase || !user)
      throw new Error("Sign in to generate reference images.");
    if (project && isDemoProject(project)) {
      const names = project.clips.flatMap((c) => (c.suggestedReferences ?? []).map((s) => s.name));
      for (const name of names) await demoGenerateReference(project, name);
      setProjects((current) => current.map((p) => p.id === projectId ? { ...p, updatedAt: new Date().toISOString() } : p));
      return;
    }
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new Error("Sign in to generate reference images.");
    const response = await fetch("/api/internal/attach-references", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session.access_token}`,
      },
      body: JSON.stringify({ projectId }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        typeof result.error === "string"
          ? result.error
          : "Could not generate all reference images.",
      );
    const [refreshed] = await loadAccountProject(supabase, user.id, projectId);
    if (refreshed) {
      setProjects((current) =>
        current.map((item) => (item.id === projectId ? refreshed : item)),
      );
      persisted.current.set(projectId, refreshed);
    }
    void loadLibrary();
    const attached =
      typeof result.result?.attached === "number" ? result.result.attached : 0;
    const failed =
      typeof result.result?.failed === "number" ? result.result.failed : 0;
    if (failed)
      notify(
        `${attached ? `${attached} reference image${attached === 1 ? "" : "s"} added. ` : ""}Some suggested images need your attention.`,
        "error",
      );
    else
      notify(
        attached
          ? `${attached} suggested reference image${attached === 1 ? "" : "s"} added.`
          : "Your suggested images are already linked.",
      );
  }

  // Keep the old name as an alias so existing call-sites still work.
  async function retrySuggestedReferenceImages(projectId: string) {
    return generateAllSuggestedReferences(projectId);
  }
  // Polling is what ingests a finished render: the status route copies the video
  // out of RunPod into permanent storage. Keeping it in a named function means a
  // render can be picked back up after a reload instead of being stranded, and
  // the session is re-read each pass so a token refresh mid-render cannot 401.
  const followRender = useCallback(
    async (jobId: string, clipId: string, projectId: string) => {
      const client = supabase;
      if (!client || followedJobsRef.current.has(jobId)) return;
      followedJobsRef.current.add(jobId);
      toolDebug("render", "info", "follow started", jobId, { clipId, projectId });
      let lastLogged = "";
      try {
        for (;;) {
          let result: Record<string, unknown>;
          try {
            const { data } = await client.auth.getSession();
            if (!data.session) throw new Error("Sign in to generate clips.");
            const statusResponse = await readRenderStatus(() =>
              fetch(`/api/renders?jobId=${encodeURIComponent(jobId)}`, {
                headers: {
                  Authorization: `Bearer ${data.session.access_token}`,
                },
                cache: "no-store",
              }),
            );
            result = await statusResponse.json();
            if (!statusResponse.ok)
              throw new Error(
                typeof result.error === "string"
                  ? result.error
                  : "Render status could not be read.",
              );
          } catch (statusError) {
            toolDebug("render", "warn", "status read failed", jobId, {
              error: statusError instanceof Error ? statusError.message : String(statusError),
              transient: isTransientRenderStatusError(statusError),
            });
            if (!isTransientRenderStatusError(statusError)) {
              if (await reconcileCompletedRender(clipId, projectId)) {
                setRenders((current) => ({
                  ...current,
                  [clipId]: { jobId, status: "completed" },
                }));
                notify(
                  "Your clip is ready. Regenerate it or continue to the next clip.",
                );
                return;
              }
              throw statusError;
            }
            setRenders((current) => ({
              ...current,
              [clipId]: {
                ...current[clipId],
                jobId,
                status:
                  current[clipId]?.status === "running" ? "running" : "queued",
              },
            }));
            await new Promise((resolve) => setTimeout(resolve, 10_000));
            continue;
          }
          {
            // Log each change of status/stage/handoff state, not every poll.
            const progress = result.progress as RenderProgress | null | undefined;
            const snapshot = {
              status: result.status ?? null, stage: progress?.stage ?? null,
              handoff: progress?.handoff_status ?? null, step: progress?.step ?? null,
              error: result.error_message ?? null,
            };
            const key = JSON.stringify({ ...snapshot, step: snapshot.stage === "sampling" ? null : snapshot.step });
            if (key !== lastLogged) {
              lastLogged = key;
              toolDebug("render", snapshot.status === "failed" ? "error" : "info", "status changed", jobId, snapshot);
            }
          }
          if (result.status === "failed" || result.status === "cancelled")
            throw new Error(
              typeof result.error_message === "string"
                ? result.error_message
                : "The render failed.",
            );
          if (result.status === "completed") {
            const seconds = renderSeconds(
              result.created_at,
              result.completed_at,
            );
            if (seconds !== null)
              setRenderDurations((current) => ({
                ...current,
                [clipId]: seconds,
              }));
            if (await reconcileCompletedRender(clipId, projectId)) {
              setRenders((current) => ({
                ...current,
                [clipId]: { jobId, status: "completed",rentalChargeCents:typeof result.rental_charge_cents === "number" ? result.rental_charge_cents : undefined },
              }));
              notify(
                "Your clip is ready. Regenerate it or continue to the next clip.",
              );
              return;
            }
            const completedProject = latest.current.projects.find(
              (item) => item.id === projectId,
            );
            if (completedProject && usesElevenNarration(completedProject)) {
              // The original can arrive before narration/subtitle processing commits.
              // Keep following the saved render rather than playing its native voice.
              setRenders((current) => ({
                ...current,
                [clipId]: {
                  ...current[clipId],
                  jobId,
                  status: "running",
                  progress: {
                    stage: "saving",
                    started_at: String(result.created_at),
                    updated_at: new Date().toISOString(),
                  },
                },
              }));
              await new Promise((resolve) => setTimeout(resolve, 4000));
              continue;
            }
            setProjects((current) =>
              current.map((item) =>
                item.id !== projectId
                  ? item
                  : {
                      ...item,
                      updatedAt: new Date().toISOString(),
                      clips: item.clips.map((candidate) =>
                        candidate.id === clipId
                          ? {
                              ...candidate,
                              status: "validated" as const,
                              videoUrl:
                                typeof result.videoUrl === "string"
                                  ? result.videoUrl
                                  : undefined,
                              videoStoragePath:
                                typeof result.videoStoragePath === "string"
                                  ? result.videoStoragePath
                                  : undefined,
                              videoAssetId:
                                typeof result.videoAssetId === "string"
                                  ? result.videoAssetId
                                  : undefined,
                            }
                          : candidate,
                      ),
                    },
              ),
            );
            setRenders((current) => ({
              ...current,
              [clipId]: { jobId, status: "completed",rentalChargeCents:typeof result.rental_charge_cents === "number" ? result.rental_charge_cents : undefined },
            }));
            notify(
              "Your clip is ready. Regenerate it or continue to the next clip.",
            );
            return;
          }
          // Recover without a reload when ingestion succeeded but the job
          // record is temporarily still queued or running.
          if (await reconcileCompletedRender(clipId, projectId)) {
            setRenders((current) => ({
              ...current,
              [clipId]: { jobId, status: "completed" },
            }));
            notify(
              "Your clip is ready. Regenerate it or continue to the next clip.",
            );
            return;
          }
          setRenders((current) => ({
            ...current,
            [clipId]: {
              ...current[clipId],
              jobId,
              status:
                typeof result.status === "string" ? result.status : "queued",
              rentalSpeed: result.gpu_rental_id ? ((result.worker_metadata as { generation_speed?:string } | undefined)?.generation_speed === "fast" ? "fast" : "slow") : undefined,
              progress:
                (result.progress as RenderProgress | null | undefined) ?? null,
              startedAt:
                typeof result.created_at === "string"
                  ? result.created_at
                  : current[clipId]?.startedAt,
            },
          }));
          await new Promise((resolve) => setTimeout(resolve, 5000));
        }
      } catch (error) {
        const message = errorMessage(error, "The render failed.");
        toolDebug("render", "error", "render failed", jobId, { clipId, message });
        setRenders((current) => ({
          ...current,
          [clipId]: {
            ...current[clipId],
            jobId,
            status: "failed",
            error: message,
          },
        }));
        notify(message, "error");
      } finally {
        void refreshWallet();
        followedJobsRef.current.delete(jobId);
      }
    },
    [refreshWallet, notify, reconcileCompletedRender],
  );

  // A render survives the page that started it. RunPod keeps a finished result
  // for roughly half an hour, so re-attaching on load recovers a clip whose tab
  // was reloaded or closed; without this the GPU time is paid for and the video
  // is never ingested.
  useEffect(() => {
    if (
      !ready ||
      !userId ||
      !supabase ||
      !selectedProjectId ||
      selectedProjectId === "sample-forest"
    )
      return;
    const client = supabase;
    let active = true;
    void (async () => {
      const { data, error } = await client
        .from(RENDER_JOB_TABLE)
        // Include the last worker report in the first render snapshot.  The
        // follow-up poll normally replaces this a moment later, but without it
        // a reload briefly (or indefinitely after a flaky connection) labels
        // an already-rendering Vast job as "Starting a GPU".
        .select(
          "id,clip_id,project_id,status,error_message,created_at,completed_at,progress",
        )
        .eq("owner_id", userId)
        .eq("project_id", selectedProjectId)
        .in("status", [
          "submitting",
          "queued",
          "running",
          "completed",
          "failed",
          "cancelled",
        ])
        .order("created_at", { ascending: false })
        .limit(200);
      if (error || !active || !data?.length) return;
      const durations: Record<string, number> = {};
      for (const job of data) {
        const seconds = renderSeconds(job.created_at, job.completed_at);
        if (
          job.status === "completed" &&
          seconds !== null &&
          !(String(job.clip_id) in durations)
        )
          durations[String(job.clip_id)] = seconds;
      }
      setRenderDurations((current) => ({ ...durations, ...current }));
      // Jobs are newest first. A clip can have failed historical attempts
      // followed by a later successful render, so hydrate only its newest job.
      // Otherwise an old failure can mask the finished video after a reload.
      const newestJobByClip = new Map<string, (typeof data)[number]>();
      for (const job of data) {
        const clipId = String(job.clip_id);
        if (!newestJobByClip.has(clipId)) newestJobByClip.set(clipId, job);
      }
      for (const job of Array.from(newestJobByClip.values()).filter(
        (row) => row.status !== "completed",
      )) {
        const clipId = String(job.clip_id);
        let alreadyFollowed = false;
        setRenders((current) => {
          alreadyFollowed = Boolean(current[clipId]);
          return alreadyFollowed
            ? current
            : {
                ...current,
                [clipId]: {
                  jobId: String(job.id),
                  status: String(job.status),
                  error:
                    typeof job.error_message === "string"
                      ? job.error_message
                      : undefined,
                  progress:
                    (job.progress as RenderProgress | null | undefined) ?? null,
                  startedAt: String(job.created_at),
                },
              };
        });
        if (
          alreadyFollowed ||
          !["submitting", "queued", "running"].includes(String(job.status))
        )
          continue;
        void followRender(String(job.id), clipId, String(job.project_id));
      }
    })();
    return () => {
      active = false;
    };
  }, [ready, userId, followRender, selectedProjectId]);

  // Delivery callbacks update the clip row directly. Realtime makes that
  // durable server-side event visible without waiting for the next job poll.
  useEffect(() => {
    if (
      !userId ||
      !supabase ||
      !selectedProjectId ||
      selectedProjectId === "sample-forest"
    )
      return;
    const client = supabase;
    const channel = client
      .channel(`clip-video:${selectedProjectId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: CLIP_TABLE,
          filter: `project_id=eq.${selectedProjectId}`,
        },
        (event) => {
          const row = event.new as Record<string, unknown>;
          const clipId = typeof row.id === "string" ? row.id : "";
          if (!clipId) return;
          // The initial render state makes local failures visible immediately.
          // This syncs durable revisions made by any session as well, so a
          // continuity-review warning appears and clears without a reload.
          setProjects((current) =>
            current.map((item) => {
              if (item.id !== selectedProjectId) return item;
              let changed = false;
              const clips = item.clips.map((candidate) => {
                if (candidate.id !== clipId) return candidate;
                const next: Clip = { ...candidate };
                if (
                  row.status === "draft" ||
                  row.status === "ready" ||
                  row.status === "validated"
                ) {
                  if (next.status !== row.status) {
                    next.status = row.status;
                    changed = true;
                  }
                }
                if (
                  typeof row.continuity_stale === "boolean" &&
                  next.continuityStale !== row.continuity_stale
                ) {
                  next.continuityStale = row.continuity_stale;
                  changed = true;
                }
                for (const [column, property] of [
                  ["pending_description", "pendingDescription"],
                  ["requested_change", "requestedChange"],
                  ["technical_prompt", "technicalPrompt"],
                ] as const) {
                  if (!(column in row)) continue;
                  const value =
                    typeof row[column] === "string" && row[column].trim()
                      ? (row[column] as string)
                      : undefined;
                  if (next[property] !== value) {
                    next[property] = value;
                    changed = true;
                  }
                }
                const savedClip = persisted.current
                  .get(item.id)
                  ?.clips.find((saved) => saved.id === clipId);
                const suggestionsPending =
                  JSON.stringify(candidate.suggestedReferences ?? []) !==
                  JSON.stringify(savedClip?.suggestedReferences ?? []);
                if (
                  Array.isArray(row.suggested_references) &&
                  !suggestionsPending
                ) {
                  const suggestions =
                    row.suggested_references as Clip["suggestedReferences"];
                  if (
                    JSON.stringify(next.suggestedReferences ?? []) !==
                    JSON.stringify(suggestions)
                  ) {
                    next.suggestedReferences = suggestions;
                    changed = true;
                  }
                }
                return next;
              });
              if (!changed) return item;
              const next = { ...item, clips };
              // This event represents a server-side change that is already saved.
              // Mark it durable only if no local edit is still waiting to be saved.
              if (persisted.current.get(item.id) === item)
                persisted.current.set(item.id, next);
              return next;
            }),
          );
          if (row.status === "validated" && typeof row.video_url === "string")
            void reconcileCompletedRender(clipId, selectedProjectId);
        },
      )
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [userId, selectedProjectId, reconcileCompletedRender]);

  // Stream generated reference images into the library one by one.
  // Only subscribed while generation is active; unsubscribes automatically
  // when generatingRefs becomes false (effect cleanup tears down the channel).
  useEffect(() => {
    if (
      !userId ||
      !supabase ||
      !selectedProjectId ||
      selectedProjectId === "sample-forest" ||
      !generatingRefs
    )
      return;
    const client = supabase;
    const channel = client
      .channel(`project-refs:${selectedProjectId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "comfyTR_project_references",
          filter: `project_id=eq.${selectedProjectId}`,
        },
        () => {
          void loadLibrary();
        },
      )
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [userId, selectedProjectId, generatingRefs, loadLibrary]);

  // Flip generatingRefs off as soon as no clip has an active suggestion.
  // The clip UPDATE subscription keeps suggestedReferences in sync, so this
  // fires within seconds of the last image landing or failing. A final
  // loadLibrary() ensures images that landed just before the channel tore
  // down are still picked up without a manual reload.
  useEffect(() => {
    if (!generatingRefs || !selectedProjectId) return;
    const p = projects.find((pr) => pr.id === selectedProjectId);
    if (!p) return;
    const anyActive = p.clips.some((c) =>
      (c.suggestedReferences ?? []).some(
        (s) =>
          suggestionProgress(s) !== "failed",
      ),
    );
    if (!anyActive) {
      setGeneratingRefs(false);
      void loadLibrary();
    }
  }, [projects, generatingRefs, selectedProjectId, loadLibrary]);

  const selectedProject = project;
  // `source` is passed right after a reset, when this render's
  // state still holds the copy loaded before it.
  async function generateClip(target: Clip,rentalId?:string,source?:Project) {
    const project = source ?? selectedProject;
    if (!project || !user || !supabase) {
      if (!user) setDialog("auth");
      return;
    }
    if (["preparing", "queued", "running"].includes(renders[target.id]?.status))
      return;
    if (libraryPending) {
      notify(
        "Your reference library is still loading. Please try again in a moment.",
      );
      return;
    }
    if (libraryError) {
      notify(
        "Your reference library could not be loaded. Reload the page and try again.",
      );
      return;
    }
    if (isDemoProject(project)) {
      await demoRender(project, target, setRenders);
      if (supabase && user) {
        const [refreshed] = await loadAccountProject(supabase, user.id, project.id);
        if (refreshed) {
          setProjects((current) => current.map((p) => (p.id === project.id ? refreshed : p)));
          persisted.current.set(project.id, refreshed);
        }
      }
      return;
    }
    setRenders((current) => ({
      ...current,
      [target.id]: { status: "preparing", startedAt: new Date().toISOString() },
    }));
    try {
      await persistProjectNow(project);
      const payload = await assembleH3Workflow(project, target, references);
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in to generate clips.");
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session.access_token}`,
      };
      toolDebug("render", "info", "generate clicked", { projectId: project.id, clipId: target.id, quality: target.quality ?? null });
      const response = await fetch("/api/renders", {
        method: "POST",
        headers,
        body: JSON.stringify({
          projectId: project.id,
          clipId: target.id, rentalId,
          ...payload,
        }),
      });
      const submitted = await response.json();
      toolDebug("render", response.ok ? "info" : "error", "submit response",
        typeof submitted.jobId === "string" ? submitted.jobId : "no-job", { httpStatus: response.status, status: submitted.status ?? null, error: submitted.error ?? null, clipId: target.id });
      if (!response.ok)
        throw new Error(submitted.error ?? "The render could not be started.");
      setRenders((current) => ({
        ...current,
        [target.id]: {
          ...current[target.id],
          jobId: submitted.jobId,
          status: "queued",
        },
      }));
      // Later renders reuse the GPU this one starts, so only the first warns.
      if (submitted.coldStart === true && Date.now() - coldStartNoticeShownAt.current > 60 * 60_000) {
        coldStartNoticeShownAt.current = Date.now();
        setColdStartNotice(true);
      }
      markProjectRendered(project.id);
      trackEvent("clip_render_requested", {
        project_kind: project.kind,
        clip_position:
          project.clips.findIndex((clip) => clip.id === target.id) + 1,
      });
      void refreshWallet();
      await followRender(submitted.jobId, target.id, project.id);
    } catch (error) {
      const message = errorMessage(error, "The render could not be started.");
      toolDebug("render", "error", "generate failed", { clipId: target.id, message });
      setRenders((current) => ({
        ...current,
        [target.id]: {
          ...current[target.id],
          status: "failed",
          error: message,
        },
      }));
      notify(message, "error");
    }
  }

  // Keyed on the project id, not the project object: the object changes on
  // every edit and progress update, and each change used to restart the story
  // watcher below (an immediate fetch plus a new realtime channel), which
  // produced a near-continuous stream of requests.
  const storyProjectId = project && !project.sample ? project.id : undefined;
  const storyUserId = user?.id;
  const refreshStoryRun = useCallback(async () => {
    if (!storyProjectId || !supabase || !storyUserId) return;
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const response = await fetch(
      `/api/story-runs?projectId=${encodeURIComponent(storyProjectId)}`,
      {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        cache: "no-store",
      },
    );
    const result = await response.json();
    if (response.ok) setStoryRun(result.run ?? null);
  }, [storyProjectId, storyUserId]);
  const storyRunStatusRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    storyRunStatusRef.current = storyRun?.status;
  }, [storyRun?.status]);
  useEffect(() => {
    if (!project?.story && storyTextareaRef.current) {
      storyTextareaRef.current.focus();
    }
  }, [project?.id]);

  const advanceStoryRun = useCallback(async () => {
    if (!project || !supabase || !user || storyRun?.status !== "running")
      return;
    if (storyRunAdvancingRef.current === storyRun.id) return;
    storyRunAdvancingRef.current = storyRun.id;
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      const response = await fetch("/api/story-runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({ projectId: project.id, action: "advance" }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "Could not continue the full story.");
      if (result.run) setStoryRun(result.run);
      // The server submits story clips itself (so a run continues with the page
      // closed); the page follows whichever job is active for live progress.
      if (
        result.action === "waiting" &&
        typeof result.activeJobId === "string" &&
        typeof result.clipId === "string"
      ) {
        const clipId = result.clipId;
        let alreadyFollowed = false;
        setRenders((current) => {
          alreadyFollowed =
            ["preparing", "queued", "running"].includes(
              current[clipId]?.status ?? "",
            ) && current[clipId]?.jobId === result.activeJobId;
          return alreadyFollowed
            ? current
            : {
                ...current,
                [clipId]: {
                  jobId: result.activeJobId,
                  status: "queued",
                  startedAt: new Date().toISOString(),
                },
              };
        });
        if (!alreadyFollowed) {
          markProjectRendered(project.id);
          void refreshWallet();
          await followRender(result.activeJobId, clipId, project.id);
        }
      } else if (result.action === "completed") {
        notify("Your full story is ready.");
      }
    } catch (error) {
      notify(
        errorMessage(error, "Could not continue the full story."),
        "error",
      );
    } finally {
      storyRunAdvancingRef.current = null;
      void refreshStoryRun();
    }
  }, [
    project,
    user,
    storyRun,
    refreshStoryRun,
    followRender,
    refreshWallet,
    notify,
  ]);

  // The server renders a full story whether or not this page follows every
  // clip (a dropped connection or a late-opened page misses some). When the
  // run ends, pull each clip's finished result so Merge and the clip list are
  // current without a reload. Read-only: nothing from this page is saved.
  const storyEndedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!storyRun || !project || storyRun.status === "running") return;
    const key = `${storyRun.id}:${storyRun.status}`;
    if (storyEndedRef.current === key) return;
    storyEndedRef.current = key;
    const unfinished = project.clips.filter(
      (clip) => clip.status !== "validated" || !clip.videoStoragePath,
    );
    queueMicrotask(() => {
      for (const clip of unfinished)
        void reconcileCompletedRender(clip.id, project.id);
    });
  }, [storyRun, project, reconcileCompletedRender]);

  async function startStoryRun(
    runProject = project,
    selectedClipIds?: string[], rentalId?:string, spendLimitCents?:number,
  ) {
    if (!runProject || !user || !supabase) {
      if (!user) setDialog("auth");
      return;
    }
    setStoryRunStarting(true);
    try {
      await persistProjectNow(runProject);
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in to generate a full story.");
      const response = await fetch("/api/story-runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          projectId: runProject.id,
          action: "start", rentalId, spendLimitCents,
          clipIds: selectedClipIds?.length
            ? selectedClipIds
            : storyReadyPrefix(
                runProject.clips,
                references
                  .filter((reference) =>
                    runProject.referenceIds.includes(reference.id),
                  )
                  .map((reference) => reference.id),
                references,
                runProject.kind,
                runProject.defaultNarratorVoice,
              )
                .filter((clip) => clip.status !== "validated" || !clip.videoUrl)
                .map((clip) => clip.id),
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "Could not start the full story.");
      setStoryRun(result.run ?? null);
      trackEvent("full_story_render_requested", {
        project_kind: runProject.kind,
        requested_clip_count:
          selectedClipIds?.length ??
          runProject.clips.filter(
            (clip) => clip.status !== "validated" || !clip.videoUrl,
          ).length,
        resumed: Boolean(result.resumed),
      });
      notify(
        result.resumed
          ? "Resuming the saved full-story run."
          : "Full-story generation started.",
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : error &&
              typeof error === "object" &&
              "message" in error &&
              typeof error.message === "string"
            ? error.message
            : "Could not start the full story.";
      notify(message, "error");
    } finally {
      setStoryRunStarting(false);
    }
  }

  function openFullStoryPicker() {
    if (!project) return;
    setFullStorySelection(
      project.clips
        .filter(
          (candidate) =>
            readyStoryIds.has(candidate.id) &&
            (candidate.status !== "validated" || !candidate.videoUrl),
        )
        .map((candidate) => candidate.id),
    );
    setDialog("full-story");
  }

  function toggleFullStoryClip(target: Clip, selected: boolean) {
    if (!project) return;
    const targetIndex = project.clips.findIndex(
      (candidate) => candidate.id === target.id,
    );
    const chains = chainIndexes(project.clips);
    const chain = chains[targetIndex];
    setFullStorySelection((current) => {
      const next = new Set(current);
      if (!selected) {
        project.clips.forEach((candidate, index) => {
          if (chains[index] === chain && index >= targetIndex)
            next.delete(candidate.id);
        });
      } else {
        next.add(target.id);
        if (target.status === "validated" && target.videoUrl) {
          project.clips.forEach((candidate, index) => {
            if (chains[index] === chain && index >= targetIndex)
              next.add(candidate.id);
          });
        } else {
          project.clips.forEach((candidate, index) => {
            if (
              chains[index] === chain &&
              index < targetIndex &&
              candidate.status !== "validated"
            )
              next.add(candidate.id);
          });
        }
      }
      return [...next].filter((id) => readyStoryIds.has(id));
    });
  }
  async function startSelectedStoryRun(rentalId?:string,spendLimitCents?:number) {
    if (
      !project ||
      !user ||
      !supabase ||
      !fullStorySelection.length ||
      fullStoryBlockReason
    )
      return;
    setStoryRunStarting(true);
    try {
      // The picker reloads saved clips below. Flush the exact local edits first,
      // otherwise that read can restore suggestions removed just before Start.
      await persistProjectNow(project);
      const selected = new Set(fullStorySelection);
      const chains = chainIndexes(project.clips);
      const regenerationRoots = new Map<number, Clip>();
      project.clips.forEach((candidate, index) => {
        if (
          !selected.has(candidate.id) ||
          candidate.status !== "validated" ||
          !candidate.videoUrl
        )
          return;
        if (!regenerationRoots.has(chains[index]))
          regenerationRoots.set(chains[index], candidate);
      });
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in to generate a full story.");
      for (const target of regenerationRoots.values()) {
        const response = await fetch("/api/clips/regenerate", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${data.session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ projectId: project.id, clipId: target.id }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok)
          throw new Error(
            result.error ??
              "The selected clip could not be prepared for regeneration.",
          );
        for (const id of result.resetClipIds ?? []) selected.add(id);
      }
      const loaded = await loadAccountProject(supabase, user.id, project.id);
      const refreshed = loaded.find((candidate) => candidate.id === project.id);
      if (!refreshed)
        throw new Error("The selected story clips could not be reloaded.");
      persisted.current.set(refreshed.id, refreshed);
      saveProject(refreshed);
      setDialog(null);
      await startStoryRun(
        refreshed,
        [...selected].filter((id) => readyStoryIds.has(id)), rentalId, spendLimitCents,
      );
    } catch (error) {
      setStoryRunStarting(false);
      notify(
        errorMessage(error, "Could not start the selected story clips."),
        "error",
      );
    }
  }

  async function stopStoryRun() {
    if (!project || !supabase) return;
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in to stop the full story.");
      const response = await fetch("/api/story-runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({ projectId: project.id, action: "stop" }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "Could not stop the full story.");
      if (result.run) setStoryRun(result.run);
      notify(
        result.action === "stopping"
          ? "The current clip will finish, then the story will stop."
          : "Full-story generation stopped.",
      );
    } catch (error) {
      notify(errorMessage(error, "Could not stop the full story."), "error");
    }
  }

  useEffect(() => {
    if (!project || !user || !supabase || project.sample) {
      setStoryRun(null);
      return;
    }
    const client = supabase;
    const refresh = async () => {
      try {
        await refreshStoryRun();
      } catch {
        /* A later poll can recover a temporary network failure. */
      }
    };
    void refresh();
    // Realtime delivers run changes; polling is only a fallback while a run is
    // active, so an idle project page makes no requests.
    const interval = window.setInterval(() => {
      if (storyRunStatusRef.current === "running") void refresh();
    }, 4_000);
    const channel = client
      .channel(`story-run:${project.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "comfyTR_story_runs",
          filter: `project_id=eq.${project.id}`,
        },
        (event) => {
          const row = event.new as StoryRun;
          if (row?.id) setStoryRun(row);
        },
      )
      .subscribe();
    return () => {
      window.clearInterval(interval);
      void client.removeChannel(channel);
    };
  }, [project?.id, project?.sample, user?.id, refreshStoryRun]);

  useEffect(() => {
    if (storyRun?.status === "running") void advanceStoryRun();
  }, [storyRun?.id, storyRun?.status, storyRun?.updated_at, advanceStoryRun]);

  useEffect(() => {
    if (storyRun?.status !== "running" || !storyRun.active_clip_id) return;
    if (
      !project?.clips.some(
        (candidate) => candidate.id === storyRun.active_clip_id,
      )
    )
      return;
    const timer = window.setTimeout(
      () => setClipId(storyRun.active_clip_id!),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [project?.id, storyRun?.active_clip_id, storyRun?.status]);

  async function askDirector(
    action: "plan" | "revise",
    target?: Clip,
    patch?: Partial<Clip>,
  ) {
    if (!project) return;
    if (action === "revise" && target) {
      const blocked = directorContinuityBlock(project.clips, target.id);
      if (blocked) {
        if (patch) {
          const pending = updateClip(project, target.id, patch);
          saveProject(pending);
          await persistProjectNow(pending);
        }
        setDirectorError({ clipId: target.id, message: blocked });
        return;
      }
    }
    if (
      action === "plan" &&
      project.clips.some((c) =>
        ["preparing", "submitting", "queued", "running"].includes(
          renders[c.id]?.status,
        ),
      )
    ) {
      notify(
        "Wait for this project's renders to finish before recreating its plan.",
      );
      return;
    }
    if (storyRunActive && action === "plan") {
      notify(
        "Wait for the full story generation to finish before recreating its plan.",
      );
      return;
    }
    if (aiBusy || bulkBatch?.status === "running") {
      notify(
        "A prompt update is already running for this project. Wait for it to finish before editing continuity or recompiling another clip.",
      );
      return;
    }
    if (
      action === "plan" &&
      project.clips.length &&
      !window.confirm(
        "Recreate the entire clip plan from Story? This replaces the existing clips and their video links. Continue only after saving any videos you want to keep.",
      )
    )
      return;
    const effectiveDescription = target
      ? (patch?.pendingDescription ??
        target.pendingDescription ??
        target.description)
      : "";
    const referenceError = target
      ? referenceMentionError(
          effectiveDescription,
          withMentionOverrides(references, project),
          project.referenceIds,
        )
      : null;
    if (referenceError && target) {
      setDirectorError({ clipId: target.id, message: referenceError });
      return;
    }
    const referenceIds = target
      ? referenceIdsFromDescription(
          effectiveDescription,
          references,
          project.referenceIds,
        )
      : [];
    const snapshot = target
      ? updateClip(project, target.id, { ...patch, referenceIds })
      : project;
    if (target) {
      setDirectorError((current) =>
        current?.clipId === target.id ? null : current,
      );
    }
    submittingDirectorJob.current = true;
    setAiBusy(true);
    setDirectorTargetId(target?.id ?? null);
    if (isDemoProject(project) && action === "plan") {
      try {
        await demoPlanClips(project);
        if (supabase && user) {
          const [refreshed] = await loadAccountProject(supabase, user.id, project.id);
          if (refreshed) {
            setProjects((current) => current.map((p) => (p.id === project.id ? refreshed : p)));
            persisted.current.set(project.id, refreshed);
            if (refreshed.clips.length) setClipId(refreshed.clips[0].id);
          }
        }
        navigate({ view: "studio", projectId: project.id, tab: "clips" });
      } finally {
        submittingDirectorJob.current = false;
        setAiBusy(false);
        setDirectorTargetId(null);
      }
      return;
    }
    try {
      // Do not rely on the delayed browser autosave here. A reload while the
      // Director is compiling must retain both the edited brief and its linked
      // references as a durable pending revision.
      let requestSnapshot = action === "plan" && snapshot.draftOnly
        ? { ...snapshot, draftOnly: false }
        : snapshot;
      const { data } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null } };
      if (action === "plan" && snapshot.draftOnly) {
        const projectReferenceContext = references
          .filter(reference => snapshot.referenceIds.includes(reference.id))
          .map(reference => `${reference.name}: ${reference.description}`)
          .join("\n");
        const promptForClassification = `${snapshot.story}${projectReferenceContext ? `\n\nProject-level reference images:\n${projectReferenceContext}` : ""}`;
        const classify = async (prompt: string) => {
          const response = await fetch("/api/projects/classify", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {}),
            },
            body: JSON.stringify({ prompt }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error ?? "Project format detection failed.");
          return result as { kind: string; clarifyingQuestion: string };
        };
        let intent = await classify(promptForClassification);
        if (intent.kind === "unclear") {
          const answer = window.prompt(intent.clarifyingQuestion);
          if (!answer?.trim()) {
            notify("I couldn't tell whether you want designed motion graphics or generated footage. Add a little detail and try again.", "error");
            return;
          }
          intent = await classify(`${promptForClassification}\n\nCreator's format clarification: ${answer.trim()}`);
        }
        if (intent.kind === "unclear")
          throw new Error("The intended visual format is still unclear. Add whether you want designed graphics or generated footage.");
        if (!["scene", "idea", "narration", "motion_graphics"].includes(intent.kind))
          throw new Error("The project format could not be determined. Please try again.");
        requestSnapshot = { ...requestSnapshot, kind: intent.kind as Project["kind"] };
        saveProject(requestSnapshot);
        if (intent.kind === "motion_graphics") {
          await persistProjectNow(requestSnapshot);
          notify("Weavemotion routed this brief to Motion Graphics.");
          navigate({ view: "studio", projectId: requestSnapshot.id });
          return;
        }
      }
      if (!target) await persistProjectNow(requestSnapshot);
      const sendDirector = (
        confirmedAudio = false,
        approvedNarration?: string,
      ) =>
        fetch("/api/director", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(data.session
              ? { Authorization: `Bearer ${data.session.access_token}` }
              : {}),
          },
          body: JSON.stringify({
            action,
            confirmedAudio,
            approvedNarration,
            clipId: target?.id,
            project: requestSnapshot,
            references: references.filter((r) =>
              snapshot.referenceIds.includes(r.id),
            ),
          }),
        });
      let response = await sendDirector();
      let result = await response.json();
      if (response.status === 409 && result.narrationEstimate) {
        const estimate = result.narrationEstimate;
        if (!(await askNarrationConsent(estimate))) {
          notify("Narration not started. No ElevenLabs credits were used.");
          return;
        }
        response = await sendDirector(true, estimate.text);
        result = await response.json();
        if (response.status === 409 && result.narrationEstimate)
          throw new Error(
            "The extracted narration changed. Please retry to review its updated estimate before generating audio.",
          );
      }
      if (!response.ok)
        throw new Error(
          result.error ??
            "The writing assistant could not complete this request.",
        );
      if (response.status === 202 && result.job) {
        submittedDirectorJob.current = result.job.id;
        if (result.job.action === "plan")
          notify(
            "Your clip plan is running in the background. You can leave this page and return later.",
          );
        // The server accepted and persisted this exact pending revision atomically.
        persisted.current.set(requestSnapshot.id, requestSnapshot);
        saveProject(requestSnapshot);
        return;
      }
      // The server has already parsed this result against the director contract,
      // including H3 sections and reference limits. Re-parsing in the browser
      // could reject an otherwise accepted response after JSON serialization and
      // used to surface the unhelpful generic “invalid result” message.
      if (!Array.isArray(result.clips) || result.clips.length === 0)
        throw new Error(
          "The director returned no clips. Your previous prompt is unchanged.",
        );
      const clips: GeneratedClip[] = result.clips.map(
        (clip: GeneratedClip) => ({
          ...clip,
          referenceIds: referenceIdsFromDescription(
            clip.description,
            references,
            snapshot.referenceIds,
          ),
        }),
      );

      if (action === "plan") {
        const plannedClips = clips.map((c) => ({
          ...newClip(0),
          ...c,
          voiceMode: voiceModeFromPrompt(snapshot.kind, c.technicalPrompt),
          ...(snapshot.kind === "narration"
            ? { narrationText: clipNarration(c) }
            : {}),
          ...(c.narrationAudio
            ? {
                narratorVoice: {
                  source: "generated" as const,
                  name: snapshot.defaultNarratorVoice?.name ?? "Narrator",
                  engine: "elevenlabs" as const,
                  elevenVoiceId: c.narrationAudio.voiceId,
                  audio: c.narrationAudio,
                },
              }
            : {}),
          image: references.find((r) => r.id === c.referenceIds[0])?.url ?? "",
          revision: 1,
          responseId: result.responseId,
          // Real screenshots wait for the creator; only the rest auto-generate.
          suggestedReferences: c.suggestedReferences?.map((suggestion) =>
            uploadOnlySuggestion(suggestion)
              ? suggestion
              : { ...suggestion, autoStatus: "pending" as const },
          ),
        }));
        const plannedProject = {
          ...requestSnapshot,
          clips: plannedClips,
          updatedAt: new Date().toISOString(),
        };
        saveProject(plannedProject);
        await persistProjectNow(plannedProject);
        setClipId(plannedClips[0].id);
        navigate({ view: "studio", projectId: snapshot.id, tab: "clips" });
        void retrySuggestedReferenceImages(snapshot.id).catch((error) => {
          notify(
            errorMessage(error, "Could not prepare the suggested images."),
            "error",
          );
        });
      } else if (target) {
        if (clips.length > 1) {
          setSplitProposal({
            project: snapshot,
            targetId: target.id,
            clips,
            responseId: result.responseId,
          });
          setDialog("split");
          notify(
            "The Director proposed separate clips. Review the sequence before applying it.",
          );
          return;
        }
        if (
          shouldRejectReviseResult(
            snapshot,
            target,
            effectiveDescription,
            clips[0].description,
          )
        )
          throw new Error(
            "Weavemotion kept this clip unchanged because the writing assistant returned a rewrite for a different scene. Try again, or edit the scene brief with the exact change you want.",
          );
        // Only a requested change ("What would you like to change?") may
        // rewrite the scene; a recompile or a description edit keeps the
        // owner's own words and only refreshes the H3 prompt.
        const requestedChange = (
          patch?.requestedChange ?? target.requestedChange
        )?.trim();
        const compiled = requestedChange
          ? clips[0]
          : {
              ...clips[0],
              title: target.title,
              description: effectiveDescription,
              referenceIds,
            };
        const historySnapshot = await withClipHistory(snapshot, target.id);
        const applied = applyCompiledClip(
          historySnapshot,
          target.id,
          compiled,
          result.responseId,
        );
        if (process.env.NODE_ENV === "development") {
          const before = snapshot.clips.find((c) => c.id === target.id);
          const after = applied.clips.find((c) => c.id === target.id);
          console.warn("Director revise outcome", {
            clipId: target.id,
            returnedSnapshotUnchanged: applied === snapshot,
            clipPresentInSnapshot: Boolean(before),
            statusInSnapshot: before?.status,
            promptChanged: before?.technicalPrompt !== after?.technicalPrompt,
            descriptionChanged: before?.description !== after?.description,
            revisionBefore: before?.revision,
            revisionAfter: after?.revision,
          });
        }
        saveProject(applied);
        await persistProjectNow(applied);
        // A successful revision replaces the clip's renderable version. Any
        // earlier local submission error belongs to the superseded version and
        // must not remain visible as if this new revision had failed.
        setRenders((current) => {
          if (!current[target.id]) return current;
          const next = { ...current };
          delete next[target.id];
          return next;
        });
      }
      notify(
        action === "plan"
          ? "Clip plan and H3 prompts saved."
          : "Description and H3 prompt updated together. Later draft clips are marked for continuity review.",
      );
    } catch (error) {
      const message =
        error instanceof Error && error.name === "ZodError"
          ? "The model returned an invalid result. Your previous prompt is unchanged."
          : error &&
              typeof error === "object" &&
              "message" in error &&
              typeof error.message === "string"
            ? error.message
            : "The prompt update could not be saved. Please try again.";
      if (target) setDirectorError({ clipId: target.id, message });
      else notify(message, "error");
    } finally {
      submittingDirectorJob.current = false;
      if (!submittedDirectorJob.current) {
        setAiBusy(false);
        setDirectorTargetId(null);
      }
    }
  }
  const bulkRunning = bulkBatch?.status === "running";

  async function bulkAuthHeaders(): Promise<Record<string, string> | null> {
    const { data } = supabase
      ? await supabase.auth.getSession()
      : { data: { session: null } };
    return data.session
      ? { Authorization: `Bearer ${data.session.access_token}` }
      : null;
  }

  async function startBulkPrompts() {
    if (!project || bulkRunning) return;
    const count = clipsNeedingPrompt(project.clips).length;
    if (!count) return;
    if (
      !window.confirm(
        `Update the prompts for ${count} clip${count === 1 ? "" : "s"}? They run one at a time, each with its own prompt update, and keep going if you leave this page. Clips that already have a video are skipped.`,
      )
    )
      return;
    // Optimistic: show running state immediately so the button responds instantly.
    setBulkBatch({ id: "pending", status: "running", done: 0, total: count, stopRequested: false, error: null });
    try {
      // The server works from saved data, so save any pending edits first.
      await persistProjectNow(
        latest.current.projects.find((p) => p.id === project.id) ?? project,
      );
      const auth = await bulkAuthHeaders();
      if (!auth) throw new Error("Sign in to update prompts.");
      const response = await fetch("/api/director/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify({ projectId: project.id }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error ?? "The bulk prompt update could not be started.");
      bulkSeenRunning.current = null;
      bulkLastDone.current = 0;
      setBulkBatch(toBulkBatch(result.batch));
    } catch (error) {
      setBulkBatch(null);
      notify(errorMessage(error, "The bulk prompt update could not be started."), "error");
    }
  }

  async function stopBulkPrompts() {
    if (!bulkBatch || !bulkRunning) return;
    try {
      const auth = await bulkAuthHeaders();
      if (!auth) return;
      const response = await fetch("/api/director/batches", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify({ id: bulkBatch.id, action: "stop" }),
      });
      if (response.ok) {
        setBulkBatch({ ...bulkBatch, stopRequested: true });
        notify("Stopping after the clip being updated.");
      }
    } catch {
      notify("Could not stop the bulk prompt update.", "error");
    }
  }

  const directorProjectIsSample = projects.some(
    (item) => item.id === selectedProjectId && item.sample,
  );
  // Follows the project's bulk prompt update. The server row is the source of
  // truth: a failed or slow check never clears a run this page knows about. It
  // keeps showing "running" (with a reconnecting note) and retries until a check
  // succeeds and the server says the batch has ended. The last known running
  // batch is also remembered in this browser so a reload on a bad connection
  // does not show the project as idle.
  useEffect(() => {
    if (!selectedProjectId || directorProjectIsSample || !userId || !supabase)
      return;
    // Director batches endpoint is not available in Weavemotion
    if (!process.env.NEXT_PUBLIC_DIRECTOR_ENABLED) return;
    const projectId = selectedProjectId;
    const client = supabase;
    const hintKey = `weavemotion:bulk-prompts:${projectId}`;
    const readHint = (): BulkBatch | null => {
      try {
        const raw = window.localStorage.getItem(hintKey);
        const hint = raw ? toBulkBatch(JSON.parse(raw)) : null;
        return hint?.status === "running" ? hint : null;
      } catch {
        return null;
      }
    };
    const writeHint = (batch: BulkBatch | null) => {
      try {
        if (batch?.status === "running")
          window.localStorage.setItem(
            hintKey,
            JSON.stringify({ ...batch, stop_requested: batch.stopRequested }),
          );
        else window.localStorage.removeItem(hintKey);
      } catch {
        // Storage can be blocked; the server remains the source of truth.
      }
    };
    let active = true;
    let timer: number | undefined;
    let everChecked = false;
    async function refreshProject() {
      await saveQueue.current;
      const loaded = await loadAccountProject(client, userId!, projectId);
      const refreshed = loaded.find((candidate) => candidate.id === projectId);
      if (!refreshed || !active) return;
      persisted.current.set(projectId, refreshed);
      latest.current = {
        ...latest.current,
        projects: latest.current.projects.map((candidate) =>
          candidate.id === projectId ? refreshed : candidate,
        ),
      };
      setProjects((current) =>
        current.map((candidate) =>
          candidate.id === projectId ? refreshed : candidate,
        ),
      );
    }
    // A check that could not reach the server. Keep whatever run we know of.
    function checkFailed() {
      if (!active) return;
      setBulkOffline(true);
      if (!everChecked) {
        const hint = readHint();
        if (hint) {
          bulkSeenRunning.current = hint.id;
          setBulkBatch((current) => current ?? hint);
        }
      }
    }
    async function poll() {
      window.clearTimeout(timer);
      let reached = false;
      try {
        const session = await client.auth.getSession();
        const token = session.data.session?.access_token;
        if (!token) throw new Error("No session");
        const response = await fetch(
          `/api/director/batches?projectId=${encodeURIComponent(projectId)}`,
          { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" },
        );
        if (!response.ok) throw new Error(`Check failed (${response.status})`);
        const { batch } = await response.json();
        if (!active) return;
        reached = true;
        everChecked = true;
        setBulkOffline(false);
        const next = toBulkBatch(batch);
        writeHint(next);
        if (next?.status === "running") {
          bulkSeenRunning.current = next.id;
          if (next.done !== bulkLastDone.current) {
            bulkLastDone.current = next.done;
            await refreshProject();
          }
        } else if (next && bulkSeenRunning.current === next.id) {
          // Only a run this page watched finish is announced.
          bulkSeenRunning.current = null;
          await refreshProject();
          if (next.status === "completed") notify("All prompts are up to date.");
          else if (next.status === "stopped")
            notify("Stopped. The clips updated so far are saved.");
          else
            notify(
              next.error ?? "The bulk prompt update could not finish.",
              next.status === "failed" ? "error" : undefined,
            );
        } else if (!next) {
          bulkSeenRunning.current = null;
        }
        if (active) setBulkBatch(next);
      } catch {
        checkFailed();
      }
      if (!active) return;
      // Retry quickly after a failure or while a run is known; slow when idle.
      const delay = !reached ? 5000 : bulkSeenRunning.current ? 3000 : 30000;
      timer = window.setTimeout(() => void poll(), delay);
    }
    const checkNow = () => {
      if (!document.hidden) void poll();
    };
    window.addEventListener("online", checkNow);
    document.addEventListener("visibilitychange", checkNow);
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", checkNow);
      document.removeEventListener("visibilitychange", checkNow);
    };
  }, [selectedProjectId, directorProjectIsSample, userId, notify]);
  useEffect(() => {
    if (!selectedProjectId || directorProjectIsSample || !userId || !supabase)
      return;
    // The route remains stable while a project refresh temporarily clears project.
    // Do not forget a completed job and refresh it again on every load.
    const projectId = selectedProjectId;
    submittedDirectorJob.current = null;
    observedDirectorJob.current = null;
    directorReviewJob.current = null;
    const client = supabase;
    let active = true;
    let checking = false;
    let nextIdleCheck = 0;
    async function check() {
      if (checking || submittingDirectorJob.current || document.hidden) return;
      if (!submittedDirectorJob.current && Date.now() < nextIdleCheck) return;
      nextIdleCheck = Date.now() + 60_000;
      checking = true;
      try {
        const session = await client.auth.getSession();
        const token = session.data.session?.access_token;
        if (!token) return;
        const response = await fetch(
          `/api/director/jobs?projectId=${encodeURIComponent(projectId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          },
        );
        if (!response.ok || !active || submittingDirectorJob.current) return;
        const { job } = await response.json();
        if (!active || submittingDirectorJob.current) return;
        if (!job) {
          setAiBusy(false);
          setDirectorTargetId(null);
          return;
        }
        if (
          submittedDirectorJob.current &&
          job.id !== submittedDirectorJob.current
        )
          return;
        if (job.status === "queued" || job.status === "running") {
          submittedDirectorJob.current = job.id;
          setAiBusy(true);
          setDirectorTargetId(job.clip_id);
          return;
        }
        if (observedDirectorJob.current === `${job.id}:${job.status}`) return;
        let refreshedProject: import("../lib/studio-model").Project | undefined;
        if (job.status === "completed") {
          // The server owns the compiled revision. Never route this through
          // the detail-load effect, which may save/reuse an older local draft.
          await saveQueue.current;
          const loaded = await loadAccountProject(client, userId!, projectId);
          if (!active) return;
          const refreshed = loaded.find(
            (candidate) => candidate.id === projectId,
          );
          if (!refreshed)
            throw new Error("The updated prompt could not be loaded.");
          refreshedProject = refreshed;
          persisted.current.set(projectId, refreshed);
          latest.current = {
            ...latest.current,
            projects: latest.current.projects.map((candidate) =>
              candidate.id === projectId ? refreshed : candidate,
            ),
          };
          setProjects((current) =>
            current.map((candidate) =>
              candidate.id === projectId ? refreshed : candidate,
            ),
          );
        }
        // Only a plan this page watched running may redirect: a reload must not
        // bounce the creator to Clips because of an old completed job.
        const watchedPlanFinished =
          job.status === "completed" &&
          job.action === "plan" &&
          submittedDirectorJob.current === job.id;
        observedDirectorJob.current = `${job.id}:${job.status}`;
        submittedDirectorJob.current = null;
        setAiBusy(false);
        setDirectorTargetId(null);
        if (job.status === "failed") {
          if (job.clip_id) setDirectorError({ clipId: job.clip_id, message: job.error });
          else notify(job.error ?? "The clip plan could not be created. Please retry.", "error");
        }
        else if (job.status === "needs_review") {
          directorReviewJob.current = job.id;
          const current = latest.current.projects.find(
            (p) => p.id === projectId,
          );
          if (current) {
            setSplitProposal({
              project: current,
              targetId: job.clip_id,
              clips: job.result.clips,
              responseId: job.result.responseId,
            });
            setDialog("split");
          }
        } else if (job.status === "completed") {
          setDirectorError(null);
          setRenders((current) => {
            const next = { ...current };
            if (job.clip_id) delete next[job.clip_id];
            return next;
          });
          // Move on to the finished plan, unless the creator has gone elsewhere.
          const onStory =
            window.location.pathname.endsWith(`/projects/${projectId}`) &&
            new URLSearchParams(window.location.search).get("tab") === "story";
          if (watchedPlanFinished && onStory) {
            notify("Your clip plan is ready.");
            navigate({ view: "studio", projectId, tab: "clips" });
            void loadLibrary();
            // Auto-revisions will follow shortly — check again soon.
            nextIdleCheck = 0;
            setGeneratingRefs(true);
          } else if (watchedPlanFinished) {
            void loadLibrary();
            nextIdleCheck = 0;
            setGeneratingRefs(true);
          } else if (job.action === "revise") {
            // Auto-revision after reference generation: images are now in DB.
            // Reset the idle timer so the next queued revision is detected quickly.
            void loadLibrary();
            nextIdleCheck = 0;
          }
        }
      } finally {
        checking = false;
      }
    }
    void check().catch(() => {});
    const timer = window.setInterval(() => void check().catch(() => {}), 3000);
    const focus = () => {
      nextIdleCheck = 0;
      void check().catch(() => {});
    };
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [selectedProjectId, directorProjectIsSample, userId]);

  async function resolveDirectorReview(action: "applied" | "dismissed") {
    if (!directorReviewJob.current || !supabase) return;
    const { data } = await supabase.auth.getSession();
    const response = await fetch("/api/director/jobs", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session?.access_token}`,
      },
      body: JSON.stringify({ id: directorReviewJob.current, action }),
    });
    if (!response.ok)
      throw new Error(
        "Could not save the prompt review decision. Please retry.",
      );
    directorReviewJob.current = null;
  }
  async function dismissSplitProposal() {
    try {
      await resolveDirectorReview("dismissed");
      setSplitProposal(null);
      setDialog(null);
    } catch (error) {
      notify(errorMessage(error, "Could not dismiss this proposal."), "error");
    }
  }
  async function withClipHistory(
    snapshot: Project,
    targetId: string,
  ): Promise<Project> {
    const target = snapshot.clips.find((clip) => clip.id === targetId);
    if (
      !target ||
      target.promptHistory !== undefined ||
      snapshot.sample ||
      !userId ||
      !supabase
    )
      return snapshot;
    const history = await loadClipPromptHistory(supabase, userId, targetId);
    return {
      ...snapshot,
      clips: snapshot.clips.map((clip) =>
        clip.id === targetId ? { ...clip, promptHistory: history } : clip,
      ),
    };
  }
  async function applySplitProposal() {
    if (!splitProposal) return;
    const { project: snapshot, targetId, clips, responseId } = splitProposal;
    const targetIndex = snapshot.clips.findIndex(
      (clip) => clip.id === targetId,
    );
    if (targetIndex < 0) return;
    let historySnapshot: Project;
    try {
      historySnapshot = await withClipHistory(snapshot, targetId);
    } catch (error) {
      notify(
        errorMessage(
          error,
          "Prompt history could not be loaded. Please retry.",
        ),
        "error",
      );
      return;
    }
    const first = applyCompiledClip(
      historySnapshot,
      targetId,
      clips[0],
      responseId ?? "",
    );
    const inserted = clips.slice(1).map((compiled, offset) => ({
      ...newClip(targetIndex + offset + 1),
      ...compiled,
      id: crypto.randomUUID(),
      image:
        references.find(
          (reference) => reference.id === compiled.referenceIds[0],
        )?.url ?? "",
      status: "draft" as const,
      revision: 1,
      responseId,
      continuityStale: false,
    }));
    const later: Clip[] = first.clips
      .slice(targetIndex + 1)
      .map((clip): Clip =>
        clip.continuesPrevious === false
          ? clip
          : {
              ...clip,
              continuityStale: true,
              status: clip.status === "validated" ? "validated" : "draft",
            },
      );
    const updated = {
      ...first,
      clips: [...first.clips.slice(0, targetIndex + 1), ...inserted, ...later],
      updatedAt: new Date().toISOString(),
    };
    // Existing later videos are deliberately retained. They remain visible for
    // review, while continued draft clips are marked stale before another render.
    saveProject(updated);
    try {
      await persistProjectNow(updated);
      await resolveDirectorReview("applied");
    } catch (error) {
      notify(
        errorMessage(error, "Could not save the proposed clips."),
        "error",
      );
      return;
    }
    setClipId(targetId);
    setSplitProposal(null);
    setDialog(null);
    notify(
      `${inserted.length + 1} clips added. Later continued clips need a continuity review before rendering.`,
    );
  }
  function openProject(p: ProjectSummary) {
    navigate({ view: "studio", projectId: p.id, tab: "clips" });
  }
  async function regenerateClip(target: Clip, continuesPrevious?: boolean) {
    if (!project || !user || !supabase || regenerating) return;
    setRegenerationError(null);
    setRegeneratingClipId(target.id);
    try {
      if (libraryPending || libraryError)
        throw new Error(libraryPending
          ? "Your reference library is still loading. Please try again in a moment."
          : "Your reference library could not be loaded. Reload the page and try again.");
      if (continuesPrevious === undefined) await persistProjectNow(project);
      // Find anything that would stop the new render before resetting clips.
      const proposed = continuesPrevious === undefined ? target : { ...target, continuesPrevious };
      await assembleH3Workflow({
        ...project, clips: project.clips.map((clip) => clip.id === target.id ? proposed : clip),
      }, proposed, references);
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in again before regenerating.");
      const response = await fetch("/api/clips/regenerate", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + data.session.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          projectId: project.id,
          clipId: target.id,
          ...(continuesPrevious === undefined ? {} : { continuesPrevious }),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          result.error ?? "Clip regeneration could not be prepared.",
        );
      const loaded = await loadAccountProject(supabase, user.id, project.id);
      const refreshed = loaded.find((item) => item.id === project.id);
      if (!refreshed)
        throw new Error("The regenerated project could not be reloaded.");
      persisted.current.set(refreshed.id, refreshed);
      saveProject(refreshed);
      setRenders((current) => {
        const next = { ...current };
        for (const id of result.resetClipIds ?? []) delete next[id];
        return next;
      });
      setClipId(target.id);
      setContinuityChange(null);
      setDialog(null);
      const reset = refreshed.clips.find((clip) => clip.id === target.id);
      if (!reset) throw new Error("The regenerated clip could not be reloaded.");
      notify("Making a new version. Your current video stays until it is ready.");
      // Not awaited: this follows the render until it finishes.
      void generateClip(reset, undefined, refreshed);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Clip regeneration could not be prepared.";
      setRegenerationError({ clipId: target.id, message });
      notify(message, "error");
    } finally {
      setRegeneratingClipId(null);
    }
  }
  async function openQuickSettings(p: ProjectSummary) {
    if (!user || !supabase || openingSettingsProjectId) return;
    setOpeningSettingsProjectId(p.id);
    try {
      const loaded = await loadAccountProject(supabase, user.id, p.id);
      const target = loaded.find((item) => item.id === p.id);
      if (!target) throw new Error("Project details could not be loaded.");
      setProjects((current) => [
        target,
        ...current.filter((item) => item.id !== target.id),
      ]);
      setQuickSettingsProject(target);
      setDialog("settings");
    } catch (error) {
      notify(
        errorMessage(error, "Project settings could not be opened."),
        "error",
      );
    } finally {
      setOpeningSettingsProjectId(null);
    }
  }
  async function startNewProject() {
    if (!userId || !supabase) {
      setDialog("auth");
      return;
    }
    if (creatingMotionProject.current) return;
    creatingMotionProject.current = true;
    notify("Creating your project…");
    const draft = {
      ...newProject("Untitled project", "", { ratio: "16:9", quality: "standard" }),
      kind: "motion_graphics" as const,
      clips: [],
    };
    try {
      await persistProjectNow(draft);
      setProjects((current) => [draft, ...current.filter((item) => item.id !== draft.id)]);
      setLoadedProjectId(draft.id);
      setDialog(null);
      navigate({ view: "studio", projectId: draft.id });
      notify("Project ready. Add your brief to get started.");
    } catch {
      notify("Could not create your project. Please try again.", "error");
    } finally {
      creatingMotionProject.current = false;
    }
  }
  function createProject(p: Project) {
    trackEvent("project_created", {
      project_kind: p.kind,
      aspect_ratio: p.ratio,
      motion_continuity_enabled: p.motionAdapter === "natural",
    });
    setProjects((prev) => [p, ...prev]);
    setDialog(null);
    navigate({ view: "studio", projectId: p.id });
    notify("Project created. Your project is saved to your account.");
  }
  function createExampleProject(p: Project) {
    const example = { ...p, example: true };
    setProjects((prev) => [example, ...prev]);
    setDialog(null);
    navigate({ view: "studio", projectId: example.id, tab: "story" });
    notify(
      "Example project created. Add its clips, then publish it when it is ready.",
    );
  }
  async function publishExampleProject() {
    const target = settingsProject;
    if (!target || !user || !supabase || !wallet.is_admin) {
      setSettingsAction(null);
      return;
    }
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const response = await fetch("/api/showcase/publish", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session.access_token}`,
      },
      body: JSON.stringify({ projectId: target.id }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      notify(
        typeof result.error === "string"
          ? result.error
          : "The example could not be published.",
      );
      setSettingsAction(null);
      return;
    }
    const published = { ...target, example: true, examplePublished: true };
    setQuickSettingsProject(published);
    setProjects((current) =>
      current.map((item) => (item.id === published.id ? published : item)),
    );
    setSummaries((current) =>
      current.map((item) =>
        item.id === published.id
          ? { ...item, example: true, examplePublished: true }
          : item,
      ),
    );
    notify("Published to site. New accounts will receive their own copy.");
  }
  function duplicateProject(source = settingsProject, openAfter = true) {
    if (!source) return;
    const duplicate = duplicateProjectAsDraft(source);
    setProjects((prev) => [duplicate, ...prev]);
    setClipId(duplicate.clips[0]?.id ?? "");
    if (openAfter)
      navigate({ view: "studio", projectId: duplicate.id, tab: "clips" });
    else setQuickSettingsProject(duplicate);
    notify(
      "New project version created. All clips are fresh drafts with no generated video.",
    );
  }
  async function deleteProject() {
    const target = settingsProject;
    if (!target || !user || !supabase || deletingOrDeletedProjects.current.has(target.id)) return;
    // Hold later saves for this ID and let any active save finish before deleting its parent row.
    deletingOrDeletedProjects.current.add(target.id);
    setDeleteBusy(true);
    try {
      await saveQueue.current;
      const { data } = await supabase.auth.getSession();
      if (!data.session)
        throw new Error("Sign in again before deleting this project.");
      const response = await fetch("/api/projects", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ projectId: target.id }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          typeof result.error === "string"
            ? result.error
            : "Project deletion failed.",
        );
      persisted.current.delete(target.id);
      latest.current = {
        ...latest.current,
        projects: latest.current.projects.filter((item) => item.id !== target.id),
      };
      setSaveError("");
      setProjects((current) => current.filter((item) => item.id !== target.id));
      setSummaries((current) =>
        current.filter((item) => item.id !== target.id),
      );
      setQuickSettingsProject(null);
      setDialog(null);
      if (route.view === "studio" && project?.id === target.id)
        navigate({ view: "projects" });
      notify("Project, generated videos, and RunPod cache deleted.");
    } catch (error) {
      deletingOrDeletedProjects.current.delete(target.id);
      notify(errorMessage(error, "Project deletion failed."), "error");
    } finally {
      setDeleteBusy(false);
    }
  }
  function addClip() {
    if (!project) return;
    const next = newClip(project.clips.length);
    modifyProject({ clips: [...project.clips, next] });
    setClipId(next.id);
    notify("A new clip draft is ready for your ideas.");
  }
  function removeClip(id: string) {
    if (!project) return;
    const index = project.clips.findIndex((c) => c.id === id);
    const target = project.clips[index];
    // Removing a generated clip would invalidate the later motion context.
    if (!target || target.videoUrl) return;
    const remaining = project.clips.filter((c) => c.id !== id);
    modifyProject({ clips: remaining });
    setClipId(remaining[Math.max(0, index - 1)]?.id ?? "");
    notify("Clip removed.");
  }
  function openProjectReferences() {
    setQuery("");
    setRefFilter("All references");
    setDialog("project-references");
    void loadLibrary();
  }
  function uploadProjectReference() {
    const blocked = demoBlockUpload(project ?? null);
    if (blocked) { notify(blocked); return; }
    setReferenceUploadProjectId(project?.id ?? null);
    setReferenceSuggestion(undefined);
    setDialog(user ? "upload" : "auth");
  }
  function toggleReference(id: string) {
    if (!project) return;
    if (project.referenceIds.includes(id)) {
      if (project.clips.some((c) => c.referenceIds.includes(id))) {
        notify(
          "This image is used by a clip. Keep it in the project to preserve that reference.",
        );
        return;
      }
      modifyProject({
        referenceIds: project.referenceIds.filter((r) => r !== id),
      });
    } else saveProject(rebindProjectReferences({ ...project, referenceIds: [...project.referenceIds, id] }, references));
  }
  function showMention(name: string) {
    const ref = references.find((r) => r.name === name || r.slug === name);
    if (ref) setPreview(ref);
    else notify(`@${name} has no matching image yet. Add it in References.`);
  }
  function exportDraft(source = project) {
    if (!source) return;
    const blob = new Blob(
      [
        JSON.stringify(
          {
            format: "comfyTR-draft-v1",
            project: source,
            references: references
              .filter((r) => source.referenceIds.includes(r.id))
              .map(({ id, name, slug, url, description }) => ({
                id,
                name,
                slug,
                url,
                description,
              })),
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download =
      source.title.replace(/[^a-z0-9-]/gi, "-").toLowerCase() + "-draft.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(
      "Draft backup downloaded. This is a story plan, not an executable ComfyUI workflow.",
    );
  }
  async function changeReferenceCategory(
    reference: ReferenceImage,
    category: ReferenceImage["category"],
  ) {
    if (
      !userId ||
      !supabase ||
      reference.sample ||
      category === reference.category
    )
      return;
    const clearsVoice = category !== "Character";
    const { error } = await supabase
      .from(REFERENCE_TABLE)
      .update({
        category,
        ...(clearsVoice
          ? {
              voice_storage_path: null,
              platform_voice_id: null,
              platform_voice_name: null,
              user_voice_id: null,
              user_voice_name: null,
            }
          : {}),
      })
      .eq("id", reference.id)
      .eq("owner_id", userId);
    if (error) {
      notify("The reference type could not be saved. Please try again.");
      return;
    }
    setReferences((current) =>
      current.map((item) =>
        item.id === reference.id
          ? {
              ...item,
              category,
              ...(clearsVoice
                ? {
                    voiceStoragePath: undefined,
                    platformVoiceId: undefined,
                    platformVoiceName: undefined,
                    userVoiceId: undefined,
                    userVoiceName: undefined,
                  }
                : {}),
            }
          : item,
      ),
    );
    notify(
      clearsVoice && reference.voiceStoragePath
        ? "Moved to a non-character group and cleared its voice reference."
        : `Moved ${reference.name} to ${category}s.`,
    );
  }

  async function removeReferenceVoice(reference: ReferenceImage) {
    if (!userId || !supabase || reference.sample || !reference.voiceStoragePath)
      return;
    const { error } = await supabase
      .from(REFERENCE_TABLE)
      .update({
        voice_storage_path: null,
        platform_voice_id: null,
        platform_voice_name: null,
        user_voice_id: null,
        user_voice_name: null,
      })
      .eq("id", reference.id)
      .eq("owner_id", userId);
    if (error) {
      notify("The voice could not be removed. Please try again.");
      return;
    }
    voicePreviewAudio.current?.pause();
    setPreviewingReferenceVoiceId((current) =>
      current === reference.id ? null : current,
    );
    const withoutVoice = {
      ...reference,
      voiceStoragePath: undefined,
      platformVoiceId: undefined,
      platformVoiceName: undefined,
      userVoiceId: undefined,
      userVoiceName: undefined,
    };
    setReferences((current) =>
      current.map((item) => (item.id === reference.id ? withoutVoice : item)),
    );
    setReferenceSettings((current) =>
      current?.id === reference.id ? withoutVoice : current,
    );
    notify(
      `Voice removed from ${reference.name}. MiniMax will choose the character's audio.`,
    );
  }

  function projectsUsingReference(referenceId: string) {
    const matching = new Map<string, { id: string; title: string }>();
    for (const summary of summaries) {
      if (summary.referenceIds.includes(referenceId)) {
        matching.set(summary.id, { id: summary.id, title: summary.title });
      }
    }
    for (const item of projects) {
      if (!item.sample && item.referenceIds.includes(referenceId)) {
        matching.set(item.id, { id: item.id, title: item.title });
      }
    }
    return [...matching.values()];
  }

  async function deleteReference(reference: ReferenceImage) {
    if (!userId || !supabase || reference.sample || deletingReferenceId) return;
    const knownProjects = projectsUsingReference(reference.id);
    if (knownProjects.length) {
      setReferenceDeleteBlock({
        referenceId: reference.id,
        projects: knownProjects,
      });
      return;
    }
    setReferenceDeleteError("");
    setDeletingReferenceId(reference.id);
    try {
      const { data: links, error: linksError } = await supabase
        .from(PROJECT_REFERENCE_TABLE)
        .select("project_id")
        .eq("reference_image_id", reference.id);
      if (linksError) throw linksError;
      if (links?.length) {
        const namesById = new Map([
          ...summaries.map((item) => [item.id, item.title] as const),
          ...projects.map((item) => [item.id, item.title] as const),
        ]);
        setReferenceDeleteBlock({
          referenceId: reference.id,
          projects: links.map((link) => {
            const id = String(link.project_id);
            return {
              id,
              title: namesById.get(id) ?? "A project in your library",
            };
          }),
        });
        return;
      }
      if (
        !window.confirm(
          `Delete ${reference.name}? This permanently removes the image and its voice sample from your library.`,
        )
      )
        return;
      const { data: stored, error: lookupError } = await supabase
        .from(REFERENCE_TABLE)
        .select("storage_path,voice_storage_path")
        .eq("id", reference.id)
        .eq("owner_id", userId)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (!stored) throw new Error("That reference is no longer available.");
      const { error: deleteError } = await supabase
        .from(REFERENCE_TABLE)
        .delete()
        .eq("id", reference.id)
        .eq("owner_id", userId);
      if (deleteError) throw deleteError;

      // The database record is gone, so reflect that immediately. Storage cleanup
      // continues in the background and never makes a successful deletion look stuck.
      voicePreviewAudio.current?.pause();
      setPreviewingReferenceVoiceId((current) =>
        current === reference.id ? null : current,
      );
      setReferences((current) =>
        current.filter((item) => item.id !== reference.id),
      );
      setReferenceSettings(null);
      setReferenceDeleteBlock(null);
      setPreview((current) => (current?.id === reference.id ? null : current));
      setDialog(null);
      notify(`${reference.name} deleted from your library.`);
      void Promise.all([
        stored.storage_path?.startsWith("r2:")
          ? fetch(
              `/api/reference-media?path=${encodeURIComponent(stored.storage_path)}`,
              {
                method: "DELETE",
                headers: {
                  Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token ?? ""}`,
                },
              },
            )
          : stored.storage_path
            ? supabase.storage
                .from(REFERENCE_BUCKET)
                .remove([stored.storage_path])
            : Promise.resolve(),
        stored.voice_storage_path?.startsWith("r2:")
          ? fetch(
              `/api/reference-media?path=${encodeURIComponent(stored.voice_storage_path)}`,
              {
                method: "DELETE",
                headers: {
                  Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token ?? ""}`,
                },
              },
            )
          : stored.voice_storage_path
            ? supabase.storage
                .from("comfytr-voice-references")
                .remove([stored.voice_storage_path])
            : Promise.resolve(),
      ]).catch(() => undefined);
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : typeof error === "object" &&
              error &&
              "message" in error &&
              typeof error.message === "string"
            ? error.message
            : "";
      setReferenceDeleteError(
        /foreign key|project_references/i.test(detail)
          ? "This reference is still used by a project. Remove it from that project before deleting it."
          : detail
            ? `We could not delete this reference. ${detail}`
            : "We could not delete this reference. Please try again.",
      );
    } finally {
      setDeletingReferenceId((current) =>
        current === reference.id ? null : current,
      );
    }
  }

  async function previewReferenceVoice(reference: ReferenceImage) {
    const path = reference.voiceStoragePath;
    if (!path || !supabase) return;
    if (
      previewingReferenceVoiceId === reference.id &&
      voicePreviewAudio.current
    ) {
      voicePreviewAudio.current.pause();
      setPreviewingReferenceVoiceId(null);
      return;
    }
    try {
      setLoadingReferenceVoiceId(reference.id);
      let url = "";
      if (reference.platformVoiceId) {
        const session = await supabase.auth.getSession();
        const token = session.data.session?.access_token;
        if (!token) throw new Error("Sign in to preview this voice.");
        const response = await fetch(
          `/api/platform-voices/${reference.platformVoiceId}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const body = await response.json();
        if (!response.ok || !body.audioUrl)
          throw new Error(body.error ?? "Voice preview is unavailable.");
        url = body.audioUrl;
      } else if (reference.userVoiceId) {
        const session = await supabase.auth.getSession();
        const token = session.data.session?.access_token;
        if (!token) throw new Error("Sign in to preview this voice.");
        const response = await fetch(
          `/api/user-voices/${reference.userVoiceId}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const body = await response.json();
        if (!response.ok || !body.audioUrl)
          throw new Error(body.error ?? "Voice preview is unavailable.");
        url = body.audioUrl;
      } else {
        url = path.startsWith("r2:")
          ? publicR2MediaUrl(path)
          : supabase.storage.from("comfytr-voice-references").getPublicUrl(path)
              .data.publicUrl;
      }
      voicePreviewAudio.current?.pause();
      const audio = new Audio(url);
      voicePreviewAudio.current = audio;
      audio.onended = () => setPreviewingReferenceVoiceId(null);
      audio.onpause = () =>
        setPreviewingReferenceVoiceId((current) =>
          current === reference.id ? null : current,
        );
      await audio.play();
      setPreviewingReferenceVoiceId(reference.id);
    } catch (error) {
      notify(
        errorMessage(error, "Voice preview could not be played."),
        "error",
      );
    } finally {
      setLoadingReferenceVoiceId((current) =>
        current === reference.id ? null : current,
      );
    }
  }
  const referenceList = references.filter(
    (r) =>
      (refFilter === "All references" || r.category === refFilter) &&
      `${r.name} ${r.description}`.toLowerCase().includes(query.toLowerCase()),
  );
  const libraryPending = Boolean(
    userId && (libraryLoading || libraryLoadedForUserId !== userId),
  );
  const summariesById = new Map(
    summaries.map((summary) => [summary.id, summary] as const),
  );
  const projectSummaries: ProjectSummary[] = [
    ...new Map<string, ProjectSummary>([
      ...summaries.map((p) => [p.id, p] as const),
      // The loaded project supplies fresh editable fields while the summary keeps
      // its already-signed card-cover video URL.
      ...projects.map(
        (p) =>
          [
            p.id,
            {
              ...summariesById.get(p.id),
              ...p,
              draftOnly: p.draftOnly,
              // A background run may finish clips this tab has never opened.
              allClipsGenerated:
                summariesById.get(p.id)?.allClipsGenerated ??
                (p.clips.length > 0 &&
                  p.clips.every((clip) =>
                    Boolean(
                      clip.videoUrl ||
                      clip.videoStoragePath ||
                      clip.videoAssetId,
                    ),
                  )),
            },
          ] as const,
      ),
    ]).values(),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const projectList = projectSummaries.filter(
    (p) =>
      p.kind !== "ai_edit" &&
      p.title.toLowerCase().includes(query.toLowerCase()) &&
      (filter === "Examples"
        ? p.sample || p.example
        : !(p.sample || p.example)),
  );
  const aiEditList = projectSummaries.filter(
    (p) =>
      p.kind === "ai_edit" &&
      p.title.toLowerCase().includes(query.toLowerCase()),
  );
  const enhanceList = projectSummaries.filter(
    (p) =>
      p.kind === "video_enhance" &&
      p.title.toLowerCase().includes(query.toLowerCase()),
  );
  const describeList = projectSummaries.filter(
    (p) =>
      p.kind === "describe" &&
      p.title.toLowerCase().includes(query.toLowerCase()),
  );
  const projectCardImage = (summary: ProjectSummary) =>
    summary.image ||
    references.find(
      (reference) =>
        Boolean(reference.url) && summary.referenceIds.includes(reference.id),
    )?.url ||
    "";
  const selectedReferences = references.filter((r) =>
    project?.referenceIds.includes(r.id),
  );
  const generatedCount =
    project?.clips.filter((c) => Boolean(c.videoUrl)).length ?? 0;
  const userLabel = user?.email?.split("@")[0] ?? "Your workspace";
  const cardGridMotion = reduceMotion
    ? {}
    : {
        initial: { scale: 0.96, opacity: 0 },
        animate: { scale: 1, opacity: 1 },
        exit: { scale: 0.96, opacity: 0 },
        transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] as const },
      };
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <WorkspaceSidebar
        navRef={navRef}
        isMobile={isMobile}
        userLabel={userLabel}
        project={project}
        projectSummaries={projectSummaries}
        navigate={navigate}
        openProject={openProject}
        createProject={startNewProject}
      />
      <div className="workspace-main">
        <WorkspaceHeader
          project={project}
          userLabel={userLabel}
          saveError={saveError}
          navigate={navigate}
        />
        {userId && (
          <RenderNotifications
            key={userId}
            userId={userId}
            projects={projects}
            renders={renders}
            controlTarget={accountNotificationTarget}
          />
        )}
        <main id="main-content" className="main-content">
          {saveError && (
            <div className="error-banner" role="alert">
              {saveError}
            </div>
          )}
          {route.view === "studio" && project && project.kind === "ai_edit" ? (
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
              <AiEditStudio
                projectId={project.id}
                projectTitle={project.title}
                userId={user?.id}
                onBack={() => navigate({ view: "projects" })}
              />
            </motion.div>
          ) : route.view === "studio" && project && project.kind === "video_enhance" ? (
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
              <VideoEnhanceStudio
                projectId={project.id}
                projectTitle={project.title}
                userId={user?.id}
                onBack={() => navigate({ view: "video-enhance" })}
              />
            </motion.div>
          ) : route.view === "studio" && project && project.kind === "describe" ? (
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
              <DescribeStudio
                projectId={project.id}
                projectTitle={project.title}
                userId={user?.id}
                onBack={() => navigate({ view: "describe" })}
              />
            </motion.div>
          ) : route.view === "studio" && project && project.kind === "motion_graphics" ? (
            <motion.div key={project.id} className="project-page-transition" initial={reduceMotion ? false : { y: 18 }} animate={{ y: 0 }} transition={{ duration: reduceMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}>
              <MotionGraphicsProject key={project.id} project={project} references={references} onBack={() => navigate({ view: "projects" })}
                onOpenSettings={() => setDialog("settings")}
                accessToken={motionAccessToken}
                onDetach={async id => {
                  const updated = { ...project, referenceIds: project.referenceIds.filter(ref => ref !== id), updatedAt: new Date().toISOString() };
                  await persistProjectNow(updated);
                  saveProject(updated);
                }}
                onSaveBrief={async story => {
                  const updated = { ...project, story, updatedAt: new Date().toISOString() };
                  await persistProjectNow(updated);
                  saveProject(updated);
                }} />
            </motion.div>
          ) : route.view === "studio" && project ? (
            <ProjectStudioView
              project={project}
              tab={tab}
              clip={clip}
              aiBusy={aiBusy}
              awaitingNarrationApproval={narrationConsent !== null}
              directorTargetId={directorTargetId}
              directorError={directorError}
              setDirectorError={setDirectorError}
              storyRunActive={storyRunActive} storyPausedForFunds={storyRun?.status==="paused_funds"}
              onStoryResumed={refreshStoryRun}
              storyRunStarting={storyRunStarting}
              fullStoryStopping={fullStoryStopping}
              fullStoryBlockNudge={fullStoryBlockNudge}
              setFullStoryBlockNudge={setFullStoryBlockNudge}
              fullStoryButtonDisabled={fullStoryButtonDisabled}
              fullStoryMessage={fullStoryMessage}
              bulkRunning={bulkRunning}
              bulkBatch={bulkBatch}
              bulkOffline={bulkOffline}
              storyAtBottom={storyAtBottom}
              setStoryAtBottom={setStoryAtBottom}
              generatingRefNames={generatingRefNames}
              setGeneratingRefNames={setGeneratingRefNames}
              generatingRefs={generatingRefs}
              setGeneratingRefs={setGeneratingRefs}
              regeneratingClipId={regeneratingClipId}
              regenerationError={regenerationError}
              setRegenerationError={setRegenerationError}
              continuityChange={continuityChange}
              setContinuityChange={setContinuityChange}
              clipTransitionDirection={clipTransitionDirection}
              libraryPending={libraryPending}
              libraryError={libraryError}
              generatedCount={generatedCount}
              projectError={projectError}
              loadAttempt={loadAttempt}
              setLoadAttempt={setLoadAttempt}
              saveError={saveError}
              selectedReferences={selectedReferences}
              preview={preview}
              setPreview={setPreview}
              storyTextareaRef={storyTextareaRef}
              sequenceStickyBoundaryRef={sequenceStickyBoundaryRef}
              sequenceScale={sequenceScale}
              sequenceWidth={sequenceWidth}
              navigate={navigate}
              selectClip={selectClip}
              modifyProject={modifyProject}
              changeNarratorVoice={changeNarratorVoice}
              narrationVoiceProgress={narrationVoiceProgress}
              beforeMerge={async () => {
                const current = latest.current.projects.find(item => item.id === project.id);
                if (current) await persistProjectNow(current);
              }}
              saveProject={saveProject}
              exportDraft={exportDraft}
              addClip={addClip}
              removeClip={removeClip}
              openProjectReferences={openProjectReferences}
              showMention={showMention}
              askDirector={askDirector}
              generateClip={generateClip}
              generateSuggestedReference={generateSuggestedReference}
              generateAllSuggestedReferences={generateAllSuggestedReferences}
              resolveReference={resolveReference}
              startBulkPrompts={startBulkPrompts}
              stopBulkPrompts={stopBulkPrompts}
              openFullStoryPicker={openFullStoryPicker}
              stopStoryRun={stopStoryRun}
              renderStateFor={renderStateFor}
              reconcileCompletedRender={reconcileCompletedRender}
              isRendering={isRendering}
              referenceSuggestion={referenceSuggestion}
              setReferenceSuggestion={setReferenceSuggestion}
            />
          ) : route.view === "studio" ? (
            <ProjectStudioLoading
              projectError={projectError}
              loadAttempt={loadAttempt}
              setLoadAttempt={setLoadAttempt}
              navigate={navigate}
            />
          ) : route.view === "projects" ? (
            <ProjectsView
              userId={userId}
              projectSummaries={projectSummaries}
              references={references}
              storyProjectId={storyProjectId}
              storyRun={storyRun}
              storyRunStarting={storyRunStarting}
              openingSettingsProjectId={openingSettingsProjectId}
              renderStateFor={renderStateFor}
              isRendering={isRendering}
              openProject={openProject}
              openQuickSettings={openQuickSettings}
              createProject={startNewProject}
            />
          ) : route.view === "ai-edits" ? (
            <AiEditsView
              userId={userId}
              aiEditList={aiEditList}
              references={references}
              openProject={openProject}
            />
          ) : route.view === "video-enhance" ? (
            <EnhanceView ref={enhanceListRef} />
          ) : route.view === "describe" ? (
            <DescribeView ref={describeListRef} />
          ) : route.view === "voices" ? (
            <VoicesView />
          ) : route.view === "background-sounds" ? (
            <BackgroundSoundsView />
          ) : (
            <LibraryView
              project={project ?? null}
              libraryPending={libraryPending}
              navigate={navigate}
              renderLibraryControls={renderLibraryControls}
              renderReferenceGrid={renderReferenceGrid}
            />
          )}
        </main>
      </div>
      {notice && (
        <div
          key={noticeId}
          className={`toast${noticeKind === "error" ? " is-error" : ""}`}
          role={noticeKind === "error" ? "alert" : "status"}
          popover="manual"
          ref={toastRef}
        >
          {noticeKind === "error" ? (
            <CircleAlert size={17} />
          ) : (
            <Check size={17} />
          )}
          <span><LinkedMessage text={notice} /></span>
          <button
            aria-label="Dismiss notification"
            onClick={() => useStudioStore.setState({ notice: "" })}
          >
            <X size={16} />
          </button>
        </div>
      )}
      <WorkspaceDialogs
        project={project}
        clip={clip}
        settingsProject={settingsProject}
        userLabel={userLabel}
        libraryPending={libraryPending}
        narrationConsent={narrationConsent}
        answerNarrationConsent={answerNarrationConsent}
        coldStartNotice={coldStartNotice}
        closeColdStartNotice={() => setColdStartNotice(false)}
        deleteBusy={deleteBusy}
        settingsAction={settingsAction}
        setSettingsAction={setSettingsAction}
        splitProposal={splitProposal}
        continuityChange={continuityChange}
        setContinuityChange={setContinuityChange}
        regenerating={regenerating}
        referenceSuggestion={referenceSuggestion}
        setReferenceSuggestion={setReferenceSuggestion}
        referenceUploadProjectId={referenceUploadProjectId}
        setReferenceUploadProjectId={setReferenceUploadProjectId}
        voiceReference={voiceReference}
        setVoiceReference={setVoiceReference}
        referenceSettings={referenceSettings}
        setReferenceSettings={setReferenceSettings}
        referenceDeleteBlock={referenceDeleteBlock}
        setReferenceDeleteBlock={setReferenceDeleteBlock}
        referenceDeleteError={referenceDeleteError}
        setReferenceDeleteError={setReferenceDeleteError}
        deletingReferenceId={deletingReferenceId}
        previewingReferenceVoiceId={previewingReferenceVoiceId}
        loadingReferenceVoiceId={loadingReferenceVoiceId}
        preview={preview}
        setPreview={setPreview}
        previewExpanded={previewExpanded}
        setPreviewExpanded={setPreviewExpanded}
        fullStorySelection={fullStorySelection}
        setFullStorySelection={setFullStorySelection}
        storyRunStarting={storyRunStarting}
        fullStoryBlockReason={fullStoryBlockReason}
        readyStoryClips={readyStoryClips}
        readyStoryIds={readyStoryIds}
        quickSettingsProject={quickSettingsProject}
        setQuickSettingsProject={setQuickSettingsProject}
        accountNotificationTarget={accountNotificationTarget}
        setAccountNotificationTarget={setAccountNotificationTarget}
        navigate={navigate}
        uploadProjectReference={uploadProjectReference}
        renderLibraryControls={renderLibraryControls}
        renderReferenceGrid={renderReferenceGrid}
        deleteProject={deleteProject}
        dismissSplitProposal={dismissSplitProposal}
        applySplitProposal={applySplitProposal}
        refreshWallet={refreshWallet}
        createProject={createProject}
        createExampleProject={createExampleProject}
        openProjectReferences={openProjectReferences}
        resolveReference={resolveReference}
        modifyProject={modifyProject}
        loadLibrary={loadLibrary}
        changeReferenceCategory={changeReferenceCategory}
        removeReferenceVoice={removeReferenceVoice}
        previewReferenceVoice={previewReferenceVoice}
        projectsUsingReference={projectsUsingReference}
        deleteReference={deleteReference}
        duplicateProject={duplicateProject}
        publishExampleProject={publishExampleProject}
        regenerateClip={regenerateClip}
        toggleFullStoryClip={toggleFullStoryClip}
        startSelectedStoryRun={startSelectedStoryRun}
      />
    </div>
  );

  function renderLibraryControls() {
    return (
      <>
        <div className="filter-toolbar">
          <div className="filter-chips surface-tabs library-section-tabs">
            {["All references", "Character", "Location", "Object"].map((f) => (
              <button
                key={f}
                className={refFilter === f ? "active" : ""}
                onClick={() => setRefFilter(f)}
              >
                {f === "Character"
                  ? "Characters"
                  : f === "Location"
                    ? "Locations"
                    : f === "Object"
                      ? "Objects"
                      : f}
              </button>
            ))}
          </div>
          <label className="search-field">
            <Search size={17} />
            <input
              aria-label="Search references"
              placeholder="Find a face, a place…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        {libraryError && (
          <div className="error-banner" role="alert">
            {libraryError}
            <button onClick={() => void loadLibrary()}>Try again</button>
          </div>
        )}
      </>
    );
  }
  function renderReferenceGrid(selection: boolean) {
    // Picked references come first; each group keeps its newest-first order.
    const picked = new Set(selection ? project?.referenceIds : []);
    const orderedReferences = [
      ...referenceList.filter((r) => picked.has(r.id)),
      ...referenceList.filter((r) => !picked.has(r.id)),
    ];
    return (
      <>
        <motion.div
          className="reference-grid"
          layout={!reduceMotion}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        >
          <AnimatePresence initial={false} mode="popLayout">
            {orderedReferences.map((r) => (
              <motion.article
                key={r.id}
                layout={!reduceMotion}
                {...cardGridMotion}
                className={`reference-card ${selection && project?.referenceIds.includes(r.id) ? "chosen" : ""}`}
              >
                <button
                  className="reference-image-button"
                  onClick={() => setPreview(r)}
                  aria-label={`Preview ${r.name}`}
                >
                  <Photo src={r.url} alt={r.name} />
                  <span className="reference-category">
                    {r.sample ? `Example · ${r.category}` : r.category}
                  </span>
                </button>
                <button
                  className="reference-settings-button"
                  onClick={() => {
                    setReferenceSettings(r);
                    setReferenceDeleteBlock(null);
                    setReferenceDeleteError("");
                    setDialog("reference-settings");
                  }}
                  aria-label={`Open settings for ${r.name}`}
                >
                  <Settings2 size={15} />
                </button>
                <div className="reference-card-info">
                  <div>
                    <strong>{r.name}</strong>
                    {selection && (
                      <button
                        className={`reference-select ${project?.referenceIds.includes(r.id) ? "checked" : ""}`}
                        aria-label={`${project?.referenceIds.includes(r.id) ? "Remove" : "Add"} ${r.name} ${project?.referenceIds.includes(r.id) ? "from" : "to"} project`}
                        aria-pressed={project?.referenceIds.includes(r.id)}
                        onClick={() => toggleReference(r.id)}
                      >
                        {project?.referenceIds.includes(r.id) ? (
                          <Check size={15} />
                        ) : (
                          <Plus size={15} />
                        )}
                      </button>
                    )}
                  </div>
                  <p>{r.description || "Ready for a story of its own."}</p>
                  <span className="reference-handle">
                    @{referenceHandle(r)}
                  </span>
                </div>
              </motion.article>
            ))}
            <motion.button
              key="upload-reference"
              layout={!reduceMotion}
              {...cardGridMotion}
              className="upload-reference-card"
              onClick={() =>
                selection
                  ? uploadProjectReference()
                  : setDialog(user ? "upload" : "auth")
              }
            >
              <span>
                <ImagePlus size={25} />
              </span>
              <strong>Add a little inspiration</strong>
              <p>Upload a reference image</p>
              <span className="small">JPEG, PNG, WebP</span>
            </motion.button>
          </AnimatePresence>
        </motion.div>
        {!referenceList.length && (
          <p className="search-empty">
            {!user
              ? "Sign in to start your own reference library."
              : refFilter === "All references"
                ? "Your account library is ready for its first reference."
                : `No ${refFilter.toLowerCase()} references match. Add one or choose another group.`}
          </p>
        )}
        <p className="reference-footnote">
          {!user
            ? "Example images are here to help you explore. Sign in to start your own library."
            : "Example images are inspiration only. Your uploads are stored in your account."}
        </p>
      </>
    );
  }
}

function CollectionLoading({ kind }: { kind: "projects" | "references" }) {
  const label = kind === "projects" ? "projects" : "reference library";
  const detail =
    kind === "projects"
      ? "Bringing your saved stories into view."
      : "Bringing your saved characters, places, and objects into view.";

  return (
    <section
      className="collection-loading"
      role="status"
      aria-live="polite"
      aria-label={`Loading your ${label}`}
    >
      <div className="collection-loading-copy">
        <LoaderCircle className="spin" size={18} aria-hidden="true" />
        <div>
          <strong>Loading your {label}</strong>
          <p>{detail}</p>
        </div>
      </div>
      <div
        className={`collection-skeleton-grid ${kind === "projects" ? "project-grid" : "reference-grid"}`}
        aria-hidden="true"
      >
        {Array.from({ length: 3 }, (_, index) => (
          <div className="collection-skeleton-card" key={index}>
            <span className="collection-skeleton-media" />
            <span className="collection-skeleton-title" />
            <span className="collection-skeleton-meta" />
          </div>
        ))}
      </div>
    </section>
  );
}

/* WalletDialog moved to ./wallet-dialog.tsx */
