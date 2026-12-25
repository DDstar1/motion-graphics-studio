"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Pause,
  Play,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Modal } from "./ui";
import styles from "./ai-edit-studio.module.css";
import { supabase } from "@/lib/supabase";
import { loadAiEditCandidate, loadAiEditData, saveAiEditSections, type PersistedEdit } from "@/lib/ai-edit-store";
import { formatDuration, progressView, type RenderProgress } from "@/lib/render-progress";
import { useNow } from "./clip-editor";

// ── Types ──────────────────────────────────────────────────────────

type EditVideo = {
  id: string;
  name: string;
  url: string;
  file?: File;
  storagePath?: string;
  clipId?: string | null;
  edit?: PersistedEdit | null;
  duration: number;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
};

type EditSection = {
  id: string;
  videoId: string;
  startFrame: number;
  endFrame: number;
  text: string;
  expandedPrompt: string;
};

type BatchStatus =
  | "drafting"
  | "preparing"
  | "generating"
  | "splicing"
  | "ready"
  | "failed";

type BatchState = {
  status: BatchStatus;
  progress: number;
  candidateUrl?: string;
  error?: string;
  jobId?: string;
  clipId?: string;
  submittedAt?: string;
  /** The worker's current step, e.g. "Rendering · step 3 of 8". */
  label?: string;
  /** The job's latest worker progress and status, for elapsed time and time left. */
  workerProgress?: RenderProgress | null;
  jobStatus?: string;
};

const DRAFTING: BatchState = { status: "drafting", progress: 0 };
const ACTIVE_JOB = ["submitting", "queued", "running"];

/** The batch bar's state for a video's latest generation, as loaded from the database. */
function batchFromEdit(edit: PersistedEdit | null | undefined, clipId: string | null | undefined): BatchState {
  if (!edit || !clipId) return DRAFTING;
  if (ACTIVE_JOB.includes(edit.status))
    return { status: "generating", progress: 0, jobId: edit.jobId, clipId, submittedAt: edit.createdAt };
  if (edit.status === "completed" && edit.candidateUrl)
    return { status: "ready", progress: 100, jobId: edit.jobId, clipId, candidateUrl: edit.candidateUrl };
  if (edit.status === "failed") return { status: "failed", progress: 0, error: edit.error ?? undefined };
  return DRAFTING;
}

