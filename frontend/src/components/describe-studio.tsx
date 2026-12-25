"use client";

import { MAX_DESCRIPTION_SECONDS } from "@/lib/describe-upload";
import { toolDebug } from "@/lib/debug-log";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardCopy,
  FileText,
  Loader2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useVideoSectionUpload, type VideoSource } from "./video-section-upload";
import { Modal } from "./ui";
import { publicVideoForClient } from "@/lib/video-links";
import { supabase } from "@/lib/supabase";

// ── Types ──────────────────────────────────────────────────────────

type DescribeVideo = {
  id: string;
  name: string;
  url: string;
  startSeconds: number;
  storagePath?: string;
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
  transcript?: string;
  description?: string;
};

const STATUS_LABELS: Record<JobStatus, string> = {
  idle: "",
  submitting: "Submitting…",
  queued: "Waiting for GPU…",
  downloading: "Downloading video…",
  processing: "Analysing video…",
  uploading: "Finishing up…",
  completed: "Done!",
  failed: "Failed",
};

function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ═══════════════════════════════════════════════════════════════════
// DescribeStudio
// ═══════════════════════════════════════════════════════════════════

export function DescribeStudio({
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
  const [video, setVideo] = useState<DescribeVideo | null>(null);
  const [job, setJob] = useState<JobState>({ status: "idle" });
  const [loading, setLoading] = useState(true);
  const { picker, handleFileSelect, uploading, setUploading, uploadVideo, uploadError, setUploadError, setSelection } = useVideoSectionUpload("describe", uploadSection);
  const [copiedField, setCopiedField] = useState<"transcript" | "description" | null>(null);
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
        .from("comfyTR_describe_videos")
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
          storagePath: v.storage_path,
          duration: v.duration,
          width: v.width,
          height: v.height,
          fps: v.fps,
          totalFrames: v.total_frames,
        });

        if (v.tool_job_id) {
          const res = await fetch(`/api/describe/jobs/${v.tool_job_id}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            const data = await res.json();
            setJob({
              id: data.job.id,
              status: data.job.status,
              error: data.job.error_message,
              transcript: data.transcript ?? undefined,
              description: data.description ?? undefined,
            });
            if (!["completed", "failed", "cancelled"].includes(data.job.status)) {
              startPolling(data.job.id, token);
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
    toolDebug("describe", "info", "polling started", jobId);
    let lastKey = "";
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/describe/jobs/${jobId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          toolDebug("describe", "warn", "poll failed", jobId, res.status, await res.text().catch(() => ""));
          return;
        }
        const data = await res.json();
        const key = `${data.job.status}|${data.job.stage}|${data.job.progress}|${data.job.error_message}`;
        if (key !== lastKey) { lastKey = key; toolDebug("describe", "info", "job", jobId, data.job); }
        setJob({
          id: data.job.id,
          status: data.job.status,
          error: data.job.error_message,
          transcript: data.transcript ?? undefined,
          description: data.description ?? undefined,
        });
        if (["completed", "failed", "cancelled"].includes(data.job.status)) {
          stopPolling();
        }
      } catch (err) {
        toolDebug("describe", "warn", "poll error", jobId, err);
      }
    }, 3000);
  }

  function stopPolling() {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
  }

  async function uploadSection(source: VideoSource, start: number, end: number) {
    if (!supabase || !userId) return;
    const { file, width, height } = source;
    const duration = Math.min(MAX_DESCRIPTION_SECONDS, end - start);
    const fps = 30;
    const totalFrames = Math.max(1, Math.round(duration * fps));
    setUploading(true);
    setUploadError("");
    try {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Not signed in");
      const v = await uploadVideo(file, session.session.access_token, {
        projectId, name: file.name, duration, startSeconds: start, width, height, fps, totalFrames,
      });
      setVideo({ id: v.id, storagePath: v.storagePath, url: v.playbackUrl, name: file.name,
        width, height, duration, startSeconds: start, fps, totalFrames });
      setSelection(null);
    } catch (err) {
      toolDebug("describe", "error", "upload failed", err);
      setUploadError(err instanceof Error ? err.message : "Upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  async function submitDescribe() {
    if (!video || !supabase || !userId) return;
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return;
    const token = session.session.access_token;

    setJob({ status: "submitting" });
    try {
      toolDebug("describe", "info", "submitting job", { videoId: video.id, projectId });
      const res = await fetch("/api/describe/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ videoId: video.id, projectId }),
      });
      const data = await res.json();
      toolDebug("describe", "info", "submit response", res.status, data);
      if (!res.ok) {
        setJob({ status: "failed", error: data.error });
        return;
      }
      setJob({ id: data.jobId, status: "queued" });
      startPolling(data.jobId, token);
    } catch (err) {
      toolDebug("describe", "error", "submit error", err);
      setJob({ status: "failed", error: "Network error" });
    }
  }

  async function deleteVideo() {
    if (!video || !supabase || !userId) return;
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return;

    await fetch("/api/describe/videos", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.session.access_token}` },
      body: JSON.stringify({ videoId: video.id }),
    });
    setVideo(null);
    setJob({ status: "idle" });
  }

  function copyText(text: string, field: "transcript" | "description") {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    });
  }

  if (loading) {
    return (
      <div className="describe-page">
        <div className="describe-header">
          <button className="button ghost" onClick={onBack}><ArrowLeft size={16} /> Back</button>
        </div>
        <div className="describe-loading"><Loader2 size={24} className="spin" /> Loading…</div>
      </div>
    );
  }

  return (
    <div className="describe-page">
      <div className="describe-header">
        <button className="button ghost" onClick={onBack}><ArrowLeft size={16} /> Back</button>
        <div className="describe-header-text">
          <span className="describe-eyebrow">DESCRIBE</span>
          <h2 className="describe-title">{projectTitle}</h2>
        </div>
      </div>

      {picker ?? (!video ? (
        <div
          className="describe-upload-area"
          onClick={() => fileRef.current?.click()}
        >
          <input
            ref={fileRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm"
            onChange={handleFileSelect}
            disabled={uploading}
            hidden
          />
          <div className="describe-upload-icon">
            <Upload size={28} />
          </div>
          <p className="describe-upload-title">{uploading ? "Preparing video…" : "Upload a video to describe"}</p>
          <p className="describe-upload-hint">MP4, MOV, or WebM up to 500 MB. For longer videos, choose up to ten minutes to describe.</p>
          {uploadError && (
            <p className="enhance-upload-error">
              <X size={14} /> {uploadError}
            </p>
          )}
        </div>
      ) : (
        <div className="describe-workspace">
          <div className="describe-video-card">
            <div className="describe-video-preview">
              <video
                src={`${video.url}#t=${video.startSeconds},${video.startSeconds + video.duration}`}
                controls
                playsInline
                preload="metadata"
                className="describe-video-player"
              />
            </div>
            <div className="describe-video-meta">
              <div className="describe-meta-row">
                <span className="describe-meta-label">Video</span>
                <span>{video.name}</span>
              </div>
              <div className="describe-meta-row">
                <span className="describe-meta-label">Analysis section</span>
                <span>{formatDuration(video.startSeconds)} – {formatDuration(video.startSeconds + video.duration)}</span>
              </div>
              <div className="describe-meta-row">
                <span className="describe-meta-label">Resolution</span>
                <span>{video.width}×{video.height}</span>
              </div>
            </div>

            <div className="describe-actions">
              {job.status === "idle" && (
                <>
                  <button className="button primary" onClick={submitDescribe} disabled={uploading}>
                    <FileText size={16} /> Describe Video
                  </button>
                  <button className="button ghost danger" onClick={deleteVideo}>
                    <Trash2 size={16} /> Remove
                  </button>
                </>
              )}
              {job.status !== "idle" && job.status !== "completed" && job.status !== "failed" && (
                <div className="describe-progress">
                  <Loader2 size={18} className="spin" />
                  <span>{STATUS_LABELS[job.status]}</span>
                </div>
              )}
              {job.status === "failed" && (
                <div className="describe-error">
                  <X size={16} />
                  <span>{job.error || "Description failed."}</span>
                  <button className="button ghost" onClick={() => setJob({ status: "idle" })}>
                    Try again
                  </button>
                </div>
              )}
              {job.status === "completed" && (
                <div className="describe-success">
                  <Check size={16} />
                  <span>Analysis complete!</span>
                </div>
              )}
            </div>
          </div>

          {job.status === "completed" && (job.transcript || job.description) && (
            <div className="describe-results">
              {job.description && (
                <div className="describe-result-block">
                  <div className="describe-result-header">
                    <h3>Description</h3>
                    <button
                      className="button ghost small"
                      onClick={() => copyText(job.description!, "description")}
                    >
                      {copiedField === "description" ? <><Check size={14} /> Copied</> : <><ClipboardCopy size={14} /> Copy</>}
                    </button>
                  </div>
                  <div className="describe-result-text">{job.description}</div>
                </div>
              )}
              {job.transcript && (
                <div className="describe-result-block">
                  <div className="describe-result-header">
                    <h3>Transcript</h3>
                    <button
                      className="button ghost small"
                      onClick={() => copyText(job.transcript!, "transcript")}
                    >
                      {copiedField === "transcript" ? <><Check size={14} /> Copied</> : <><ClipboardCopy size={14} /> Copy</>}
                    </button>
                  </div>
                  <div className="describe-result-text describe-transcript">{job.transcript}</div>
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// DescribeUploadForm (modal)
// ═══════════════════════════════════════════════════════════════════

export function DescribeUploadForm({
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
      title="Describe a video."
      eyebrow="DESCRIBE"
      onClose={onClose}
      className="create-project-modal"
    >
      <p className="modal-intro">
        Upload a clip and get a detailed visual description plus a full
        transcript of everything spoken. $0.25 per analysis.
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
            placeholder="Name this description"
          />
        </label>
        {error && <p className="field-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary">
            <FileText size={16} /> Create Project <ArrowRight size={16} />
          </button>
        </div>
      </form>
    </Modal>
  );
}
