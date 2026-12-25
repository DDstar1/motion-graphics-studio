"use client";

import { toolDebug } from "@/lib/debug-log";
import { useVideoSectionUpload, type VideoSource } from "./video-section-upload";
import { publicVideoForClient } from "@/lib/video-links";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Modal } from "./ui";
import { supabase } from "@/lib/supabase";

// ── Types ──────────────────────────────────────────────────────────

type EnhanceVideo = {
  id: string;
  name: string;
  url: string;
  startSeconds: number;
  storagePath?: string;
  resultStoragePath?: string;
  resultUrl?: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
};

type JobStatus =
  | "idle"
  | "submitting"
  | "queued"
  | "downloading"
  | "processing"
  | "uploading"
  | "completed"
  | "failed";

type JobState = {
  id?: string;
  status: JobStatus;
  error?: string;
};

const STATUS_LABELS: Record<JobStatus, string> = {
  idle: "",
  submitting: "Submitting…",
  queued: "Waiting for GPU…",
  downloading: "Downloading video…",
  processing: "Enhancing frames…",
  uploading: "Uploading result…",
  completed: "Done!",
  failed: "Failed",
};

function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatRes(w: number, h: number) {
  return `${w}×${h}`;
}

// ═══════════════════════════════════════════════════════════════════
// VideoEnhanceStudio
// ═══════════════════════════════════════════════════════════════════

