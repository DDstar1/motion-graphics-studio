"use client";

import { mergeProgressPercent } from "@/lib/merge-progress";
import { useEffect, useRef, useState } from "react";
import { trackEvent } from "@/lib/mixpanel";
import { errorMessage } from "@/lib/error-message";
import { Check, Download, Film, LoaderCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { Project } from "@/lib/studio-model";
import { claimPendingMerge, forgetPendingMerge, hasPendingMerge, rememberPendingMerge } from "@/lib/pending-merge";
import { isTransientRenderStatusError as isNetworkError } from "@/lib/render-status";

type Merged = { downloadUrl: string; filename?: string };
type Phase = "idle" | "merging" | "downloading" | "done";

// How long the finished state shows before the button returns to "Merge videos".
const RESET_MS = 4000;

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Hands the signed URL (which carries an attachment filename) to the browser.
// Used when the storage host does not allow reading the file from the page, in
// which case the browser reports no progress or completion.
function browserDownload({ downloadUrl, filename }: Merged) {
  const link = document.createElement("a");
  link.href = downloadUrl;
  if (filename) link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

// Streams the file so the button can show progress and a real "Downloaded".
// Returns false if the page may not read it, so the caller falls back.
async function streamDownload({ downloadUrl, filename }: Merged, onProgress: (fraction: number | null) => void) {
  let response: Response;
  try {
    response = await fetch(downloadUrl, { cache: "no-store" });
  } catch {
    return false;
  }
  if (!response.ok || !response.body) return false;
  const total = Number(response.headers.get("content-length")) || 0;
  const reader = response.body.getReader();
  const parts: BlobPart[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    received += value.byteLength;
    onProgress(total ? Math.min(1, received / total) : null);
  }
  saveBlob(new Blob(parts, { type: "video/mp4" }), filename || "clipweave.mp4");
  return true;
}

// One button merges the project's current clips and downloads the result. The
// server reuses the saved export when the clips have not changed, so pressing it
// again after regenerating a clip always yields the latest film.
export function ProjectMerge({ project, beforeMerge }: { project: Project; beforeMerge?: () => Promise<void> }) {
  const generatedCount = project.clips.filter(clip => Boolean(clip.videoStoragePath)).length;
  const eligible = !project.sample && generatedCount > 0;
  const [shakeReason, setShakeReason] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  // Processor merge progress (0-99) while the server joins the clips.
  const [mergePercent, setMergePercent] = useState<number | null>(null);
  const [doneLabel, setDoneLabel] = useState("Downloaded");
  const [error, setError] = useState("");
  // Bumped after a merge request loses its connection: the server may still
  // finish it, so look for the saved file and download it when it appears.
  const [recheck, setRecheck] = useState(0);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(resetTimer.current), []);

  async function deliver(merged: Merged) {
    // Another copy of this button (opened before leaving the project) got it.
    if (!claimPendingMerge(project.id)) { setPhase("idle"); return; }
    setPhase("downloading");
    setProgress(null);
    let streamed: boolean;
    try {
      streamed = await streamDownload(merged, setProgress);
    } catch (reason) {
      // Not saved yet, so a retry may still claim it.
      rememberPendingMerge(project.id);
      throw reason;
    }
    if (!streamed) browserDownload(merged);
    setDoneLabel(streamed ? "Downloaded" : "Download started");
    trackEvent("project_export_downloaded", {
      clip_count: generatedCount,
      download_method: streamed ? "streamed" : "browser",
    });
    setPhase("done");
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => { setPhase("idle"); setProgress(null); }, RESET_MS);
  }

  useEffect(() => {
    if (!recheck || !eligible || !supabase) return;
    let active = true;
    const client = supabase;
    void (async () => {
      // Check every 3 s for up to 30 minutes so the merge percentage stays current.
      for (let attempt = 0; active && attempt < 600; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        try {
          const { data } = await client.auth.getSession();
          if (!data.session || !active) return;
          const response = await fetch(`/api/projects/merge?projectId=${project.id}`, {
            headers: { Authorization: `Bearer ${data.session.access_token}` }, cache: "no-store",
          });
          const output = await response.json();
          if (!response.ok) throw new Error(output.error ?? "Could not check the merged video.");
          if (active) setMergePercent(mergeProgressPercent(output));
          if (active && output.downloadUrl) {
            setError("");
            await deliver(output);
            return;
          }
        } catch (reason) {
          if (!isNetworkError(reason)) throw reason;
        }
      }
      if (active) { forgetPendingMerge(project.id); setPhase("idle"); }
    })().catch((reason) => {
      if (active) {
        forgetPendingMerge(project.id);
        setPhase("idle");
        setError(reason instanceof Error ? reason.message : "Could not check the merged video. Press Merge videos again.");
      }
    });
    return () => { active = false; };
  }, [recheck, eligible, project.id]);

  async function merge() {
    if (!supabase || !eligible || phase !== "idle") return;
    setPhase("merging");
    setMergePercent(null);
    setError("");
    rememberPendingMerge(project.id);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in to merge your project.");
      await beforeMerge?.();
      // Each request prepares a bounded number of alternate clip versions.
      // There are at most 60 clips in a project.
      for (let batch = 0; batch <= 60; batch++) {
        const response = await fetch("/api/projects/merge", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
          body: JSON.stringify({ projectId: project.id }),
        });
        const output = await response.json();
        if (!response.ok) throw new Error(output.error ?? "The merge failed. Try again.");
        if (output.preparingPlayback) continue;
        if (output.processing) { setMergePercent(mergeProgressPercent(output)); setRecheck(value => value + 1); return; }
        await deliver(output);
        return;
      }
      throw new Error("Clip playback is still being prepared. Press Merge videos to continue.");
    } catch (reason) {
      if (isNetworkError(reason)) {
        // Stay busy: the merge may finish at the server and download itself.
        setError("Your connection dropped while merging. If the merge finishes, it will download automatically.");
        setRecheck((value) => value + 1);
      } else {
        forgetPendingMerge(project.id);
        setPhase("idle");
        // Saving the project first can fail with a plain Supabase error object.
        setError(errorMessage(reason, "The merge failed. Try again."));
      }
    }
  }

  // Pick up a merge started before leaving this project or refreshing. The server
  // joins the same merge, or returns its finished file, instead of starting over.
  const resume = useRef(merge);
  useEffect(() => { resume.current = merge; });
  useEffect(() => {
    if (!eligible || !hasPendingMerge(project.id)) return;
    const timer = setTimeout(() => void resume.current(), 0);
    return () => clearTimeout(timer);
  }, [eligible, project.id]);

  const percent = progress === null ? null : Math.round(progress * 100);
  const label = phase === "merging" ? (mergePercent === null ? "Merging videos…" : `Merging videos… ${mergePercent}%`)
    : phase === "downloading" ? (percent === null ? "Downloading…" : `Downloading ${percent}%`)
      : phase === "done" ? doneLabel : "Merge videos";
  const icon = phase === "merging" ? <LoaderCircle size={16} className="spin" />
    : phase === "downloading" ? <Download size={16} className="merge-icon-bounce" />
      : phase === "done" ? <Check size={16} /> : <Film size={16} />;

  return <div className="project-merge">
    <div
      className={`project-merge-actions${!eligible ? " is-blocked" : ""}`}
      onClick={() => {
        if (!eligible) setShakeReason(true);
      }}
    >
      <button
        className="button primary merge-button"
        data-phase={phase}
        style={{ "--merge-progress": `${(phase === "merging" ? mergePercent : percent) ?? 0}%` } as React.CSSProperties}
        disabled={!eligible || phase !== "idle"}
        onClick={() => void merge()}
        title={!eligible ? "Generate at least one clip to merge" : `Merge ${generatedCount} available clips in story order and download the MP4`}
        aria-describedby={!eligible ? "merge-videos-reason" : undefined}
        aria-live="polite"
      >
        {icon}
        <span>{label}</span>
      </button>
      {!eligible && <span
        id="merge-videos-reason"
        className={`small muted${shakeReason ? " shake" : ""}`}
        onAnimationEnd={() => setShakeReason(false)}
      >Generate at least one clip to merge.</span>}
      {eligible && generatedCount < project.clips.length && <span className="small muted">Merges {generatedCount} of {project.clips.length} clips. Unfinished clips are skipped.</span>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