async function authHeaders() {
  const { data } = await supabase!.auth.getSession();
  if (!data.session) throw new Error("Sign in to generate edits.");
  return { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` };
}

// ── FL2VA frame-snapping ───────────────────────────────────────────

const MIN_SECTION_FRAMES = 37;
const MAX_SECTION_SECONDS = 14;
const FRAME_MOD = 17;
const VALID_REM = 3;
const DEFAULT_SECTION_FRAMES = 54;
const DEFAULT_FPS = 30;

function maxSectionFrames(fps: number) {
  return Math.floor(MAX_SECTION_SECONDS * fps);
}

function snapFrameLength(raw: number, fps = DEFAULT_FPS): number {
  const cap = maxSectionFrames(fps);
  if (raw < MIN_SECTION_FRAMES) return MIN_SECTION_FRAMES;
  if (raw > cap) raw = cap;
  const rem = ((raw % FRAME_MOD) + FRAME_MOD) % FRAME_MOD;
  if (rem === VALID_REM) return raw;
  const lower = raw - rem + VALID_REM;
  const upper = lower + FRAME_MOD;
  if (upper > cap) return lower >= MIN_SECTION_FRAMES ? lower : MIN_SECTION_FRAMES;
  const best =
    lower >= MIN_SECTION_FRAMES && raw - lower <= upper - raw
      ? lower
      : upper;
  return best >= MIN_SECTION_FRAMES ? best : MIN_SECTION_FRAMES;
}

function isValidLength(frames: number, fps = DEFAULT_FPS) {
  return frames >= MIN_SECTION_FRAMES && frames <= maxSectionFrames(fps) && frames % FRAME_MOD === VALID_REM;
}

function frameToSec(f: number, fps: number) {
  return f / fps;
}
function secToFrame(s: number, fps: number) {
  return Math.round(s * fps);
}

// ── Helpers ────────────────────────────────────────────────────────

function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec % 1) * 10);
  return `${m}:${String(s).padStart(2, "0")}.${ms}`;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

// ── FramePreview ───────────────────────────────────────────────────

function FramePreview({ url, timeSec }: { url: string; timeSec: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const seek = () => {
      v.currentTime = Math.max(0, timeSec);
    };
    if (v.readyState >= 1) seek();
    else v.addEventListener("loadedmetadata", seek, { once: true });
  }, [timeSec]);
  return (
    <video
      ref={ref}
      src={url}
      muted
      playsInline
      preload="auto"
      className={styles.framePreview}
    />
  );
}

// ── Snapped pill ───────────────────────────────────────────────────

function SnappedPill({ frames, fps }: { frames: number; fps: number }) {
  return (
    <span className={styles.snappedPill}>
      Snapped to {frames}f ({(frames / fps).toFixed(2)}s)
    </span>
  );
}

// ── Progress stages ────────────────────────────────────────────────

const STAGE_LABELS: Record<string, string> = {
  preparing: "Starting",
  generating: "Generating edits",
  splicing: "Joining with the original audio",
};

// ═══════════════════════════════════════════════════════════════════
// AiEditStudio
// ═══════════════════════════════════════════════════════════════════

export function AiEditStudio({
  projectId,
  projectTitle,
  userId,
  onBack,
  onRename,
}: {
  projectId: string;
  projectTitle: string;
  userId?: string;
  onBack: () => void;
  onRename?: (title: string) => void;
}) {
  const [videos, setVideos] = useState<EditVideo[]>([]);
  const [sections, setSections] = useState<EditSection[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  // One batch per video, so switching videos keeps each edit's progress.
  const [batches, setBatches] = useState<Record<string, BatchState>>({});
  const batch = (selectedVideoId && batches[selectedVideoId]) || DRAFTING;
  const setVideoBatch = useCallback((videoId: string, next: BatchState) =>
    setBatches((current) => ({ ...current, [videoId]: next })), []);
  const setBatch = (next: BatchState) => { if (selectedVideoId) setVideoBatch(selectedVideoId, next); };
  const [reviewBusy, setReviewBusy] = useState(false);
  const [coldStartNotice, setColdStartNotice] = useState(false);
  const [compareMode, setCompareMode] = useState<"original" | "edited">(
    "original",
  );
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(projectTitle);
  const fileRef = useRef<HTMLInputElement>(null);
  const playerRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const timelineRef = useRef<HTMLDivElement>(null);
  const [snappedInfo, setSnappedInfo] = useState<{
    id: string;
    frames: number;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialLoad = useRef(true);

  // ── Load persisted data on mount ──
  useEffect(() => {
    if (!supabase || !userId) { setLoading(false); return; }
    const client = supabase;
    let cancelled = false;
    loadAiEditData(client, userId, projectId).then((data) => {
      if (cancelled) return;
      if (data.videos.length) {
        const loaded: EditVideo[] = data.videos.map((v) => ({
          id: v.id, name: v.name, url: v.playbackUrl,
          storagePath: v.storagePath, clipId: v.clipId, edit: v.edit, duration: v.duration,
          width: v.width, height: v.height, fps: v.fps, totalFrames: v.totalFrames,
        }));
        setVideos(loaded);
        setSelectedVideoId(loaded[0].id);
        setBatches(Object.fromEntries(loaded.map((v) => [v.id, batchFromEdit(v.edit, v.clipId)])));
      }
      if (data.sections.length) {
        setSections(data.sections.map((s) => ({
          id: s.id, videoId: s.videoId,
          startFrame: s.startFrame, endFrame: s.endFrame,
          text: s.text, expandedPrompt: s.expandedPrompt,
        })));
      }
      initialLoad.current = false;
      setLoading(false);
    }).catch((err) => {
      console.error("Failed to load AI edit data", err);
      initialLoad.current = false;
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [userId, projectId]);

  // ── Debounced section save ──
  useEffect(() => {
    if (initialLoad.current || !supabase || !userId) return;
    const client = supabase;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const current = sectionsRef.current;
      saveAiEditSections(client, userId, projectId, current.map((s) => ({
        id: s.id, videoId: s.videoId,
        startFrame: s.startFrame, endFrame: s.endFrame,
        text: s.text, expandedPrompt: s.expandedPrompt,
      }))).catch((err) => console.error("Failed to save sections", err));
    }, 1200);
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [sections, userId, projectId]);

  const selectedVideo = videos.find((v) => v.id === selectedVideoId);

  // ── Generation: start, follow, review ──
  const activeJobs = Object.entries(batches)
    .filter(([, b]) => b.jobId && b.clipId && ["preparing", "generating", "splicing"].includes(b.status))
    .map(([videoId, b]) => [videoId, b.jobId, b.clipId, b.submittedAt ?? ""].join(",")).join("|");

  useEffect(() => {
    if (!activeJobs || !supabase) return;
    const client = supabase;
    let stopped = false;
    const poll = async () => {
      for (const entry of activeJobs.split("|")) {
        const [videoId, jobId, clipId, submittedAt] = entry.split(",");
        try {
          const res = await fetch(`/api/renders?jobId=${jobId}`, { headers: await authHeaders(), cache: "no-store" });
          const job = await res.json().catch(() => ({}));
          if (stopped) return;
          if (!res.ok) continue;
          if (job.status === "completed") {
            const candidateUrl = await loadAiEditCandidate(client, clipId);
            if (stopped) return;
            setVideoBatch(videoId, candidateUrl
              ? { status: "ready", progress: 100, jobId, clipId, candidateUrl }
              : DRAFTING);
            if (candidateUrl) setCompareMode("edited");
          } else if (job.status === "failed" || job.status === "cancelled") {
            setVideoBatch(videoId, { status: "failed", progress: 0,
              error: job.error_message || "Generation failed. Please try again." });
          } else {
            const view = progressView(job.progress as RenderProgress | null, submittedAt || job.created_at, Date.now(), job.status);
            const stage = (job.progress as RenderProgress | null)?.stage;
            setVideoBatch(videoId, { status: stage === "saving" || stage === "finishing" ? "splicing" : "generating",
              progress: view.percent ?? 0, jobId, clipId, submittedAt: submittedAt || job.created_at, label: view.label,
              workerProgress: (job.progress as RenderProgress | null) ?? null, jobStatus: job.status });
          }
        } catch (err) {
          console.error("Edit status check failed", err);
        }
      }
    };
    void poll();
    const timer = setInterval(poll, 5000);
    return () => { stopped = true; clearInterval(timer); };
  }, [activeJobs, setVideoBatch]);

  async function generateEdits() {
    if (!selectedVideo || !supabase || !userId) return;
    const videoId = selectedVideo.id;
    const client = supabase;
    setVideoBatch(videoId, { status: "preparing", progress: 0, label: "Saving your sections" });
    try {
      // Save now so the server reads exactly what is on screen.
      if (saveTimer.current) clearTimeout(saveTimer.current);
      await saveAiEditSections(client, userId, projectId, sectionsRef.current.map((s) => ({
        id: s.id, videoId: s.videoId, startFrame: s.startFrame, endFrame: s.endFrame,
        text: s.text, expandedPrompt: s.expandedPrompt,
      })));
      const res = await fetch("/api/ai-edits/generate", {
        method: "POST", headers: await authHeaders(), body: JSON.stringify({ projectId, videoId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "The edit could not be started.");
      setVideos((current) => current.map((v) => v.id === videoId ? { ...v, clipId: body.clipId } : v));
      setVideoBatch(videoId, { status: "generating", progress: 0, jobId: body.jobId, clipId: body.clipId,
        submittedAt: new Date().toISOString(), label: "Looking for a GPU" });
      if (body.coldStart === true) setColdStartNotice(true);
    } catch (err) {
      setVideoBatch(videoId, { status: "failed", progress: 0,
        error: err instanceof Error ? err.message : "The edit could not be started." });
    }
  }

  async function reviewEdit(action: "accept" | "discard") {
    if (!selectedVideo || reviewBusy) return;
    const videoId = selectedVideo.id;
    setReviewBusy(true);
    try {
      const res = await fetch("/api/ai-edits/videos", {
        method: "PATCH", headers: await authHeaders(), body: JSON.stringify({ videoId, action }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "That did not save. Please try again.");
      if (action === "accept") {
        setVideos((current) => current.map((v) => v.id === videoId
          ? { ...v, url: body.video.playbackUrl, storagePath: body.video.storagePath } : v));
        // The accepted sections are now part of the video.
        setSections((current) => current.filter((s) => s.videoId !== videoId));
      }
      setCompareMode("original");
      setVideoBatch(videoId, DRAFTING);
    } catch (err) {
      const error = err instanceof Error ? err.message : "That did not save. Please try again.";
      setBatches((current) => ({ ...current, [videoId]: { ...(current[videoId] ?? DRAFTING), error } }));
    } finally {
      setReviewBusy(false);
    }
  }

  const videoSections = useMemo(
    () =>
      sections
        .filter((s) => s.videoId === selectedVideoId)
        .sort((a, b) => a.startFrame - b.startFrame),
    [sections, selectedVideoId],
  );
  const currentFrame = selectedVideo
    ? secToFrame(currentTime, selectedVideo.fps)
    : 0;

  // ── Video file handler ──

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const probe = document.createElement("video");
      probe.preload = "metadata";
      probe.onloadedmetadata = () => {
        const fps = DEFAULT_FPS;
        const totalFrames = Math.round(probe.duration * fps);
        const localId = crypto.randomUUID();
        const newVideo: EditVideo = {
          id: localId,
          name: file.name,
          url,
          file,
          duration: probe.duration,
          width: probe.videoWidth,
          height: probe.videoHeight,
          fps,
          totalFrames,
        };
        setVideos((prev) => [...prev, newVideo]);
        setSelectedVideoId(localId);

        if (!supabase || !userId) return;
        (async () => {
          try {
            const { data: session } = await supabase.auth.getSession();
            if (!session.session) return;
            const res = await fetch("/api/ai-edits/videos", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.session.access_token}` },
              body: JSON.stringify({
                projectId, name: file.name, duration: probe.duration,
                width: probe.videoWidth, height: probe.videoHeight,
                fps, totalFrames,
              }),
            });
            if (!res.ok) { console.error("Video registration failed"); return; }
            const { video, uploadUrl } = await res.json();
            await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": "video/mp4" } });
            setVideos((prev) => prev.map((v) =>
              v.id === localId ? { ...v, id: video.id, storagePath: video.storagePath, url: video.playbackUrl } : v,
            ));
            setSections((prev) => prev.map((s) =>
              s.videoId === localId ? { ...s, videoId: video.id } : s,
            ));
            setSelectedVideoId((prev) => prev === localId ? video.id : prev);
            URL.revokeObjectURL(url);
          } catch (err) { console.error("Video upload failed", err); }
        })();
      };
      probe.src = url;
      e.target.value = "";
    },
    [userId, projectId],
  );

  // ── Cleanup blob URLs ──

  useEffect(() => {
    return () => {
      videos.forEach((v) => { if (v.file) URL.revokeObjectURL(v.url); });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function removeVideo(id: string) {
    const v = videos.find((vid) => vid.id === id);
    if (v?.file) URL.revokeObjectURL(v.url);
    setVideos((prev) => prev.filter((vid) => vid.id !== id));
    setSections((prev) => prev.filter((s) => s.videoId !== id));
    if (selectedVideoId === id) {
      setSelectedVideoId(videos.find((vid) => vid.id !== id)?.id ?? null);
    }
    if (v?.storagePath && supabase) {
      supabase.auth.getSession().then(({ data: session }) => {
        if (!session.session) return;
        fetch("/api/ai-edits/videos", {
          method: "DELETE",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.session.access_token}` },
          body: JSON.stringify({ videoId: id }),
        }).catch((err) => console.error("Video delete failed", err));
      });
    }
  }

  // ── Player sync ──

  useEffect(() => {
    const v = playerRef.current;
    if (!v) return;
    const onTime = () => setCurrentTime(v.currentTime);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
    };
  }, [selectedVideoId]);

  function togglePlay() {
    const v = playerRef.current;
    if (!v) return;
    if (v.paused) v.play();
    else v.pause();
  }

  function seekTo(sec: number) {
    const v = playerRef.current;
    if (!v || !selectedVideo) return;
    v.currentTime = clamp(sec, 0, selectedVideo.duration);
    setCurrentTime(v.currentTime);
  }

  // ── Section management ──

  function addSectionAtPlayhead() {
    if (!selectedVideo) return;
    const fps = selectedVideo.fps;
    const total = selectedVideo.totalFrames;
    const center = currentFrame;
    const half = Math.floor(DEFAULT_SECTION_FRAMES / 2);
    let start = clamp(center - half, 0, total - DEFAULT_SECTION_FRAMES);
    let end = start + DEFAULT_SECTION_FRAMES;
    if (end > total) {
      end = total;
      start = Math.max(0, end - DEFAULT_SECTION_FRAMES);
    }
    const length = snapFrameLength(end - start, fps);
    end = Math.min(start + length, total);
    if (end - start < MIN_SECTION_FRAMES) return;

    const overlaps = videoSections.some(
      (s) => start < s.endFrame && end > s.startFrame,
    );
    if (overlaps) return;

    setSections((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        videoId: selectedVideo.id,
        startFrame: start,
        endFrame: end,
        text: "",
        expandedPrompt: "",
      },
    ]);
    setSnappedInfo({ id: "new", frames: end - start });
    setTimeout(() => setSnappedInfo(null), 2500);
  }

  function updateSection(id: string, patch: Partial<EditSection>) {
    setSections((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    );
  }

  function removeSection(id: string) {
    setSections((prev) => prev.filter((s) => s.id !== id));
  }

  function setSectionBound(
    id: string,
    edge: "start" | "end",
    frame: number,
  ) {
    if (!selectedVideo) return;
    const sec = sections.find((s) => s.id === id);
    if (!sec) return;
    const total = selectedVideo.totalFrames;

    let start = edge === "start" ? clamp(frame, 0, total) : sec.startFrame;
    let end = edge === "end" ? clamp(frame, 0, total) : sec.endFrame;
    if (start >= end) return;

    const rawLen = end - start;
    const snapped = snapFrameLength(rawLen, selectedVideo.fps);

    if (edge === "end") {
      end = start + snapped;
      if (end > total) {
        end = total;
        start = Math.max(0, end - snapped);
      }
    } else {
      start = end - snapped;
      if (start < 0) {
        start = 0;
        end = Math.min(snapped, total);
      }
    }

    const others = videoSections.filter((s) => s.id !== id);
    const overlaps = others.some(
      (s) => start < s.endFrame && end > s.startFrame,
    );
    if (overlaps) return;

    updateSection(id, { startFrame: start, endFrame: end });
    if (snapped !== rawLen) {
      setSnappedInfo({ id, frames: snapped });
      setTimeout(() => setSnappedInfo(null), 2500);
    }
  }

  function setStartToPlayhead(id: string) {
    setSectionBound(id, "start", currentFrame);
  }
  function setEndToPlayhead(id: string) {
    setSectionBound(id, "end", currentFrame);
  }

  // ── Timeline drag ──

  const dragRef = useRef<{
    sectionId: string;
    edge: "start" | "end";
  } | null>(null);

  function onTimelineMouseDown(
    e: React.MouseEvent,
    sectionId: string,
    edge: "start" | "end",
  ) {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = { sectionId, edge };

    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current || !selectedVideo || !timelineRef.current) return;
      const rect = timelineRef.current.getBoundingClientRect();
      const pct = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      const frame = Math.round(pct * selectedVideo.totalFrames);
      setSectionBound(dragRef.current.sectionId, dragRef.current.edge, frame);
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  // ── Timeline click to seek ──

  function onTimelineClick(e: React.MouseEvent) {
    if (!selectedVideo || !timelineRef.current) return;
    const rect = timelineRef.current.getBoundingClientRect();
    const pct = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    seekTo(pct * selectedVideo.duration);
  }

  // ── Scrubber drag ──

  function onScrubberMouseDown(e: React.MouseEvent) {
    if (!selectedVideo || !timelineRef.current) return;
    e.preventDefault();
    const rect = timelineRef.current.getBoundingClientRect();
    const seek = (ev: MouseEvent) => {
      const pct = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      seekTo(pct * selectedVideo!.duration);
    };
    seek(e.nativeEvent);
    const onUp = () => {
      window.removeEventListener("mousemove", seek);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", seek);
    window.addEventListener("mouseup", onUp);
  }

  // ── Editable title ──

  function commitTitle() {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== projectTitle) onRename?.(trimmed);
    else setTitleDraft(projectTitle);
  }

  // ── Summary for batch bar ──

  const totalSectionFrames = videoSections.reduce(
    (sum, s) => sum + (s.endFrame - s.startFrame),
    0,
  );
  const allPromptsFilled = videoSections.every((s) => s.text.trim());
  const isDrafting = batch.status === "drafting";
  const isProcessing = ["preparing", "generating", "splicing"].includes(
    batch.status,
  );
  const isReady = batch.status === "ready";
  // The same live view as a clip's video generation: stage, elapsed, time left.
  const now = useNow(isProcessing);
  const liveView = batch.submittedAt
    ? progressView(batch.workerProgress, batch.submittedAt, now, batch.jobStatus)
    : null;

  // ── Tick marks for timeline ──

  function timelineTicks(duration: number) {
    const interval = duration <= 10 ? 1 : duration <= 30 ? 5 : 10;
    const ticks: number[] = [];
    for (let t = interval; t < duration; t += interval) ticks.push(t);
    return { ticks, interval };
  }

  // ════════════════════════════════════════════════════════════════
  // Render
  // ════════════════════════════════════════════════════════════════

  return (
    <div className={styles.page}>
      {/* ── Header ── */}
      <div className={styles.header}>
        <button
          className={styles.iconBtn}
          onClick={onBack}
          aria-label="Back to projects"
        >
          <ArrowLeft size={18} />
        </button>
        <div className={styles.headerText}>
          <span className={styles.headerEyebrow}>AI EDIT</span>
          {editingTitle ? (
            <input
              className={styles.titleInput}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitTitle();
                if (e.key === "Escape") {
                  setTitleDraft(projectTitle);
                  setEditingTitle(false);
                }
              }}
              autoFocus
            />
          ) : (
            <h2
              className={styles.headerTitle}
              onClick={() => {
                if (onRename) {
                  setTitleDraft(projectTitle);
                  setEditingTitle(true);
                }
              }}
              style={onRename ? { cursor: "pointer" } : undefined}
              title={onRename ? "Click to rename" : undefined}
            >
              {projectTitle}
            </h2>
          )}
        </div>
      </div>

      {/* ── Upload area ── */}
      <input
        ref={fileRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm"
        onChange={handleFileSelect}
        hidden
      />
      {videos.length === 0 ? (
        <div
          className={styles.uploadArea}
          onClick={() => fileRef.current?.click()}
        >
          <span className={styles.uploadAreaIcon}>
            <Upload size={24} />
          </span>
          <span className={styles.uploadAreaTitle}>
            Upload a video to edit
          </span>
          <span className={styles.uploadAreaHint}>
            MP4, MOV or WebM — max 100 MB, up to 30 minutes
          </span>
        </div>
      ) : (
        <>
          {/* ── Video list ── */}
          <div className={styles.videoList}>
            {videos.map((v) => (
              <div
                key={v.id}
                className={`${styles.videoCard} ${selectedVideoId === v.id ? styles.videoCardSelected : ""}`}
                onClick={() => setSelectedVideoId(v.id)}
              >
                <div className={styles.videoThumb}>
                  <video src={v.url} muted playsInline preload="metadata" />
                  <span className={styles.videoDuration}>
                    {formatTime(v.duration)}
                  </span>
                </div>
                <div className={styles.videoInfo}>
                  <span className={styles.videoName}>{v.name}</span>
                  <span className={styles.videoMeta}>
                    {v.width}×{v.height} · {v.fps} fps ·{" "}
                    {sections.filter((s) => s.videoId === v.id).length} section
                    {sections.filter((s) => s.videoId === v.id).length !== 1
                      ? "s"
                      : ""}
                  </span>
                </div>
                <div className={styles.videoActions}>
                  <button
                    className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      removeVideo(v.id);
                    }}
                    aria-label="Remove video"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
            <button
              className={styles.addVideoBtn}
              onClick={() => fileRef.current?.click()}
            >
              <Plus size={15} /> Add another video
            </button>
          </div>

          {/* ── Player + Editor for selected video ── */}
          {selectedVideo && (
            <>
              {/* Player stage */}
              <div
                className={styles.playerStage}
                style={
                  selectedVideo.height > selectedVideo.width
                    ? { maxWidth: 320 }
                    : undefined
                }
              >
                <div className={styles.playerWrap}>
                  <video
                    ref={playerRef}
                    key={selectedVideo.id}
                    src={
                      isReady && compareMode === "edited" && batch.candidateUrl
                        ? batch.candidateUrl
                        : selectedVideo.url
                    }
                    className={styles.playerVideo}
                    muted
                    playsInline
                    preload="auto"
                    onClick={togglePlay}
                  />
                  {!playing && (
                    <button
                      className={styles.playerPlayOverlay}
                      onClick={togglePlay}
                      aria-label="Play"
                    >
                      <Play size={36} fill="white" />
                    </button>
                  )}
                </div>
                <div className={styles.playerControls}>
                  <button
                    className={styles.playerBtn}
                    onClick={togglePlay}
                    aria-label={playing ? "Pause" : "Play"}
                  >
                    {playing ? <Pause size={16} /> : <Play size={16} />}
                  </button>
                  <span className={styles.playerTime}>
                    {formatTime(currentTime)}
                  </span>
                  <span className={styles.playerFrameInfo}>
                    Frame {currentFrame} / {selectedVideo.totalFrames}
                  </span>
                  {isReady && (
                    <div className={styles.compareToggle}>
                      <button
                        className={`${styles.compareBtn} ${compareMode === "original" ? styles.compareBtnActive : ""}`}
                        onClick={() => setCompareMode("original")}
                      >
                        Original
                      </button>
                      <button
                        className={`${styles.compareBtn} ${compareMode === "edited" ? styles.compareBtnActive : ""}`}
                        onClick={() => setCompareMode("edited")}
                      >
                        AI Edited
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Interactive timeline */}
              <div className={styles.timelineWrap}>
                <div
                  ref={timelineRef}
                  className={styles.timeline}
                  onMouseDown={onScrubberMouseDown}
                >
                  {/* Time ticks */}
                  {(() => {
                    const { ticks } = timelineTicks(selectedVideo.duration);
                    return ticks.map((t) => (
                      <div
                        key={t}
                        className={styles.timelineTick}
                        style={{
                          left: `${(t / selectedVideo.duration) * 100}%`,
                        }}
                      >
                        <span className={styles.timelineTickLabel}>
                          {formatTime(t)}
                        </span>
                      </div>
                    ));
                  })()}
                  {/* Section blocks */}
                  {videoSections.map((s, i) => {
                    const left =
                      (s.startFrame / selectedVideo.totalFrames) * 100;
                    const width =
                      ((s.endFrame - s.startFrame) /
                        selectedVideo.totalFrames) *
                      100;
                    return (
                      <div
                        key={s.id}
                        className={styles.timelineSection}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        title={`${formatTime(frameToSec(s.startFrame, selectedVideo.fps))} – ${formatTime(frameToSec(s.endFrame, selectedVideo.fps))}`}
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        <div
                          className={styles.timelineHandle}
                          style={{ left: -7 }}
                          onMouseDown={(e) =>
                            onTimelineMouseDown(e, s.id, "start")
                          }
                        />
                        <span className={styles.timelineSectionLabel}>
                          {i + 1}
                        </span>
                        <div
                          className={styles.timelineHandle}
                          style={{ right: -7 }}
                          onMouseDown={(e) =>
                            onTimelineMouseDown(e, s.id, "end")
                          }
                        />
                      </div>
                    );
                  })}
                  {/* Playhead needle */}
                  <div
                    className={styles.playhead}
                    style={{
                      left: `${(currentTime / selectedVideo.duration) * 100}%`,
                    }}
                  />
                </div>
                <button
                  className={styles.markSectionBtn}
                  onClick={addSectionAtPlayhead}
                  disabled={isProcessing || isReady}
                >
                  <Crosshair size={14} /> Mark section at playhead
                </button>
              </div>

              {/* Section cards */}
              <div className={styles.sections}>
                {videoSections.length === 0 ? (
                  <div className={styles.empty}>
                    <span className={styles.emptyIcon}>
                      <Scissors size={28} />
                    </span>
                    <strong>No sections yet</strong>
                    <span>
                      Position the playhead and click "Mark section" to select
                      a range for AI editing.
                    </span>
                  </div>
                ) : (
                  videoSections.map((s, i) => {
                    const len = s.endFrame - s.startFrame;
                    const startSec = frameToSec(
                      s.startFrame,
                      selectedVideo.fps,
                    );
                    const endSec = frameToSec(s.endFrame, selectedVideo.fps);
                    return (
                      <div key={s.id} className={styles.sectionCard}>
                        <div className={styles.sectionHeader}>
                          <span className={styles.sectionBadge}>
                            <Scissors size={13} /> Section {i + 1}
                          </span>
                          <span className={styles.sectionRange}>
                            {formatTime(startSec)} – {formatTime(endSec)} ·{" "}
                            {(len / selectedVideo.fps).toFixed(1)}s · {len}f
                            {!isValidLength(len, selectedVideo.fps) && (
                              <span className={styles.invalidLen}>
                                {" "}
                                {len > maxSectionFrames(selectedVideo.fps) ? "(too long — max 14s)" : "(invalid)"}
                              </span>
                            )}
                          </span>
                          {snappedInfo?.id === s.id && (
                            <SnappedPill
                              frames={snappedInfo.frames}
                              fps={selectedVideo.fps}
                            />
                          )}
                          <button
                            className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                            onClick={() => removeSection(s.id)}
                            aria-label="Remove section"
                            disabled={isProcessing || isReady}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>

                        {/* Anchor frame previews */}
                        <div className={styles.anchorFrames}>
                          <div className={styles.anchorFrame}>
                            <FramePreview
                              url={selectedVideo.url}
                              timeSec={startSec}
                            />
                            <span className={styles.anchorLabel}>
                              Start frame
                            </span>
                            <button
                              className={styles.anchorAction}
                              onClick={() => setStartToPlayhead(s.id)}
                              disabled={isProcessing || isReady}
                            >
                              <Crosshair size={12} /> Set from playhead
                            </button>
                            <div className={styles.nudgeRow}>
                              <button
                                className={styles.nudgeBtn}
                                onClick={() => setSectionBound(s.id, "start", s.startFrame - 17)}
                                disabled={isProcessing || isReady}
                                title="Nudge start back 17 frames"
                              >
                                <ChevronLeft size={12} /> −17f
                              </button>
                              <button
                                className={styles.nudgeBtn}
                                onClick={() => setSectionBound(s.id, "start", s.startFrame + 17)}
                                disabled={isProcessing || isReady}
                                title="Nudge start forward 17 frames"
                              >
                                +17f <ChevronRight size={12} />
                              </button>
                            </div>
                          </div>
                          <div className={styles.fl2vaBridge}>
                            <ArrowRight size={16} />
                            <span>FL2VA</span>
                            <ArrowRight size={16} />
                          </div>
                          <div className={styles.anchorFrame}>
                            <FramePreview
                              url={selectedVideo.url}
                              timeSec={endSec}
                            />
                            <span className={styles.anchorLabel}>
                              End frame
                            </span>
                            <button
                              className={styles.anchorAction}
                              onClick={() => setEndToPlayhead(s.id)}
                              disabled={isProcessing || isReady}
                            >
                              <Crosshair size={12} /> Set from playhead
                            </button>
                            <div className={styles.nudgeRow}>
                              <button
                                className={styles.nudgeBtn}
                                onClick={() => setSectionBound(s.id, "end", s.endFrame - 17)}
                                disabled={isProcessing || isReady}
                                title="Nudge end back 17 frames"
                              >
                                <ChevronLeft size={12} /> −17f
                              </button>
                              <button
                                className={styles.nudgeBtn}
                                onClick={() => setSectionBound(s.id, "end", s.endFrame + 17)}
                                disabled={isProcessing || isReady}
                                title="Nudge end forward 17 frames"
                              >
                                +17f <ChevronRight size={12} />
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Prompt */}
                        <textarea
                          className={styles.sectionPrompt}
                          value={s.text}
                          onChange={(e) =>
                            updateSection(s.id, { text: e.target.value })
                          }
                          placeholder="Describe the visual transformation or motion between the Start and End frames…"
                          disabled={isProcessing || isReady}
                        />
                      </div>
                    );
                  })
                )}
                {isDrafting && videoSections.length > 0 && (
                  <button
                    className={styles.addSectionBtn}
                    onClick={addSectionAtPlayhead}
                  >
                    <Plus size={15} /> Add section
                  </button>
                )}
              </div>

              {/* ── Batch action bar ── */}
              {videoSections.length > 0 && (
                <div
                  className={`${styles.batchBar} ${isReady ? styles.batchBarReview : ""}`}
                >
                  {isDrafting && (
                    <>
                      <div className={styles.batchInfo}>
                        <span className={styles.batchLabel}>Sections</span>
                        <span className={styles.batchValue}>
                          {videoSections.length} section
                          {videoSections.length !== 1 ? "s" : ""} ·{" "}
                          {totalSectionFrames} frames
                        </span>
                      </div>
                      <button
                        className={styles.generateBtn}
                        disabled={!allPromptsFilled || !videoSections.length}
                        onClick={generateEdits}
                      >
                        <Sparkles size={16} /> Generate edits
                      </button>
                    </>
                  )}

                  {isProcessing && (
                    <>
                      <div className={styles.batchInfo}>
                        <span className={styles.batchLabel}>
                          {STAGE_LABELS[batch.status] ?? batch.status}
                        </span>
                        {(liveView?.label ?? batch.label) && (
                          <span className={styles.batchValue}>{liveView?.label ?? batch.label}</span>
                        )}
                        <div
                          className={`${styles.progressTrack} ${liveView && liveView.percent === null ? styles.progressIndeterminate : ""}`}
                          role="progressbar"
                          aria-label={liveView?.percentLabel ? `${liveView.percentLabel} progress` : "Edit progress"}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={liveView?.percent ?? undefined}
                        >
                          <div
                            className={styles.progressFill}
                            style={{ width: `${liveView ? (liveView.percent ?? 0) : batch.progress}%` }}
                          />
                        </div>
                        {liveView && (
                          <dl className={styles.progressStats}>
                            <div>
                              <dt>Elapsed</dt>
                              <dd>{formatDuration(liveView.elapsedSeconds)}</dd>
                            </div>
                            <div>
                              <dt>{liveView.percentLabel === "Sampling" ? "Sampling time left" : "Time left"}</dt>
                              <dd>{liveView.remainingSeconds === null ? (liveView.preparing ? "Estimating…" : "—") : `about ${formatDuration(liveView.remainingSeconds)}`}</dd>
                            </div>
                            {(!liveView.preparing || liveView.percent !== null) && <div>
                              <dt>{liveView.percentLabel ?? "Progress"}</dt>
                              <dd>{liveView.percent === null ? "—" : `${Math.round(liveView.percent)}%`}</dd>
                            </div>}
                          </dl>
                        )}
                      </div>
                    </>
                  )}

                  {isReady && (
                    <>
                      <div className={styles.batchInfo}>
                        <span className={styles.batchLabel}>Review</span>
                        <span className={styles.batchValue}>
                          {videoSections.length} section
                          {videoSections.length !== 1 ? "s" : ""} generated
                        </span>
                        {batch.error && (
                          <span className={styles.batchValue}>{batch.error}</span>
                        )}
                      </div>
                      <div className={styles.reviewActions}>
                        <button className={styles.discardBtn} disabled={reviewBusy}
                          onClick={() => reviewEdit("discard")}>
                          <X size={16} /> Discard changes
                        </button>
                        <button className={styles.acceptBtn} disabled={reviewBusy}
                          onClick={() => reviewEdit("accept")}>
                          <Check size={16} /> Accept edit
                        </button>
                      </div>
                    </>
                  )}

                  {batch.status === "failed" && (
                    <>
                      <div className={styles.batchInfo}>
                        <span className={styles.batchLabel}>Failed</span>
                        <span className={styles.batchValue}>
                          {batch.error ?? "Generation failed. Please try again."}
                        </span>
                      </div>
                      <button
                        className={styles.generateBtn}
                        onClick={() =>
                          setBatch({ status: "drafting", progress: 0 })
                        }
                      >
                        Try again
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
      {coldStartNotice && (
        <Modal title="Your first edit needs a GPU to start" eyebrow="APPROXIMATE WAIT"
          onClose={() => setColdStartNotice(false)}>
          <p className="modal-intro">
            Starting your GPU. Your first edit may take about{" "}
            <strong>30–45 minutes</strong> to prepare before sections generate.
          </p>
          <p className="modal-intro">
            You’re queued. You can leave this page and return later to see
            progress.
          </p>
          <div className="modal-footer">
            <button className="button primary" onClick={() => setColdStartNotice(false)}>Got it</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// AiEditUploadForm
// ═══════════════════════════════════════════════════════════════════

export function AiEditUploadForm({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (title: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) {
      setError("Video must be under 100 MB.");
      return;
    }
    setError("");
    setUploadProgress(0);
    const reader = new FileReader();
    reader.onprogress = (ev) => {
      if (ev.lengthComputable) setUploadProgress(ev.loaded / ev.total);
    };
    reader.onloadend = () => {
      setUploadProgress(null);
      setFileName(file.name);
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ""));
    };
    reader.readAsArrayBuffer(file);
  }

  return (
    <Modal
      title="Edit a video with AI."
      eyebrow="AI EDIT"
      onClose={onClose}
      className="create-project-modal"
    >
      <p className="modal-intro">
        Upload a video, mark the sections you want to change, and describe
        what they should look like.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setError("Give your project a name.");
            return;
          }
          if (!fileName) {
            setError("Upload a video to get started.");
            return;
          }
          onCreate(title.trim());
        }}
      >
        <label className="field">
          Project name
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Name this edit project"
          />
        </label>
        <label className="field">
          Video
          <input
            ref={fileRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm"
            onChange={handleFile}
            className="file-input"
          />
        </label>
        {uploadProgress !== null && (
          <div style={{ margin: "8px 0 0" }}>
            <div
              style={{
                height: 6,
                borderRadius: 3,
                background: "#e7e5e4",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${Math.round(uploadProgress * 100)}%`,
                  background: "#2D4739",
                  borderRadius: 3,
                  transition: "width 0.15s ease",
                }}
              />
            </div>
            <p style={{ fontSize: 12, color: "#57534e", margin: "4px 0 0" }}>
              Loading… {Math.round(uploadProgress * 100)}%
            </p>
          </div>
        )}
        {fileName && uploadProgress === null && (
          <p style={{ fontSize: 13, color: "#57534e", margin: "4px 0 0" }}>
            Selected: {fileName}
          </p>
        )}
        {error && (
          <p style={{ fontSize: 13, color: "#be123c", margin: "8px 0 0" }}>
            {error}
          </p>
        )}
        <button
          type="submit"
          className="button primary"
          style={{ marginTop: 16 }}
        >
          <Scissors size={16} /> Create AI Edit project
        </button>
      </form>
    </Modal>
  );
}
