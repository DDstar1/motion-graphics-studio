"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  Check,
  ClipboardCopy,
  Download,
  FileText,
  Loader2,
  Play,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { STAGE_LABELS } from "@/lib/render-progress";
import { INCOMPLETE_UPLOAD, MAX_DESCRIPTION_SECONDS, MAX_ENHANCE_SECONDS } from "@/lib/describe-upload";
import { useVideoSectionUpload, type VideoSource } from "./video-section-upload";
import { Modal } from "./ui";
import { supabase } from "@/lib/supabase";
import { publicVideoForClient } from "@/lib/video-links.ts";

type ToolKind = "describe" | "video_enhance";

type ToolVideo = {
  id: string;
  projectId: string;
  name: string;
  storagePath: string;
  startSeconds: number;
  duration: number;
  width: number;
  height: number;
  toolJobId: string | null;
  createdAt: string;
  transcript?: string | null;
  description?: string | null;
  resultStoragePath?: string | null;
  resultWidth?: number | null;
  resultHeight?: number | null;
  latestJob?: { status: string; error_message: string | null };
};

/**
 * Thumbnail frame time in seconds. Many videos fade in from black, so the
 * very first frame is often blank; use 10% of the duration, kept between 1 s
 * and just before the end.
 */
function thumbnailTime(duration: number): string {
  if (!Number.isFinite(duration) || duration <= 0) return "1";
  const t = Math.min(Math.max(duration * 0.1, 1), Math.max(duration - 0.5, 0.1));
  return t.toFixed(1);
}

type JobStatus =
  | "idle"
  | "submitting"
  | "queued"
  | "downloading"
  | "processing"
  | "uploading"
  | "completed"
  | "failed";

type JobProgress = {
  progress: number | null;
  stage: string | null;
  /** Worker startup detail, as in the video render loader. */
  model_index?: number;
  model_total?: number;
  image_layer?: string;
  runtime_phase?: string;
};

