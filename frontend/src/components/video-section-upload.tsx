"use client";

import { INCOMPLETE_UPLOAD, MAX_DESCRIPTION_SECONDS, MAX_ENHANCE_SECONDS } from "@/lib/describe-upload";
import { useEffect, useRef, useState } from "react";
import { Loader2, Film, Scissors, RotateCcw, ArrowRight } from "lucide-react";

export type VideoSource = { file: File; url: string; duration: number; width: number; height: number };
type UploadSection = (source: VideoSource, start: number, end: number) => Promise<void>;

function formatDuration(sec: number) {
  sec = Math.round(sec * 100) / 100;
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(2);
  return `${m}:${s.padStart(5, "0")}`;
}

function uploadSize(bytes: number) {
  if (bytes === 0) return "0 MB";
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${Math.round(bytes / 100_000) / 10} MB`;
}

export function useVideoSectionUpload(kind: "describe" | "video_enhance", uploadSection: UploadSection) {
  const [selection, setSelection] = useState<VideoSource | null>(null);
  const [uploading, setBusy] = useState(false);
  const [transfer, setTransfer] = useState({ loaded: 0, total: 0 });
  const uploadProgress = transfer.total ? Math.min(100, Math.floor(100 * transfer.loaded / transfer.total)) : 0;
  const uploadSizes = transfer.total ? `${uploadSize(transfer.loaded)} / ${uploadSize(transfer.total)}` : "";
  function setUploading(active: boolean) {
    if (active) setTransfer({ loaded: 0, total: selection?.file.size ?? 0 });
    setBusy(active);
  }
  async function uploadFile(uploadUrl: string, file: File) {
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", uploadUrl);
      xhr.setRequestHeader("Content-Type", "video/mp4");
      xhr.upload.onprogress = (e) => {
        setTransfer({ loaded: e.loaded, total: e.lengthComputable && e.total > 0 ? e.total : file.size });
      };
      xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("File upload failed"));
      xhr.onerror = () => reject(new Error("File upload failed"));
      xhr.send(file);
    });
  }
  async function uploadVideo(file: File, token: string, metadata: {
    projectId: string; name: string; duration: number; startSeconds: number;
    width: number; height: number; fps: number; totalFrames: number;
  }) {
    async function register(videoId?: string) {
      const res = await fetch(kind === "describe" ? "/api/describe/videos" : "/api/video-enhance/videos", {
        method: videoId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...metadata, bytes: file.size, videoId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || "Video registration failed. Please try again.");
      return data;
    }
    const { videoId, uploadUrl } = await register();
    if (!videoId || !uploadUrl) throw new Error("Please refresh and upload again.");
    try {
      await uploadFile(uploadUrl, file);
    } catch {
      throw new Error(INCOMPLETE_UPLOAD);
    }
    setTransfer({ loaded: file.size, total: file.size });
    const { video } = await register(videoId);
    return video;
  }
  const [uploadError, setUploadError] = useState("");
  useEffect(() => () => {
    if (selection) URL.revokeObjectURL(selection.url);
  }, [selection]);
  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || uploading) return;
    setUploadError("");
    if (file.size > 500 * 1024 * 1024) { setUploadError("Video must be under 500 MB."); return; }
    setUploading(true);
    const url = URL.createObjectURL(file);
    const probe = document.createElement("video");
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = () => reject(new Error("Cannot read video metadata."));
        const timeout = setTimeout(fail, 15000);
        probe.onloadedmetadata = () => { clearTimeout(timeout); resolve(); };
        probe.onerror = () => { clearTimeout(timeout); fail(); };
        probe.preload = "metadata";
        probe.src = url;
      });
      if (!Number.isFinite(probe.duration) || probe.duration <= 0) throw new Error("Cannot read video duration.");
      const source = { file, url, duration: probe.duration, width: probe.videoWidth, height: probe.videoHeight };
      setSelection(source);
    } catch (error) {
      URL.revokeObjectURL(url);
      setUploadError(error instanceof Error ? error.message : "Cannot read video.");
    } finally {
      setUploading(false);
    }
  }

  const picker = selection && <SectionPicker kind={kind} selection={selection} uploading={uploading} uploadProgress={uploadProgress} uploadSizes={uploadSizes} uploadError={uploadError}
    onCancel={() => { setSelection(null); setUploadError(""); }}
    onConfirm={(start, end) => uploadSection(selection, start, end)} />;
  return { handleFileSelect, picker, uploading, setUploading, uploadVideo, uploadError, setUploadError, setSelection };
}

function SectionPicker({ kind, selection, uploading, uploadProgress, uploadSizes, uploadError, onCancel, onConfirm }: {
  kind: "describe" | "video_enhance"; selection: VideoSource; uploading: boolean; uploadProgress: number; uploadSizes: string; uploadError: string; onCancel: () => void;
  onConfirm: (start: number, end: number) => Promise<void>;
}) {
  const limit = kind === "describe" ? MAX_DESCRIPTION_SECONDS : MAX_ENHANCE_SECONDS;
  const [startSeconds, setStartSeconds] = useState(0);
  const [endSeconds, setEndSeconds] = useState(Math.min(limit, selection.duration));
  const [current, setCurrent] = useState(0);
  const previewRef = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; start: number; end: number; id: number } | null>(null);
  const length = selection.duration;
  const minimum = Math.min(1, length);
  type Part = "start" | "end" | "window";
  function limits(part: Part, start: number, end: number) {
    if (part === "start") return [Math.max(0, end - limit), end - minimum];
    if (part === "end") return [start + minimum, Math.min(length, start + limit)];
    return [0, length - (end - start)];
  }
  function adjust(part: Part, value: number, start: number, end: number) {
    const [min, max] = limits(part, start, end);
    const next = Math.max(min, Math.min(max, value));
    setStartSeconds(part === "end" ? start : next);
    setEndSeconds(part === "window" ? Math.min(length, next + (end - start)) : part === "end" ? next : end);
    if (previewRef.current) {
      previewRef.current.pause();
      previewRef.current.currentTime = next;
    }
  }
  function control(part: Part, label: string) {
    const [min, max] = limits(part, startSeconds, endSeconds);
    const value = part === "end" ? endSeconds : startSeconds;
    return <button type="button" role="slider" aria-label={label} aria-valuemin={min} aria-valuemax={max}
      aria-valuenow={value} aria-valuetext={formatDuration(value)} disabled={uploading}
      className={`section-trim-${part}`}
      onPointerDown={e => {
        if (drag.current || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, start: startSeconds, end: endSeconds, id: e.pointerId };
      }}
      onPointerMove={e => {
        const anchor = drag.current;
        if (!anchor || !track.current || anchor.id !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const delta = Math.round((e.clientX - anchor.x) * length * 100 / track.current.clientWidth) / 100;
        adjust(part, (part === "end" ? anchor.end : anchor.start) + delta, anchor.start, anchor.end);
      }}
      onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) drag.current = null; }}
      onKeyDown={e => {
        const step = e.shiftKey ? 10 : 1;
        const targets: Record<string, number> = { ArrowLeft: value - step, ArrowRight: value + step, Home: min, End: max };
        if (Object.hasOwn(targets, e.key)) { e.preventDefault(); adjust(part, targets[e.key], startSeconds, endSeconds); }
      }}
    />;
  }
  return (
    <section className="describe-video-card section-picker" aria-label={kind === "describe" ? "Video to prompt" : "Video enhancement"}>
      <header><Scissors size={20} aria-hidden="true" /><div>
        <h3>Choose a section</h3>
        <p>{selection.file.name}</p>
      </div></header>
      <video ref={previewRef} src={selection.url} controls playsInline preload="auto" className="describe-video-player"
        onTimeUpdate={e => {
          setCurrent(e.currentTarget.currentTime);
          if (!e.currentTarget.paused && e.currentTarget.currentTime >= endSeconds) e.currentTarget.pause();
        }}
        onPlay={e => {
          const player = e.currentTarget;
          if (player.currentTime < startSeconds || player.currentTime >= endSeconds) player.currentTime = startSeconds;
        }} />
      <div className="section-trim">
        <div className="section-trim-heading">
          <strong>{formatDuration(endSeconds - startSeconds)} selected</strong>
          <button type="button" disabled={uploading} onClick={() => adjust("window", 0, 0, Math.min(length, limit))}>
            <RotateCcw size={14} /> Reset
          </button>
        </div>
        <div className="video-edit-timeline section-timeline" role="group" aria-label="Original video timeline">
          <div ref={track} className="section-trim-track">
            <div className="video-timeline-ruler" aria-hidden="true">{Array.from({ length: 5 }, (_, i) =>
              <span key={i} style={{ left: `${i * 25}%` }}>{formatDuration(length * i / 4)}</span>)}</div>
            <input type="range" aria-label="Seek original video" min={0} max={length} step={0.01}
              value={current} disabled={uploading} onChange={e => {
                if (previewRef.current) previewRef.current.currentTime = Number(e.target.value);
              }} />
            <div className="video-timeline-track" aria-hidden="true" />
            <div className="section-trim-selection" style={{ left: `${100 * startSeconds / length}%`, right: `${100 * (length - endSeconds) / length}%` }}>
              <span className="section-track-label" aria-hidden="true"><Film size={15} /> Original video</span>
              {control("window", "Move selected section")}
              {control("start", "Section start")}
              {control("end", "Section end")}
            </div>
            <span className="video-edit-playhead" style={{ left: `${100 * current / length}%` }} />
          </div>
        </div>
        <div className="section-trim-scale"><span>Start <b>{formatDuration(startSeconds)}</b></span><span>End <b>{formatDuration(endSeconds)}</b></span></div>
        <p>Drag the green section to move it or either edge to trim. Choose up to {limit / 60} minutes.</p>
      </div>
      {uploadError && <p role="alert">{uploadError}</p>}
      <div className="section-picker-actions">
        <button className="button ghost" disabled={uploading} onClick={onCancel}>Cancel</button>
        <button className="button primary section-upload-button" disabled={uploading} aria-live="polite"
          onClick={() => onConfirm(startSeconds, endSeconds)}>
          {uploading ? <>
            <Loader2 size={16} className="spin" aria-hidden="true" />
            <span className="section-upload-details">
              {uploadProgress === 100 ? "Verifying upload…" : `Uploading… ${uploadProgress}%`}
              <small>{uploadSizes}</small>
            </span>
            <span aria-hidden="true" className={`render-progress-bar${uploadProgress ? "" : " indeterminate"}`}>
              <span style={uploadProgress ? { width: `${uploadProgress}%` } : undefined} />
            </span>
          </> : <>Use this section <ArrowRight size={16} /></>}
        </button>
      </div>
    </section>
  );
}
