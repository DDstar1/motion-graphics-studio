"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Expand, Maximize, Minimize, X } from "lucide-react";

type Playback = { time: number; playing: boolean };

export default function MotionVersionPlayer({
  src,
  revision,
  children,
  renderEditor,
}: {
  src: string;
  revision: number;
  children?: ReactNode;
  renderEditor: (expanded: boolean) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const inlineVideo = useRef<HTMLVideoElement>(null);
  const expandedVideo = useRef<HTMLVideoElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pendingPlayback = useRef<Playback | null>(null);
  const restoreFrame = useRef<number | null>(null);
  const titleId = useId();

  function capture(video: HTMLVideoElement | null): Playback {
    return {
      time: video && Number.isFinite(video.currentTime) ? video.currentTime : 0,
      playing: Boolean(video && !video.paused && !video.ended),
    };
  }

  function restore(video: HTMLVideoElement | null) {
    const playback = pendingPlayback.current;
    if (!video || !playback || video.readyState < 1) return;
    try {
      video.currentTime = playback.time;
    } catch {
      /* Some streaming media cannot seek. */
    }
    pendingPlayback.current = null;
    if (playback.playing)
      void video.play().catch(() => {
        /* Keep controls available if autoplay is blocked. */
      });
  }

  function open() {
    if (restoreFrame.current !== null)
      cancelAnimationFrame(restoreFrame.current);
    pendingPlayback.current = capture(inlineVideo.current);
    inlineVideo.current?.pause();
    setFullscreenError("");
    setFullscreen(false);
    setExpanded(true);
  }

  function close() {
    pendingPlayback.current =
      pendingPlayback.current ?? capture(expandedVideo.current);
    expandedVideo.current?.pause();
    if (document.fullscreenElement === surface.current)
      void document.exitFullscreen().catch(() => {});
    setExpanded(false);
    restoreFrame.current = requestAnimationFrame(() => {
      restoreFrame.current = null;
      restore(inlineVideo.current);
      trigger.current?.focus();
    });
  }

  useEffect(() => {
    if (!expanded) return;
    const modal = dialog.current;
    const video = expandedVideo.current;
    modal?.showModal();
    restore(video);
    const syncFullscreen = () =>
      setFullscreen(document.fullscreenElement === surface.current);
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen);
      video?.pause();
      modal?.close();
    };
  }, [expanded]);

  useEffect(() => {
    const video = inlineVideo.current;
    return () => {
      video?.pause();
      if (restoreFrame.current !== null)
        cancelAnimationFrame(restoreFrame.current);
    };
  }, []);

  async function toggleFullscreen() {
    setFullscreenError("");
    try {
      if (document.fullscreenElement === surface.current)
        await document.exitFullscreen();
      else if (surface.current?.requestFullscreen)
        await surface.current.requestFullscreen();
      else
        setFullscreenError(
          "This browser does not support full screen with editing. You can keep watching and editing in this full view.",
        );
    } catch {
      setFullscreenError(
        "Full screen is unavailable. You can keep watching and editing in this full view.",
      );
    }
  }

  return (
    <>
      <div
        className="motion-version-inline"
        aria-hidden={expanded || undefined}
        inert={expanded}
      >
        <video
          ref={inlineVideo}
          className="motion-version-preview"
          controls
          controlsList="nofullscreen"
          playsInline
          preload="metadata"
          src={src}
          aria-label={`Video version ${revision}`}
          onLoadedMetadata={() => {
            if (!expanded) restore(inlineVideo.current);
          }}
        />
        <button
          ref={trigger}
          type="button"
          className="motion-version-full-view"
          aria-haspopup="dialog"
          aria-expanded={expanded}
          onClick={open}
        >
          <Expand size={14} /> Full view
        </button>
        {children}
        <div className="motion-version-edit">{renderEditor(false)}</div>
      </div>
      {expanded && (
        <dialog
          ref={dialog}
          className="motion-version-dialog"
          aria-labelledby={titleId}
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          <div ref={surface} className="motion-version-surface">
            <header className="motion-version-view-header">
              <div>
                <span>VIDEO REVIEW</span>
                <h2 id={titleId}>Video version {revision}</h2>
              </div>
              <div className="motion-version-view-actions">
                <button
                  type="button"
                  aria-label={
                    fullscreen ? "Exit full screen" : "Enter full screen"
                  }
                  onClick={() => void toggleFullscreen()}
                >
                  {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
                </button>
                <button
                  type="button"
                  aria-label="Close full view"
                  onClick={close}
                >
                  <X size={20} />
                </button>
              </div>
            </header>
            {fullscreenError && (
              <p role="status" className="motion-version-fullscreen-note">
                {fullscreenError}
              </p>
            )}
            <div className="motion-version-view-body">
              <div className="motion-version-watch">
                <video
                  ref={expandedVideo}
                  controls
                  controlsList="nofullscreen"
                  playsInline
                  preload="metadata"
                  src={src}
                  aria-label={`Full view of video version ${revision}`}
                  onLoadedMetadata={() => restore(expandedVideo.current)}
                />
              </div>
              <aside
                className="motion-version-editor-pane"
                aria-label="Video edit instructions"
              >
                <h3>Watch. Note. Refine.</h3>
                <p>
                  Describe what you want to change while watching. Your notes
                  stay with this version when you close full view.
                </p>
                {children}
                <div className="motion-version-edit">{renderEditor(true)}</div>
              </aside>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