function stripHtml(s: string) {
  return s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

const STATUS_LABELS: Record<ToolKind, Record<JobStatus, string>> = {
  describe: {
    idle: "", submitting: "Submitting…", queued: "Looking for a GPU",
    downloading: "Downloading video…", processing: "Analysing video…",
    uploading: "Finishing up…", completed: "Done!", failed: "Failed",
  },
  video_enhance: {
    idle: "", submitting: "Submitting…", queued: "Looking for a GPU",
    downloading: "Downloading video…", processing: "Enhancing video…",
    uploading: "Uploading enhanced video…", completed: "Done!", failed: "Failed",
  },
};

const TOOL_STAGE_LABELS: Record<string, string> = {
  queued: "Looking for a GPU",
  searching: "Looking for a GPU",
  image: STAGE_LABELS.image,
  runtime: STAGE_LABELS.runtime,
  downloading: STAGE_LABELS.downloading,
  booting: STAGE_LABELS.booting,
  handoff: "Connecting to GPU",
  downloading_model: STAGE_LABELS.downloading,
  downloading_video: "Downloading video",
  processing: "Processing",
  analysing: "Analysing video",
  enhancing: "Enhancing video",
  upscaling: "Upscaling video",
  encoding: "Encoding output",
  uploading: "Uploading result",
};

function toolProgressLabel(kind: ToolKind, status: JobStatus, prog: JobProgress): string {
  if (prog.stage && TOOL_STAGE_LABELS[prog.stage]) {
    const label = TOOL_STAGE_LABELS[prog.stage];
    if (["image", "runtime", "downloading", "downloading_model", "booting"].includes(prog.stage)) return label;
    const percent = prog.progress != null && prog.progress > 0 && prog.progress < 100
      ? ` · ${Math.round(prog.progress)}%` : "";
    return `${label}${percent}`;
  }
  return STATUS_LABELS[kind][status];
}

function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function VideoCard({
  video,
  kind,
  onDelete,
  onReupload,
}: {
  onReupload: () => void;
  video: ToolVideo;
  kind: ToolKind;
  onDelete: (id: string) => void;
}) {
  // The enhance result path is written when the job is submitted, so only
  // the job's own status says whether it finished.
  const [jobStatus, setJobStatus] = useState<JobStatus>(() => {
    if (!video.toolJobId) return "idle";
    const known = video.latestJob?.status;
    if (known === "completed" || known === "failed") return known;
    if (known === "cancelled") return "failed";
    if (known) return "queued";
    return (video.description || video.transcript) ? "completed" : "queued";
  });
  const [jobProgress, setJobProgress] = useState<JobProgress>({ progress: null, stage: null });
  // Elapsed counts from the job's start (not the upload); set from the job.
  const submittedAtRef = useRef<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState(() => jobStatus === "failed" ? stripHtml(video.latestJob?.error_message ?? "") : "");
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [showPlayer, setShowPlayer] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!video.toolJobId || jobStatus === "completed" || jobStatus === "failed" || jobStatus === "idle") return;
    startPolling(video.toolJobId);
    startTimer();
    return () => { stopPolling(); stopTimer(); };
  }, []);

  // Older uploads were registered before the file arrived. Verify those
  // sources before offering a retry, without hiding completed prompts.
  useEffect(() => {
    if (!supabase || (jobStatus !== "failed" && jobStatus !== "idle")) return;
    const controller = new AbortController();
    const signal = controller.signal;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session || signal.aborted) return;
      const res = await fetch(`/api/${kind === "describe" ? "describe" : "video-enhance"}/videos?videoId=${video.id}`, {
        headers: { Authorization: `Bearer ${data.session.access_token}` }, signal, cache: "no-store",
      });
      if (res.status === 409 && !signal.aborted) {
        setError(INCOMPLETE_UPLOAD);
        setJobStatus("failed");
      }
    }).catch(() => { /* Submission checks storage again. */ });
    return () => controller.abort();
  }, [video.id, kind, jobStatus]);

  function startTimer() {
    stopTimer();
    timerRef.current = setInterval(() => {
      if (submittedAtRef.current) setElapsed(Math.max(0, Math.floor((Date.now() - Date.parse(submittedAtRef.current)) / 1000)));
    }, 1000);
  }
  function stopTimer() {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }

  function startPolling(jobId: string) {
    stopPolling();
    pollRef.current = setInterval(async () => {
      if (!supabase) return;
      try {
        const { data: session } = await supabase.auth.getSession();
        if (!session.session) return;
        const endpoint = kind === "describe"
          ? `/api/describe/jobs/${jobId}`
          : `/api/video-enhance/jobs/${jobId}`;
        const res = await fetch(endpoint, {
          headers: { Authorization: `Bearer ${session.session.access_token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        const status = data.job?.status as JobStatus;
        if (data.job?.created_at) submittedAtRef.current = data.job.created_at;
        if (status) setJobStatus(status);
        setJobProgress({
          progress: data.job?.progress ?? null,
          stage: data.job?.stage ?? null,
          model_index: data.job?.boot?.model_index,
          model_total: data.job?.boot?.model_total,
          image_layer: data.job?.boot?.image_layer,
          runtime_phase: data.job?.boot?.runtime_phase,
        });
        if (data.job?.error_message) setError(stripHtml(data.job.error_message));
        if (kind === "describe" && (data.transcript || data.description)) {
          video.transcript = data.transcript;
          video.description = data.description;
        }
        if (kind === "video_enhance" && status === "completed" && !video.resultStoragePath) {
          const { data: row } = await supabase
            .from("comfyTR_video_enhance_videos")
            .select("result_storage_path,result_width,result_height")
            .eq("id", video.id)
            .single();
          if (row) {
            video.resultStoragePath = row.result_storage_path;
            video.resultWidth = row.result_width;
            video.resultHeight = row.result_height;
          }
        }
        if (status === "submitting" && data.job?.created_at) {
          const age = (Date.now() - Date.parse(data.job.created_at)) / 1000;
          if (age > 60) {
            setJobStatus("failed");
            if (!error) setError("Job dispatch timed out. Please retry.");
            stopPolling(); stopTimer();
            return;
          }
        }
        if (["completed", "failed", "cancelled"].includes(status)) { stopPolling(); stopTimer(); }
      } catch {}
    }, 3000);
  }

  function stopPolling() {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
  }

  async function submitJob() {
    if (!supabase) return;
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return;
    const token = session.session.access_token;

    setJobStatus("submitting");
    setError("");
    try {
      const endpoint = kind === "describe" ? "/api/describe/jobs" : "/api/video-enhance/jobs";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ videoId: video.id, projectId: video.projectId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setJobStatus("failed");
        setError(stripHtml(data.error || "Submission failed."));
        return;
      }
      video.toolJobId = data.jobId;
      submittedAtRef.current = new Date().toISOString();
      setElapsed(0);
      setJobStatus("queued");
      setJobProgress({ progress: null, stage: null });
      startPolling(data.jobId);
      startTimer();
    } catch {
      setJobStatus("failed");
      setError("Network error");
    }
  }

  function copyText(text: string, field: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    });
  }

  async function handleDelete() {
    if (!supabase) return;
    setDeleting(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in to delete.");
      const endpoint = kind === "describe" ? "/api/describe/videos" : "/api/video-enhance/videos";
      const res = await fetch(endpoint, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ videoId: video.id }),
      });
      if (!res.ok) { const body = await res.json().catch(() => ({})); throw new Error(body.error ?? "Delete failed"); }
      onDelete(video.id);
    } catch (err) {
      console.error("Delete failed", err);
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  function getEnhancedVideoUrl(): string | null {
    if (!video.resultStoragePath || !supabase) return null;
    return publicVideoForClient(supabase, video.resultStoragePath);
  }

  const isProcessing = !["idle", "completed", "failed"].includes(jobStatus);
  const Icon = kind === "describe" ? FileText : Sparkles;

  function getVideoPreviewUrl(): string | null {
    if (!video.storagePath || !supabase) return null;
    return publicVideoForClient(supabase, video.storagePath);
  }

  const previewUrl = getVideoPreviewUrl();

  return (
    <>
      <div className={`tool-video-card${isProcessing ? " tool-video-card-processing" : ""}`}>
        <div
          className="tool-video-card-preview"
          onClick={!isProcessing && previewUrl ? () => setShowPlayer(true) : undefined}
          style={!isProcessing && previewUrl ? { cursor: "pointer" } : undefined}
        >
          {previewUrl && <video src={`${previewUrl}#t=${video.startSeconds + Number(thumbnailTime(video.duration))}`} muted playsInline preload="metadata" />}
          {isProcessing ? (
            <div className="tool-video-card-overlay">
              <Loader2 size={24} className="spin" />
              <span>{toolProgressLabel(kind, jobStatus, jobProgress)}</span>
            </div>
          ) : previewUrl ? (
            <div className="tool-video-card-play-btn">
              <Play size={18} fill="currentColor" />
            </div>
          ) : null}
        </div>
        <div className="tool-video-card-body">
        <div className="tool-video-card-top">
          <div className="tool-video-card-icon">
            <Icon size={24} />
          </div>
          <div className="tool-video-card-info">
            <h3 className="tool-video-card-name">{video.name}</h3>
            <span className="tool-video-card-meta">
              {formatDuration(video.startSeconds)} – {formatDuration(video.startSeconds + video.duration)} · {video.width}×{video.height} · {new Date(video.createdAt).toLocaleDateString()}
            </span>
          </div>
          {!isProcessing && (
            confirmDelete ? (
              <div className="tool-video-card-delete-confirm">
                <span>Delete?</span>
                <button className="button ghost small danger" onClick={handleDelete} disabled={deleting}>
                  {deleting ? <Loader2 size={12} className="spin" /> : "Yes"}
                </button>
                <button className="button ghost small" onClick={() => setConfirmDelete(false)} disabled={deleting}>
                  No
                </button>
              </div>
            ) : (
              <button
                className="tool-video-card-delete-btn"
                onClick={() => setConfirmDelete(true)}
                title="Delete"
              >
                <Trash2 size={16} />
              </button>
            )
          )}
        </div>

        <div className="tool-video-card-actions">
          {jobStatus === "idle" && (
            <button className="button primary small" onClick={submitJob}>
              <Icon size={14} />
              {kind === "describe" ? "Get Video Prompt" : "Enhance Video"}
            </button>
          )}
          {isProcessing && (
            <div className="tool-video-card-progress">
              <div className="tool-video-card-progress-bar">
                <div
                  className={`tool-video-card-progress-fill${jobProgress.progress != null && jobProgress.progress > 0 ? " determinate" : ""}`}
                  style={jobProgress.progress != null && jobProgress.progress > 0 ? { width: `${Math.min(100, jobProgress.progress)}%` } : undefined}
                />
              </div>
              <span className="tool-video-card-progress-label">
                {toolProgressLabel(kind, jobStatus, jobProgress)}
              </span>
              <dl className="tool-video-card-stats">
                <div>
                  <dt>Elapsed</dt>
                  <dd>{elapsed > 0 ? formatDuration(elapsed) : "—"}</dd>
                </div>
                <div>
                  <dt>Time left</dt>
                  <dd>—</dd>
                </div>
                <div>
                  <dt>Progress</dt>
                  <dd>{jobProgress.progress != null && jobProgress.progress > 0 ? `${Math.round(jobProgress.progress)}%` : "—"}</dd>
                </div>
              </dl>
            </div>
          )}
          {jobStatus === "failed" && (
            <div className="tool-video-card-error">
              <X size={14} />
              <span>{error || "Failed."}</span>
              {error === INCOMPLETE_UPLOAD ? (
                <button className="button ghost small" onClick={onReupload}>Re-upload video</button>
              ) : (
                <button className="button ghost small" onClick={() => setJobStatus("idle")}>Retry</button>
              )}
            </div>
          )}
          {jobStatus === "completed" && kind === "describe" && (
            <div className="tool-video-card-result">
              <div className="tool-video-card-done">
                <Check size={14} />
                <span>Description ready</span>
              </div>
              <button
                className="button ghost small"
                onClick={() => setShowModal(true)}
              >
                View Prompt
              </button>
            </div>
          )}
          {jobStatus === "completed" && kind === "video_enhance" && (
            <div className="tool-video-card-result">
              <div className="tool-video-card-done">
                <Check size={14} />
                <span>
                  Enhanced{video.resultWidth && video.resultHeight ? ` to ${video.resultWidth}×${video.resultHeight}` : ""}
                </span>
              </div>
              {(() => {
                const url = getEnhancedVideoUrl();
                return url ? (
                  <a
                    className="button primary small"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Download size={14} /> Download Enhanced Video
                  </a>
                ) : null;
              })()}
            </div>
          )}
        </div>
        </div>
      </div>

      {showPlayer && previewUrl && (
        <Modal
          title={video.name}
          eyebrow="VIDEO PREVIEW"
          onClose={() => setShowPlayer(false)}
          className="tool-video-player-modal"
        >
          <video
            src={`${previewUrl}#t=${video.startSeconds},${video.startSeconds + video.duration}`}
            controls
            autoPlay
            playsInline
            className="tool-video-player-full"
          />
        </Modal>
      )}

      {showModal && kind === "describe" && (
        <Modal
          title="Video Prompt"
          eyebrow="DESCRIBE"
          onClose={() => setShowModal(false)}
          className="describe-result-modal"
        >
          <div className="describe-modal-content">
            {video.description && (
              <div className="describe-modal-block">
                <div className="describe-modal-block-header">
                  <h3>Description</h3>
                  <button
                    className="button ghost small"
                    onClick={() => copyText(video.description!, "desc")}
                  >
                    {copiedField === "desc" ? <><Check size={12} /> Copied</> : <><ClipboardCopy size={12} /> Copy</>}
                  </button>
                </div>
                <p className="describe-modal-text">{video.description}</p>
              </div>
            )}
            {video.transcript && (
              <div className="describe-modal-block">
                <div className="describe-modal-block-header">
                  <h3>Transcript</h3>
                  <button
                    className="button ghost small"
                    onClick={() => copyText(video.transcript!, "transcript")}
                  >
                    {copiedField === "transcript" ? <><Check size={12} /> Copied</> : <><ClipboardCopy size={12} /> Copy</>}
                  </button>
                </div>
                <p className="describe-modal-text describe-transcript">{video.transcript}</p>
              </div>
            )}
            {!video.description && !video.transcript && (
              <p className="describe-modal-empty">No results available yet.</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

export type ToolVideoListHandle = { triggerUpload: () => void };

export const ToolVideoList = forwardRef<ToolVideoListHandle, {
  kind: ToolKind;
  userId?: string | null;
  ready: boolean;
}>(function ToolVideoList({ kind, userId, ready: parentReady }, ref) {
  const [videos, setVideos] = useState<ToolVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const { picker, handleFileSelect, uploading, setUploading, uploadVideo, uploadError, setUploadError, setSelection } = useVideoSectionUpload(kind, uploadSection);
  const fileRef = useRef<HTMLInputElement>(null);

  useImperativeHandle(ref, () => ({ triggerUpload: () => fileRef.current?.click() }), []);

  useEffect(() => {
    if (!supabase || !userId || !parentReady) { setLoading(false); return; }
    let cancelled = false;
    (async () => {
      const table = kind === "describe" ? "comfyTR_describe_videos" : "comfyTR_video_enhance_videos";
      const { data, error } = await supabase
        .from(table)
        .select("*")
        .eq("owner_id", userId)
        .order("created_at", { ascending: false });

      if (cancelled || error || !data) { setLoading(false); return; }

      const jobIds = data.map((row: Record<string, unknown>) => row.tool_job_id).filter(Boolean) as string[];
      const latestJobs = new Map<string, ToolVideo["latestJob"]>();
      if (jobIds.length) {
        const { data: jobs } = await supabase.from("comfyTR_tool_jobs").select("id,status,error_message").in("id", jobIds);
        for (const job of jobs ?? []) latestJobs.set(String(job.id), job);
      }
      if (cancelled) return;

      setVideos(data.map((row: Record<string, unknown>) => ({
        id: String(row.id),
        projectId: String(row.project_id),
        name: String(row.name ?? "Untitled"),
        storagePath: String(row.storage_path ?? ""),
        duration: Number(row.duration ?? 0),
        startSeconds: Number(row.start_seconds ?? 0),
        width: Number(row.width ?? 0),
        height: Number(row.height ?? 0),
        toolJobId: row.tool_job_id ? String(row.tool_job_id) : null,
        createdAt: String(row.created_at ?? ""),
        transcript: row.transcript != null ? String(row.transcript) : null,
        description: row.description != null ? String(row.description) : null,
        resultStoragePath: row.result_storage_path != null ? String(row.result_storage_path) : null,
        resultWidth: row.result_width != null ? Number(row.result_width) : null,
        resultHeight: row.result_height != null ? Number(row.result_height) : null,
        latestJob: row.tool_job_id ? latestJobs.get(String(row.tool_job_id)) : undefined,
      })));
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [userId, parentReady, kind]);

  async function uploadSection(source: VideoSource, start: number, end: number) {
    if (!supabase || !userId) return;
    const { file, width, height } = source;
    const duration = Math.min(kind === "describe" ? MAX_DESCRIPTION_SECONDS : MAX_ENHANCE_SECONDS, end - start);
    const fps = 30;
    const totalFrames = Math.max(1, Math.round(duration * fps));
    setUploading(true);
    setUploadError("");
    try {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Not signed in");
      const token = session.session.access_token;

      const projectId = crypto.randomUUID();
      const title = file.name.replace(/\.[^.]+$/, "") || "Untitled";
      const projectKind = kind === "describe" ? "describe" : "video_enhance";
      const { error: insertError } = await supabase.from("comfyTR_projects").insert({
        id: projectId,
        owner_id: userId,
        title,
        story: "",
        ratio: "16:9",
        quality: "standard",
        style: "match-references",
        image_url: "",
        project_kind: projectKind,
        updated_at: new Date().toISOString(),
      });
      if (insertError) throw insertError;

      const metadata = { projectId, name: file.name, duration, width, height, fps, totalFrames };
      const v = await uploadVideo(file, token, { ...metadata, startSeconds: start });

      setVideos((prev) => [{
        id: v.id,
        projectId,
        name: file.name,
        storagePath: v.storagePath,
        duration, startSeconds: start, width, height,
        toolJobId: null,
        createdAt: new Date().toISOString(),
        transcript: null,
        description: null,
        resultStoragePath: null,
        resultWidth: null,
        resultHeight: null,
      }, ...prev]);
      setSelection(null);
    } catch (err) {
      console.error("Upload failed", err);
      setUploadError(err instanceof Error ? err.message : "Upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm"
        disabled={uploading || !!picker}
        onChange={handleFileSelect}
        hidden
      />
      {!picker && !uploading && uploadError && (
        <div className="tool-video-upload-error">
          <X size={14} />
          <span>{uploadError}</span>
          <button className="button ghost small" onClick={() => setUploadError("")}>Dismiss</button>
        </div>
      )}
      {picker ?? (loading ? (
        <div className="tool-video-list-loading">
          <Loader2 size={20} className="spin" /> Loading…
        </div>
      ) : !videos.length && !uploading ? (
        <div
          className="tool-video-upload-area"
          onClick={() => fileRef.current?.click()}
        >
          <div className="tool-video-upload-icon">
            <Upload size={28} />
          </div>
          <p className="tool-video-upload-title">
            {kind === "describe" ? "Upload a video to describe" : "Upload a video to enhance"}
          </p>
          <p className="tool-video-upload-hint">{kind === "describe" ? "MP4, MOV, or WebM up to 500 MB. Choose up to ten minutes to describe." : "MP4, MOV, or WebM up to 500 MB. Choose up to five minutes to enhance."}</p>
        </div>
      ) : (
        <div className="tool-video-list">
          {videos.map((video) => (
            <VideoCard
              key={video.id}
              video={video}
              kind={kind}
              onReupload={() => fileRef.current?.click()}
              onDelete={(id) => setVideos((prev) => prev.filter((v) => v.id !== id))}
            />
          ))}
        </div>
      ))}
    </>
  );
});