export function VideoEnhanceStudio({
  projectId,
  projectTitle,
  userId,
  onBack,
}: {
  projectId: string;
  projectTitle: string;
  userId?: string;
  onBack: () => void;
}) {
  const [video, setVideo] = useState<EnhanceVideo | null>(null);
  const [job, setJob] = useState<JobState>({ status: "idle" });
  const [loading, setLoading] = useState(true);
  const { picker, handleFileSelect, uploading, setUploading, uploadVideo, uploadError, setUploadError, setSelection } =
    useVideoSectionUpload("video_enhance", uploadSection);
  const [compareMode, setCompareMode] = useState<"original" | "enhanced">("original");
  const fileRef = useRef<HTMLInputElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!supabase || !userId) { setLoading(false); return; }
    let cancelled = false;
    (async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session || cancelled) { setLoading(false); return; }
      const token = session.session.access_token;

      const { data: videos } = await supabase
        .from("comfyTR_video_enhance_videos")
        .select("*")
        .eq("project_id", projectId)
        .eq("owner_id", userId)
        .order("created_at", { ascending: false })
        .limit(1);

      if (cancelled) return;
      if (videos?.length) {
        const v = videos[0];
        setVideo({
          id: v.id,
          name: v.name,
          url: publicVideoForClient(supabase, v.storage_path),
          startSeconds: v.start_seconds ?? 0,
          resultUrl: v.result_storage_path ? publicVideoForClient(supabase, v.result_storage_path) : undefined,
          storagePath: v.storage_path,
          resultStoragePath: v.result_storage_path ?? undefined,
          duration: v.duration,
          width: v.width,
          height: v.height,
          fps: v.fps,
          totalFrames: v.total_frames,
        });

        if (v.tool_job_id) {
          const res = await fetch(`/api/video-enhance/jobs/${v.tool_job_id}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            const { job: j } = await res.json();
            setJob({ id: j.id, status: j.status, error: j.error_message });
            if (!["completed", "failed", "cancelled"].includes(j.status)) {
              startPolling(j.id, token);
            }
          }
        }
      }
      setLoading(false);
    })();
    return () => { cancelled = true; stopPolling(); };
  }, [userId, projectId]);

  function startPolling(jobId: string, token: string) {
    stopPolling();
    toolDebug("enhance", "info", "polling started", jobId);
    let lastKey = "";
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/video-enhance/jobs/${jobId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          toolDebug("enhance", "warn", "poll failed", jobId, res.status, await res.text().catch(() => ""));
          return;
        }
        const { job: j } = await res.json();
        const key = `${j.status}|${j.stage}|${j.progress}|${j.error_message}`;
        if (key !== lastKey) { lastKey = key; toolDebug("enhance", "info", "job", jobId, j); }
        setJob({ id: j.id, status: j.status, error: j.error_message });
        if (["completed", "failed", "cancelled"].includes(j.status)) {
          stopPolling();
        }
      } catch (err) {
        toolDebug("enhance", "warn", "poll error", jobId, err);
      }
    }, 3000);
  }

  function stopPolling() {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
  }

  async function uploadSection({ file, width, height }: VideoSource, start: number, end: number) {
    if (!supabase || !userId) return;
    const duration = end - start;
    const fps = 30;
    const totalFrames = Math.max(1, Math.round(duration * fps));
    setUploading(true);
    setUploadError("");
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in to upload a video.");
      const v = await uploadVideo(file, data.session.access_token, {
        projectId, name: file.name, duration, startSeconds: start, width, height, fps, totalFrames,
      });
      setVideo({ id: v.id, name: file.name, storagePath: v.storagePath, url: v.playbackUrl,
        startSeconds: start, duration, width, height, fps, totalFrames });
      setSelection(null);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Video upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function submitEnhance() {
    if (!video || !supabase || !userId || video.id.includes("-") === false) return;
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return;
    const token = session.session.access_token;

    setJob({ status: "submitting" });
    try {
      toolDebug("enhance", "info", "submitting job", { videoId: video.id, projectId });
      const res = await fetch("/api/video-enhance/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ videoId: video.id, projectId }),
      });
      const data = await res.json();
      toolDebug("enhance", "info", "submit response", res.status, data);
      if (!res.ok) {
        setJob({ status: "failed", error: data.error });
        return;
      }
      if (data.resultPath) {
        const resultUrl = publicVideoForClient(supabase, data.resultPath);
        setVideo(current => current?.id === video.id
          ? { ...current, resultStoragePath: data.resultPath, resultUrl }
          : current);
      }
      setJob({ id: data.jobId, status: "queued" });
      startPolling(data.jobId, token);
    } catch (err) {
      toolDebug("enhance", "error", "submit error", err);
      setJob({ status: "failed", error: "Network error" });
    }
  }

  async function deleteVideo() {
    if (!video || !supabase || !userId) return;
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return;

    await fetch("/api/video-enhance/videos", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.session.access_token}` },
      body: JSON.stringify({ videoId: video.id }),
    });
    setVideo(null);
    setJob({ status: "idle" });
  }

  if (loading) {
    return (
      <div className="enhance-page">
        <div className="enhance-header">
          <button className="button ghost" onClick={onBack}><ArrowLeft size={16} /> Back</button>
        </div>
        <div className="enhance-loading"><Loader2 size={24} className="spin" /> Loading…</div>
      </div>
    );
  }

  return (
    <div className="enhance-page">
      <div className="enhance-header">
        <button className="button ghost" onClick={onBack}><ArrowLeft size={16} /> Back</button>
        <div className="enhance-header-text">
          <span className="enhance-eyebrow">ENHANCE</span>
          <h2 className="enhance-title">{projectTitle}</h2>
        </div>
      </div>

      {picker ?? (!video ? (
        <div
          className="enhance-upload-area"
          onClick={() => fileRef.current?.click()}
        >
          <input
            ref={fileRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm"
            onChange={handleFileSelect}
            hidden
          />
          <div className="enhance-upload-icon">
            <Upload size={28} />
          </div>
          <p className="enhance-upload-title">Upload a video to enhance</p>
          <p className="enhance-upload-hint">MP4, MOV, or WebM up to 500 MB. Choose up to five minutes to enhance.</p>
          {uploadError && (
            <p className="enhance-upload-error">
              <X size={14} /> {uploadError}
            </p>
          )}
        </div>
      ) : (
        <div className="enhance-workspace">
          <div className="enhance-video-card">
            <div className="enhance-video-preview">
              <video
                src={`${video.url}#t=${video.startSeconds},${video.startSeconds + video.duration}`}
                controls
                playsInline
                preload="metadata"
                className="enhance-video-player"
              />
            </div>
            <div className="enhance-video-meta">
              <div className="enhance-meta-row">
                <span className="enhance-meta-label">Source</span>
                <span>{video.name}</span>
              </div>
              <div className="enhance-meta-row">
                <span className="enhance-meta-label">Resolution</span>
                <span>{formatRes(video.width, video.height)}</span>
              </div>
              <div className="enhance-meta-row">
                <span className="enhance-meta-label">Duration</span>
                <span>{formatDuration(video.duration)}</span>
              </div>
            </div>

            <div className="enhance-actions">
              {job.status === "idle" && (
                <>
                  <button className="button primary" onClick={submitEnhance} disabled={uploading}>
                    <Sparkles size={16} /> Enhance Video
                  </button>
                  <button className="button ghost danger" onClick={deleteVideo}>
                    <Trash2 size={16} /> Remove
                  </button>
                </>
              )}
              {job.status !== "idle" && job.status !== "completed" && job.status !== "failed" && (
                <div className="enhance-progress">
                  <Loader2 size={18} className="spin" />
                  <span>{STATUS_LABELS[job.status]}</span>
                </div>
              )}
              {job.status === "failed" && (
                <div className="enhance-error">
                  <X size={16} />
                  <span>{job.error || "Enhancement failed."}</span>
                  <button className="button ghost" onClick={() => setJob({ status: "idle" })}>
                    Try again
                  </button>
                </div>
              )}
              {job.status === "completed" && (
                <div className="enhance-success">
                  <Check size={16} />
                  <span>Enhancement complete!</span>
                </div>
              )}
            </div>
          </div>

          {job.status === "completed" && video.resultStoragePath && (
            <div className="enhance-result-section">
              <h3>Compare</h3>
              <div className="enhance-compare-tabs">
                <button
                  className={`enhance-tab ${compareMode === "original" ? "active" : ""}`}
                  onClick={() => setCompareMode("original")}
                >
                  Original ({formatRes(video.width, video.height)})
                </button>
                <button
                  className={`enhance-tab ${compareMode === "enhanced" ? "active" : ""}`}
                  onClick={() => setCompareMode("enhanced")}
                >
                  Enhanced
                </button>
              </div>
              <div className="enhance-compare-player">
                <video
                  key={compareMode}
                  src={compareMode === "original" ? `${video.url}#t=${video.startSeconds},${video.startSeconds + video.duration}` : (video.resultUrl || undefined)}
                  controls
                  playsInline
                  preload="metadata"
                  className="enhance-video-player"
                />
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// VideoEnhanceUploadForm (modal)
// ═══════════════════════════════════════════════════════════════════

export function VideoEnhanceUploadForm({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (title: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");

  return (
    <Modal
      title="Enhance a video."
      eyebrow="ENHANCE"
      onClose={onClose}
      className="create-project-modal"
    >
      <p className="modal-intro">
        Upload a video and get a sharper, higher-resolution version.
        Up to 5 minutes, $0.25 per enhancement.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) { setError("Give your project a name."); return; }
          onCreate(title.trim());
        }}
      >
        <label className="field">
          Project name
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Name this enhancement"
          />
        </label>
        {error && <p className="field-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary">
            <Sparkles size={16} /> Create Project <ArrowRight size={16} />
          </button>
        </div>
      </form>
    </Modal>
  );
}
