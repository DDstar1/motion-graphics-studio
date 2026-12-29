"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { uploadSoundBytes } from "@/lib/sound-upload";
import { optimizeReferenceImage } from "@/lib/image-upload";
import Image from "next/image";
import { ArrowLeft, ArrowRight, Check, Clapperboard, X, LoaderCircle, Music, PenLine, Settings2, Play, RefreshCw, Sparkles, Upload, Video, ImageIcon, Code, Wand2 } from "lucide-react";
import { currentNarrationPresetId, isNarrationPresetId } from "@/lib/narration-presets";
import { motionRenderOptionsChanged, readMotionRenderOptions, type MotionRenderOptions } from "@/lib/motion-plan-options";
import type { Project, ReferenceImage } from "@/lib/studio-model";
import MotionSceneReview from "./motion-scene-review";
import MotionVersionPlayer from "./motion-version-player";
import { VoicePreviewButton } from "./voice-preview-button";
import { useStudioStore } from "@/lib/studio-store";

type PipelineStep = "images" | "videos" | "audio" | "source" | "render" | "done";
const ALL_PIPELINE_STEPS: { key: PipelineStep; label: string; icon: typeof ImageIcon; optional?: true }[] = [
  { key: "images", label: "Scene images", icon: ImageIcon },
  { key: "videos", label: "Animating scenes", icon: Video, optional: true },
  { key: "audio", label: "Music & effects", icon: Music, optional: true },
  { key: "source", label: "Building source", icon: Code },
  { key: "render", label: "Submitting render", icon: Wand2 },
];

class MotionRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

type Voice = { id: string; name: string; previewUrl?: string };
type Plan = { renderOptions?: MotionRenderOptions; title: string; visualDirection: string; selectedSkills?: string[]; scenes: Array<{ title: string; intent: string; startWord: number; endWord: number; onScreenText: string; visual: string; animate?: boolean }>; suggestedReferences: Array<{ name: string; description: string; category: "Character"|"Location"|"Object" }> };
type Version = { id: string; revision: number; instruction: string; status: string; progress: number; repairAttempt: number; error: string | null; createdAt: string; videoUrl: string | null };
type DeviceImage = { description?: string; id: string; name: string; url: string };
type UploadedNarration = { id: string; name: string; duration: number; audioUrl: string };
type State = { referenceBriefs?: Record<string, string>; uploadedNarration?: UploadedNarration | null; duration?: number; images?: DeviceImage[]; prepared: boolean; narration: string | null; voiceId?: string | null; backgroundAudioEnabled?: boolean; animateScenesEnabled?: boolean; animatedScenesAvailable?: boolean; freeMotionRendersRemaining?: number; pipelineStep?: string | null; pipelineError?: string | null; plan: Plan | null; versions: Version[] };
const empty: State = { prepared: false, narration: null, voiceId: null, plan: null, versions: [] };

export function MotionGraphicsProject({ project, references, onBack, onOpenSettings, accessToken, onDetach, onSaveBrief }: {
  project: Project; references: ReferenceImage[]; onBack: () => void;
  onOpenSettings: () => void;
  onSaveBrief: (brief: string) => Promise<void>;
  accessToken: () => Promise<string>;
  onDetach: (id: string) => Promise<void>;
}) {
  const [state, setState] = useState<State>(empty);
  const hasBrief = Boolean(project.story?.trim());
  const [rawPrompt, setRawPrompt] = useState("");
  const [savingBriefPrompt, setSavingBriefPrompt] = useState(false);
  const [spoken, setSpoken] = useState(false);
  const [narrationSource, setNarrationSource] = useState<"generated" | "upload">("generated");
  const [uploadedNarration, setUploadedNarration] = useState<UploadedNarration | null>(null);
  const [narrationUploadStatus, setNarrationUploadStatus] = useState("");
  const narrationUploadAbort = useRef<AbortController | null>(null);
  const narrationPicker = useRef<HTMLInputElement>(null);
  const useUploadedNarration = spoken && narrationSource === "upload";
  useEffect(() => () => narrationUploadAbort.current?.abort(), []);
  const [duration, setDuration] = useState("30");
  const seconds = Number(duration);
  const validDuration = Number.isInteger(seconds) && seconds >= 1 && seconds <= 300;
  const [voiceError, setVoiceError] = useState("");
  const [voiceGenerationUnavailable, setVoiceGenerationUnavailable] = useState(false);
  const [narration, setNarration] = useState("");
  const [brief, setBrief] = useState(project.story);
  const [editingBrief, setEditingBrief] = useState(false);
  const [briefExpanded, setBriefExpanded] = useState(false);
  const [voiceId, setVoiceId] = useState("");
  const [voiceChanged, setVoiceChanged] = useState(false);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [backgroundAudio, setBackgroundAudio] = useState(false);
  const [animateScenes, setAnimateScenes] = useState(false);
  const [renderOptionsTouched, setRenderOptionsTouched] = useState(false);
  const effectiveAnimateScenes = animateScenes && state.animatedScenesAvailable !== false;

  const [instruction, setInstruction] = useState("");
  const [editingVersionId, setEditingVersionId] = useState<string | null>(null);
  const [versionInstruction, setVersionInstruction] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [pipelineStep, setPipelineStep] = useState<PipelineStep | null>(null);
  const [pipelineDetail, setPipelineDetail] = useState<string | null>(null);
  const notify = useStudioStore(s => s.notify);
  const [extractingNarration, setExtractingNarration] = useState(false);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [planBrief, setPlanBrief] = useState(project.story);
  const [referencesChanged, setReferencesChanged] = useState(false);
  const review = useRef<HTMLElement>(null);
  const results = useRef<HTMLElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) alert.current?.focus(); }, [error]);
  const narrationTouched = useRef(false);
  const voicePreviewAudio = useRef<HTMLAudioElement | null>(null);
  const [voicePreviewPlaying, setVoicePreviewPlaying] = useState(false);
  const [voicePreviewLoading, setVoicePreviewLoading] = useState(false);
  const selectedVoice = voices.find(voice => voice.id === voiceId);
  const briefIsLong = brief.trim().length > 320;
  const briefPreview = !briefExpanded && briefIsLong
    ? `${brief.trim().slice(0, 320).replace(/\s+\S*$/, "")}…`
    : brief;
  const attached = useMemo(() => references.filter(ref => project.referenceIds.includes(ref.id))
    .map(ref => ({ ...ref, description: state.referenceBriefs?.[ref.id] ?? ref.description })), [references, project.referenceIds, state.referenceBriefs]);
  const projectReferences = [...(state.images ?? []), ...attached];
  const missingBriefCount = projectReferences.filter(ref => !ref.description?.trim()).length;

  const picker = useRef<HTMLInputElement>(null);
  const imageCount = project.referenceIds.length + (state.images?.length ?? 0);
  const [imageDraft, setImageDraft] = useState<{ image: DeviceImage; text: string } | null>(null);
  const [imageError, setImageError] = useState("");
  const [removingId, setRemovingId] = useState<string | null>(null);
  const active = state.versions.some(version => version.status === "queued" || version.status === "rendering" || (version as any).repairState === "queued" || (version as any).repairState === "running" || (version as any).repairState === "submitted");
  const creatingVideo = active || busy === "render" || busy === "revise" || Boolean(state.pipelineStep);
  const request = useCallback(async (path: string, method: "GET"|"POST"|"PATCH"|"DELETE", body?: unknown) => {
    const token = await accessToken();
    const form = body instanceof FormData;
    const response = await fetch(path, {
      method, cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...(body && !form ? { "Content-Type": "application/json" } : {}) },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new MotionRequestError(typeof payload.error === "string" ? payload.error : "Motion Graphics request failed.", typeof payload.code === "string" ? payload.code : undefined);
    return payload;
  }, [accessToken]);
  const refresh = useCallback(async () => {
    const next = await request(`/api/motion-graphics/state?projectId=${encodeURIComponent(project.id)}`, "GET") as State;
    setState(next);
    if (next.pipelineStep) { setPipelineStep(next.pipelineStep as PipelineStep); setBusy("render"); }
    else {
      setPipelineStep(null); setPipelineDetail(null);
      setBusy(current => current === "render" || current === "revise" ? "" : current);
    }
    if (!narrationTouched.current && next.narration) setNarration(next.narration);
  }, [project.id, request]);


  useEffect(() => {
    if (!hasBrief) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    setExtractingNarration(false);
    setLoadError("");
    setError("");
    async function extractBriefNarration() {
      setExtractingNarration(true);
      try {
        const extracted = await request("/api/motion-graphics/extract-narration", "POST", { brief: project.story }) as { narration?: string };
        if (!cancelled && !narrationTouched.current) {
          setNarration(extracted.narration ?? "");
          setSpoken(Boolean(extracted.narration?.trim()));
          setBackgroundAudio(Boolean(extracted.narration?.trim()));
        }
      } catch {
        if (!cancelled && !narrationTouched.current) setVoiceError("Couldn’t extract a script. You can enter it manually.");

      } finally {
        if (!cancelled) setExtractingNarration(false);
      }
    }
    void request(`/api/motion-graphics/state?projectId=${encodeURIComponent(project.id)}`, "GET").then(async next => {
      if (cancelled) return;
      const value = next as State;
      setState(value);
      if (value.pipelineStep) { setPipelineStep(value.pipelineStep as PipelineStep); setBusy("render"); }
      if (!narrationTouched.current) {
        if (value.voiceId === "voiceover") {
          setNarrationSource("upload"); setUploadedNarration(value.uploadedNarration ?? null);
        } else {
          const restoredVoice = currentNarrationPresetId(value.voiceId);
          if (restoredVoice) setVoiceId(restoredVoice);
        }
      }
      if (value.prepared && value.backgroundAudioEnabled !== undefined) setBackgroundAudio(value.backgroundAudioEnabled);
      if (value.prepared && value.animateScenesEnabled !== undefined) setAnimateScenes(value.animateScenesEnabled);
      if (!narrationTouched.current) {
        setSpoken(Boolean(value.narration));
        setNarration(value.narration ?? "");
        if (value.prepared && !value.narration) setDuration(String(value.duration));
        if (!value.prepared) void extractBriefNarration();
      }
    }).catch(async reason => {
      if (cancelled) return;
      setLoadError(reason instanceof Error ? reason.message : "Could not load this motion project.");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [hasBrief, reload, request, project.id, project.story, project.defaultNarratorVoice?.engine, project.defaultNarratorVoice?.elevenVoiceId]);
  useEffect(() => {
    if (!spoken || narrationSource === "upload") return;
    let cancelled = false;
    setVoiceError("");
    void request(`/api/narration/catalog`, "GET").then(catalog => {
      if (cancelled) return;
      setVoiceGenerationUnavailable(catalog.available === false);
      const list = Array.isArray(catalog.voices) ? catalog.voices as Voice[] : [];
      setVoices(list);
      setVoiceId(current => list.some(voice => voice.id === current) ? current : list[0]?.id || "");
    }).catch(reason => { if (!cancelled) setVoiceError("Couldn’t load voices. Retry or continue without a voice-over."); });
    return () => { cancelled = true; };
  }, [spoken, narrationSource, reload, request, project.defaultNarratorVoice?.engine, project.defaultNarratorVoice?.elevenVoiceId]);
  useEffect(() => {
    if (!editingBrief) setBrief(project.story);
  }, [editingBrief, project.story]);
  useEffect(() => {
    if (!active && !pipelineStep) return;
    let polling = false;
    const timer = window.setInterval(() => {
      if (polling) return;
      polling = true;
      void refresh().catch(() => undefined).finally(() => { polling = false; });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [active, pipelineStep, refresh]);

  useEffect(() => {
    const audio = voicePreviewAudio.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
    setVoicePreviewPlaying(false);
  }, [voiceId]);

  useEffect(() => () => voicePreviewAudio.current?.pause(), []);

  async function toggleVoicePreview() {
    const audio = voicePreviewAudio.current;
    if (!audio || !selectedVoice?.previewUrl) return;
    if (!audio.paused) {
      audio.pause();
      setVoicePreviewPlaying(false);
      setVoicePreviewLoading(false);
      return;
    }
    try {
      setVoicePreviewLoading(true);
      audio.src = selectedVoice.previewUrl;
      audio.load();
      await new Promise<void>((resolve, reject) => {
        const onReady = () => { cleanup(); resolve(); };
        const onError = () => { cleanup(); reject(new Error("load")); };
        const cleanup = () => { audio.removeEventListener("canplaythrough", onReady); audio.removeEventListener("error", onError); };
        audio.addEventListener("canplaythrough", onReady, { once: true });
        audio.addEventListener("error", onError, { once: true });
      });
      await audio.play();
      setVoicePreviewLoading(false);
      setVoicePreviewPlaying(true);
    } catch {
      setError("This voice preview could not be played. Try another voice.");
      setVoicePreviewPlaying(false);
      setVoicePreviewLoading(false);
    }
  }

  async function uploadImages(files: File[]) {
    if (!files.length) return;
    if (files.length + imageCount > 8) {
      setImageError(`Choose up to ${8 - imageCount} more images.`);
      return;
    }
    setImageError("");
    setBusy("upload");
    try {
      for (const file of files) {
        const form = new FormData();
        form.set("file", await optimizeReferenceImage(file));
        const { images } = await request(`/api/motion-graphics/references?projectId=${project.id}`, "POST", form);
        setState(current => ({ ...current, images }));
        setReferencesChanged(true);
      }
    } catch (reason) {
      setImageError(reason instanceof Error ? reason.message : "Upload failed. Try again.");
    } finally { setBusy(""); }
  }

  async function saveImageBrief() {
    if (!imageDraft) return;
    setBusy("image-brief");
    setImageError("");
    try {
      const { images, referenceBriefs } = await request("/api/motion-graphics/references", "PATCH", {
        projectId: project.id, id: imageDraft.image.id,
        previous: imageDraft.image.description ?? "", description: imageDraft.text,
      });
      setState(current => ({ ...current, images, referenceBriefs: referenceBriefs ?? current.referenceBriefs }));
      setImageDraft(null);
      setReferencesChanged(true);
    } catch (reason) {
      setImageError(reason instanceof Error ? reason.message : "Couldn’t save this image brief.");
    } finally { setBusy(""); }
  }

  async function removeImage(id: string) {
    setImageError("");
    setRemovingId(id);
    await new Promise(r => setTimeout(r, 280));
    setBusy("remove");
    try {
      if (project.referenceIds.includes(id)) { await onDetach(id); setReferencesChanged(true); }
      else {
        const { images } = await request("/api/motion-graphics/references", "DELETE", { projectId: project.id, id });
        setState(current => ({ ...current, images }));
        setReferencesChanged(true);
      }
    } catch (reason) {
      setImageError(reason instanceof Error ? reason.message : "Couldn’t remove this image.");
    } finally { setBusy(""); setRemovingId(null); }
  }

  async function uploadNarration(file: File) {
    if (creatingVideo || busy) return;
    if (!file.size || file.size > 25 * 1024 * 1024) { setError("Choose an audio file up to 25 MB."); return; }
    const controller = new AbortController();
    let pendingSoundId: string | undefined;
    narrationUploadAbort.current = controller;
    setBusy("narration-upload"); setError(""); setNarrationUploadStatus("Preparing upload…");
    narrationTouched.current = true;
    try {
      const token = await accessToken();
      const pending = await request("/api/motion-graphics/narration-upload", "POST", {
        action: "reserve", projectId: project.id, name: file.name.slice(0, 100), byteSize: file.size,
      }) as { soundId: string; chunkSize: number };
      pendingSoundId = pending.soundId;
      if (!Number.isSafeInteger(pending.chunkSize) || pending.chunkSize < 1 || pending.chunkSize > 3 * 1024 * 1024)
        throw new Error("Could not prepare the audio upload.");
      const query = new URLSearchParams({ projectId: project.id, soundId: pending.soundId });
      for (let offset = 0, index = 0; offset < file.size; offset += pending.chunkSize, index++) {
        await uploadSoundBytes(`/api/motion-graphics/narration-upload?${query}&index=${index}`,
          { Authorization: `Bearer ${token}` }, file.slice(offset, offset + pending.chunkSize), controller.signal,
          loaded => setNarrationUploadStatus(`Uploading narration… ${Math.min(100, Math.floor((offset + loaded) / file.size * 100))}%`));
      }
      setNarrationUploadStatus("Checking your audio…");
      const result = await request("/api/motion-graphics/narration-upload", "POST", {
        action: "complete", projectId: project.id, soundId: pending.soundId,
      }) as { sound: UploadedNarration };
      if (!controller.signal.aborted) { setUploadedNarration(result.sound); setNarration(""); }
    } catch (reason) {
      if (pendingSoundId) void request("/api/motion-graphics/narration-upload", "DELETE", { projectId: project.id, soundId: pendingSoundId }).catch(() => undefined);
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not upload narration.");
    } finally {
      if (!controller.signal.aborted) { setBusy(""); setNarrationUploadStatus(""); }
      if (narrationUploadAbort.current === controller) narrationUploadAbort.current = null;
    }
  }

  async function prepare() {
    if (missingBriefCount) { setError("Add an image brief to every reference image first."); return; }
    narrationTouched.current = true;
    setError(""); setBusy("prepare");
    try {
      const preparedVoiceId = !voiceChanged && state.prepared && narration.trim() === state.narration?.trim()
        && state.voiceId && state.voiceId !== "voiceover" ? state.voiceId : voiceId;
      const result = await request("/api/motion-graphics/prepare", "POST", { projectId: project.id, ...(useUploadedNarration ? { voiceoverSoundId: uploadedNarration?.id } : spoken ? { narration: narration.trim(), voiceId: preparedVoiceId } : { duration: seconds }), backgroundAudioEnabled: backgroundAudio, animateScenes: effectiveAnimateScenes, confirmed: true });
      const renderOptions = result.renderOptions ?? { backgroundAudioEnabled: backgroundAudio, animateScenes: effectiveAnimateScenes };
      setRenderOptionsTouched(false);
      if (useUploadedNarration) setNarration(result.narration ?? "");
      setPlanBrief(project.story);
      setReferencesChanged(false);
      requestAnimationFrame(() => review.current?.focus());
      setState(current => ({ ...current, prepared: true, narration: result.narration, duration: result.manifest.duration, voiceId: useUploadedNarration ? "voiceover" : spoken ? result.voiceId ?? preparedVoiceId : null, uploadedNarration: useUploadedNarration ? uploadedNarration : null, backgroundAudioEnabled: renderOptions.backgroundAudioEnabled, animateScenesEnabled: renderOptions.animateScenes, plan: { ...result.plan, renderOptions } }));
    } catch (reason) {
      if (reason instanceof MotionRequestError && reason.code === "NARRATION_GENERATION_UNAVAILABLE") {
        setVoiceGenerationUnavailable(true); setError("");
      } else setError(reason instanceof Error ? reason.message : "Could not prepare narration and plan.");
    }
    finally { setBusy(""); }
  }
  async function render(edit = "", fromVersionId?: string) {
    if (missingBriefCount) { setError("Add an image brief to every reference image first."); return; }
    setError(""); setBusy(edit ? "revise" : "render"); setPipelineStep("images");
    try {
      const token = await accessToken();
      const response = await fetch("/api/motion-graphics/render", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, instruction: edit, backgroundAudioEnabled: backgroundAudio, animateScenes: effectiveAnimateScenes, ...(fromVersionId ? { fromVersionId } : {}) }),
      });
      if (!response.ok || !response.body) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(typeof payload.error === "string" ? payload.error : "Could not start the render.");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let renderError: string | null = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const data = JSON.parse(line);
            if (data.step) { setPipelineStep(data.step as PipelineStep); setPipelineDetail(data.detail ?? null); }
            if (data.error) renderError = data.error;
            if (data.status === "queued") { setPipelineStep("done"); setPipelineDetail(null); }
          } catch { /* skip malformed line */ }
        }
      }
      if (renderError) throw new Error(renderError);
      await refresh(); setInstruction(""); setEditingVersionId(null); setVersionInstruction("");
      requestAnimationFrame(() => results.current?.focus());
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Could not start the render.", "error");
    } finally { setBusy(""); }
  }
  async function saveBrief() {
    const nextBrief = brief.trim();
    if (!nextBrief || nextBrief === project.story) { setBrief(project.story); setEditingBrief(false); return; }
    setError(""); setBusy("brief");
    try {
      await onSaveBrief(nextBrief);
      setBrief(nextBrief);
      setBriefExpanded(false);
      setEditingBrief(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the project brief.");
    } finally { setBusy(""); }
  }

  function renderVersionEditor(version: Version) {
    return version.status === "completed" ? (
              editingVersionId === version.id ? <>
                <textarea disabled={creatingVideo} aria-label={`Changes for video version ${version.revision}`} value={versionInstruction} onChange={e => setVersionInstruction(e.target.value)} maxLength={1200} rows={2} placeholder="Describe a change…" />
                <div className="motion-version-edit-actions">
                  <button type="button" className="secondary-button" disabled={creatingVideo || locked || missingBriefCount > 0 || stale || !versionInstruction.trim()} onClick={() => void render(versionInstruction.trim(), version.id)}>
                    {busy === "revise" ? <LoaderCircle className="motion-spin" size={14} /> : <RefreshCw size={13} />} Create new version
                  </button>
                  <button type="button" className="motion-version-cancel" disabled={creatingVideo} onClick={() => { setEditingVersionId(null); setVersionInstruction(""); }}>Cancel</button>
                </div>
              </> : <button type="button" className="motion-version-edit-btn" disabled={creatingVideo} onClick={() => { setEditingVersionId(version.id); setVersionInstruction(""); }}>
                <PenLine size={13} /> Edit this version
              </button>
            ) : null;
  }

  const optionsStale = state.prepared && (readMotionRenderOptions(state.plan)
    ? motionRenderOptionsChanged(state.plan, { backgroundAudioEnabled: backgroundAudio, animateScenes: effectiveAnimateScenes })
    : renderOptionsTouched && (backgroundAudio !== (state.backgroundAudioEnabled ?? false) || animateScenes !== (state.animateScenesEnabled ?? false)));
  const stale = state.prepared && (optionsStale || referencesChanged || planBrief !== project.story || (spoken
    ? useUploadedNarration ? state.voiceId !== "voiceover" || uploadedNarration?.id !== state.uploadedNarration?.id : narration.trim() !== state.narration?.trim() || (voiceId !== state.voiceId && (isNarrationPresetId(state.voiceId) || voiceChanged))
    : Boolean(state.narration) || seconds !== state.duration));
  const locked = Boolean(busy || loading || loadError || active || editingBrief || imageDraft) || imageCount > 8;
  const hint = imageDraft ? "Save or cancel the image brief to continue." : imageCount > 8 ? "Remove extra images to keep up to eight." : loading ? "Opening your project…" : loadError ? "Retry loading your project to continue."
    : missingBriefCount ? `Add an image brief to ${missingBriefCount} reference image${missingBriefCount === 1 ? "" : "s"} to continue.`
    : editingBrief ? "Save or cancel your brief edits first."
    : active ? "Wait for your video to finish."
    : !spoken && !validDuration ? "Enter a whole number from 1 to 300 seconds."
    : useUploadedNarration && !uploadedNarration ? "We’ll transcribe your recording and match the scenes to your voice."
    : spoken && !useUploadedNarration && !narration.trim() ? "Add the words you want the narrator to say."
    : spoken && !useUploadedNarration && !selectedVoice ? "Choose a voice to continue."
    : optionsStale ? "Your render options changed. Update the scene plan before creating your video."
    : stale ? "Update the plan to include your changes."
    : "You’ll review the scenes before creating the video.";
  const step = !hasBrief ? 0 : !state.prepared || stale ? 1 : state.versions.length ? 3 : 2;
  const cost = state.freeMotionRendersRemaining;
  const price = cost === undefined ? "" : cost ? cost + " free video" + (cost === 1 ? "" : "s") + " left" : "₦500 per version";
  return (
    <section className="motion-graphics-project" aria-labelledby="motion-graphics-title">
      <div className="motion-project-toolbar">
        <button className="text-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Projects</button>
        <button className="secondary-button" type="button" disabled={creatingVideo || loading || Boolean(busy)} onClick={onOpenSettings}><Settings2 size={15} />Project settings</button>
      </div>
      <div className="motion-graphics-project-card">
        <span className="eyebrow"><Clapperboard size={15} /> MOTION GRAPHICS</span>
        <h1 id="motion-graphics-title">{project.title}</h1>
        <ol className="motion-steps" aria-label="Video progress">
          {["Brief", "Setup", "Review scenes", "Video"].map((label, i) =>
            <li key={label} aria-current={step === i ? "step" : undefined} data-done={step > i}>
              <span>{step > i ? <Check size={14}/> : i+1}</span>{label}
            </li>)}
        </ol>
        <p className="motion-stage-guide">{!hasBrief ? "Start with your idea. You can add brand references and choose timing in the next step." : active ? "Your video is being created. Follow the progress below; you can return to this project later." : stale ? "Your settings have changed. Update the scene plan before rendering a new video." : state.prepared ? "Review each scene below, then create your video. Change render options in setup and update the plan when needed. Your existing versions stay available." : "Add optional brand references, then choose timing, voice-over, and render options. You’ll review the scenes before rendering."}</p>
        {creatingVideo && <p className="motion-graphics-muted" role="status">Editing is paused while your video is being created.</p>}
        {!hasBrief && <section className="motion-panel motion-brief-entry">
          <h2><PenLine size={18} /> Describe your video</h2>
          <p className="motion-graphics-muted">What should this motion video show? Describe the concept, scenes, text, or story in your own words. We’ll turn it into a structured plan.</p>
          <textarea disabled={creatingVideo} autoFocus aria-label="Your video idea" value={rawPrompt} onChange={event => setRawPrompt(event.target.value)} maxLength={50000} rows={8} placeholder="e.g. A 30-second product launch video for wireless headphones. Start with the logo on a dark background, show three features with bold text and icons, end with the price and a call to action." />
          <div className="motion-graphics-actions">
            <button type="button" className="primary-button" disabled={creatingVideo || !rawPrompt.trim() || savingBriefPrompt} onClick={async () => {
              setError("");
              setSavingBriefPrompt(true);
              try { await onSaveBrief(rawPrompt.trim()); } catch { setError("Could not save your brief. Try again."); }
              finally { setSavingBriefPrompt(false); }
            }}>{savingBriefPrompt ? <LoaderCircle className="motion-spin" size={16} /> : <ArrowRight size={16} />}{savingBriefPrompt ? "Saving…" : "Continue to setup"}</button>
          </div>
        </section>}
        {loadError && hasBrief && <div role="alert" className="motion-graphics-error">Couldn’t open this project. {loadError} <button type="button" className="secondary-button" onClick={() => setReload(n => n+1)}>Try again</button></div>}
        {hasBrief && <div className="motion-setup">
        <section className="motion-panel motion-brief-summary motion-graphics-brief-panel" aria-labelledby="motion-graphics-brief-title">
          <div className="motion-graphics-brief-heading"><div className="motion-section-heading"><span className="motion-section-number" aria-hidden="true">01</span><div><h2 id="motion-graphics-brief-title">Project brief</h2><p>The idea and direction for your video.</p></div></div>{!editingBrief && <button type="button" className="text-button motion-brief-edit" disabled={creatingVideo} onClick={() => setEditingBrief(true)}><PenLine size={14} aria-hidden="true" />Edit brief</button>}</div>
          {editingBrief ? <><textarea disabled={creatingVideo} aria-label="Project brief" value={brief} onChange={event => setBrief(event.target.value)} maxLength={50000} rows={7} />
            <div className="motion-graphics-actions"><button type="button" className="secondary-button" disabled={creatingVideo || busy === "brief"} onClick={() => { setBrief(project.story); setEditingBrief(false); }}>Cancel</button><button type="button" className="primary-button" disabled={creatingVideo || busy === "brief" || !brief.trim()} onClick={() => void saveBrief()}>{busy === "brief" ? <LoaderCircle className="motion-spin" size={15} /> : <Check size={15} />}Save brief</button></div>
          </> : <><p className="motion-graphics-brief">{briefPreview}</p>{briefIsLong && <button type="button" className="motion-graphics-read-more" aria-expanded={briefExpanded} onClick={() => setBriefExpanded(value => !value)}>{briefExpanded ? "Read less" : "Read more"}</button>}</>}
        </section>
        <section className="motion-panel motion-reference-section" aria-labelledby="motion-reference-title">
          <div className="motion-section-heading"><span className="motion-section-number" aria-hidden="true">02</span><div><h2 id="motion-reference-title">Reference images <span className="motion-graphics-count">{imageCount}/8</span></h2><p>Optional. Add your logo, products, or visual references.</p></div></div>
          <input disabled={creatingVideo} hidden type="file" multiple accept="image/jpeg,image/png,image/webp" ref={picker}
            onChange={event => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              void uploadImages(files);
            }} />
          <div className="motion-graphics-actions">
            <button type="button" className="secondary-button" disabled={creatingVideo || locked || imageCount >= 8} onClick={() => picker.current?.click()}>
              {busy === "upload" ? <LoaderCircle className="motion-spin" size={16}/> : <Upload size={16}/>}
              {busy === "upload" ? "Uploading…" : "Upload from device"}
            </button>
          </div>
          {missingBriefCount > 0 && <p role="status" className="motion-hint">Add a brief explaining how to use each reference image before creating or updating the scene plan.</p>}
          {imageError && <p role="alert" className="motion-graphics-error">{imageError}</p>}
          {imageCount > 0 && <div className="motion-reference-grid" role="region" aria-label="Project reference images" tabIndex={0}>
            {projectReferences.map((ref, referenceIndex) => <figure key={ref.id} className={removingId === ref.id ? "motion-ref-removing" : undefined}>
              <Image src={ref.url} alt={`Reference image ${referenceIndex + 1}`} width={240} height={240} unoptimized />
              <figcaption>
                <strong>Reference {referenceIndex + 1}</strong>
                {ref.description && <span className="motion-image-description">{ref.description}</span>}
                {<button type="button" className="motion-graphics-read-more"
                  disabled={creatingVideo || locked} aria-label={`${ref.description?.trim() ? "Edit" : "Add"} image brief for reference ${referenceIndex + 1}`}
                  onClick={() => { setImageError(""); setImageDraft({ image: ref, text: ref.description ?? "" }); }}>
                  {ref.description?.trim() ? "Edit image brief" : "+ Add image brief"}
                </button>}
              </figcaption>
              <button type="button" disabled={creatingVideo || Boolean(busy || loading || loadError || active || editingBrief || imageDraft)} aria-label={`Remove reference image ${referenceIndex + 1} from project`} onClick={() => void removeImage(ref.id)}><X size={16}/></button>
            </figure>)}
          </div>}
          {imageDraft && <div className="motion-image-editor">
            <label className="motion-graphics-label" htmlFor="motion-image-brief">Image brief</label>
            <textarea autoFocus id="motion-image-brief" rows={4} maxLength={1000} value={imageDraft.text}
              disabled={creatingVideo || Boolean(busy)} placeholder="How should we use this image? For example, show this logo on the final screen."
              onChange={event => setImageDraft({ ...imageDraft, text: event.target.value })} />
            <div className="motion-graphics-actions">
              <button type="button" className="secondary-button" disabled={creatingVideo || Boolean(busy)}
                onClick={() => { setImageDraft(null); setImageError(""); }}>Cancel</button>
              <button type="button" className="primary-button" disabled={creatingVideo || Boolean(busy) || imageDraft.text.trim() === (imageDraft.image.description ?? "")}
                onClick={() => void saveImageBrief()}>{busy === "image-brief" ? "Saving…" : "Save image brief"}</button>
            </div>
          </div>}
        </section>

        <section className="motion-panel motion-timing-section" aria-labelledby="motion-timing-title">
          <div className="motion-section-heading"><span className="motion-section-number" aria-hidden="true">03</span><div><h2 id="motion-timing-title">Timing &amp; voice-over</h2><p>Choose how your story is told and how long it runs.</p></div></div>
          <div className="motion-mode" role="group" aria-label="Voice-over">
            {[false, true].map(value => <button key={String(value)} type="button" aria-pressed={spoken === value}
              disabled={creatingVideo || loading || Boolean(busy) || active} onClick={() => {
                voicePreviewAudio.current?.pause();
                setVoicePreviewPlaying(false);
                if (!state.prepared) setBackgroundAudio(value);
                setSpoken(value);
                if (value && !narration.trim() && hasBrief) {
                  setExtractingNarration(true);
                  void request("/api/motion-graphics/extract-narration", "POST", { brief: project.story }).then(result => {
                    const extracted = result as { narration?: string };
                    if (extracted.narration?.trim()) setNarration(extracted.narration);
                  }).catch(() => {}).finally(() => setExtractingNarration(false));
                } else {
                  narrationTouched.current = true;
                }
              }}>{value ? "With voice-over" : "No voice-over"}</button>)}
          </div>
          {extractingNarration && !spoken && !narrationTouched.current && <p className="motion-hint" role="status">Checking your brief for a script…</p>}
          {!spoken ? <>
            <label className="motion-graphics-label" htmlFor="motion-duration">Duration in seconds</label>
            <input id="motion-duration" type="number" min="1" max="300" step="1" value={duration} disabled={creatingVideo || loading || Boolean(busy)}
              onChange={event => { narrationTouched.current = true; setDuration(event.target.value); }} />
            <p className="motion-hint">Use visuals and text to tell your story. Choose music and effects below before creating the scene plan.</p>
          </> : <>

          <div className="motion-mode" role="group" aria-label="Narration source">
            {(["generated", "upload"] as const).map(source => <button key={source} type="button" aria-pressed={narrationSource === source}
              disabled={creatingVideo || loading || Boolean(busy)} onClick={() => {
                narrationTouched.current = true; voicePreviewAudio.current?.pause(); setVoicePreviewPlaying(false); setNarrationSource(source);
              }}>{source === "generated" ? "Generate a voice-over" : "Upload my narration"}</button>)}
          </div>
          {voiceGenerationUnavailable && !useUploadedNarration && <div role="status" className="motion-hint">
            <p>Voice generation is temporarily unavailable. Upload your recorded narration instead.</p>
            <button type="button" className="secondary-button" disabled={creatingVideo || loading || Boolean(busy)} onClick={() => {
              narrationTouched.current = true; voicePreviewAudio.current?.pause(); setVoicePreviewPlaying(false); setNarrationSource("upload");
              requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".motion-narration-choose, .motion-narration-file-actions button")?.focus());
            }}><Upload size={15} />Upload my recording</button>
          </div>}
          {useUploadedNarration ? <>
            <div className={`motion-narration-upload${uploadedNarration ? " has-recording" : ""}`} aria-busy={busy === "narration-upload"}>
              <input hidden ref={narrationPicker} aria-label="Your narration audio" id="motion-narration-file" type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.webm" disabled={creatingVideo || loading || Boolean(busy)}
                onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void uploadNarration(file); }} />
              <div className="motion-narration-upload-heading">
                <span className="motion-narration-upload-icon" aria-hidden="true"><Music size={22} /></span>
                <div><h3>{uploadedNarration ? "Your recording" : "Bring your own voice"}</h3>
                  <p>{uploadedNarration ? "Preview your narration before planning the scenes." : "Upload a narration you’ve recorded. Your audio becomes the voice-over."}</p></div>
              </div>
              {uploadedNarration ? <>
                <div className="motion-narration-file-info"><span>{uploadedNarration.name}</span><span>{Math.ceil(uploadedNarration.duration)}s</span></div>
                <audio controls preload="none" src={uploadedNarration.audioUrl} aria-label="Your uploaded narration" />
                <div className="motion-narration-file-actions">
                  <button type="button" className="secondary-button" disabled={creatingVideo || loading || Boolean(busy)} onClick={() => narrationPicker.current?.click()}><Upload size={14} />Replace audio</button>
                  <button type="button" className="text-button" disabled={creatingVideo || Boolean(busy)} onClick={() => { setUploadedNarration(null); setNarration(""); }}><X size={14} />Remove recording</button>
                </div>
              </> : <button type="button" className="secondary-button motion-narration-choose" disabled={creatingVideo || loading || Boolean(busy)} onClick={() => narrationPicker.current?.click()}><Upload size={16} />Choose audio file</button>}
              <p className="motion-narration-formats">MP3, WAV, OGG, M4A, FLAC · Up to 25 MB · Max. 5 minutes</p>
              {narrationUploadStatus && <p role="status" className="motion-narration-upload-status"><LoaderCircle className="motion-spin" size={14} />{narrationUploadStatus}</p>}
            </div>
            {uploadedNarration && state.uploadedNarration?.id === uploadedNarration.id && state.voiceId === "voiceover" && <div className="motion-narration-transcript">
              <label className="motion-graphics-label" htmlFor="motion-transcript">Transcript</label>
              <textarea id="motion-transcript" readOnly disabled={creatingVideo} value={state.narration ?? ""} rows={6} />
            </div>}
          </> : <>
          <label className="motion-graphics-label" htmlFor="motion-narration">Script</label><span className="motion-limit">{narration.length} / 5,000</span>
          <textarea disabled={creatingVideo || busy === "prepare"} id="motion-narration" value={narration} onChange={event => { narrationTouched.current = true; setNarration(event.target.value); }} maxLength={5000} rows={6} placeholder={extractingNarration ? "Extracting narration…" : "Type or paste exactly what the narrator should say…"} />
          {extractingNarration && <p className="motion-graphics-muted motion-graphics-extracting" role="status"><LoaderCircle className="motion-spin" size={14} /> Extracting from brief…</p>}
          <div className="motion-graphics-form-row"><label className="motion-graphics-label" htmlFor="motion-voice">Narrator</label><div className="motion-voice-picker"><select disabled={creatingVideo || loading || busy === "prepare"} id="motion-voice" value={voiceId} onChange={event => { narrationTouched.current = true; setVoiceChanged(true); setVoiceId(event.target.value); }}><option value="">Choose a voice</option>{voices.map(voice => <option key={voice.id} value={voice.id}>{voice.name}</option>)}</select><VoicePreviewButton className={`motion-voice-preview${voicePreviewPlaying ? " is-playing" : ""}`} name={selectedVoice?.name ?? "selected voice"} isPlaying={voicePreviewPlaying} isLoading={voicePreviewLoading} disabled={creatingVideo || !selectedVoice?.previewUrl} onClick={() => void toggleVoicePreview()} /><audio ref={voicePreviewAudio} src={selectedVoice?.previewUrl} preload="none" onEnded={() => setVoicePreviewPlaying(false)} onPause={() => setVoicePreviewPlaying(false)} /></div></div>
          {voiceError && <p role="alert">{voiceError} <button className="text-button" onClick={() => setReload(n => n+1)}>Retry</button></p>}
          </>}
          </>}
          <fieldset className="motion-plan-options">
            <legend>Render options</legend>
            <p className="motion-graphics-muted">Choose these before creating your plan so the director can shape the scenes around them.</p>
          <div className="motion-options">
          <label className="motion-graphics-toggle"><input type="checkbox" checked={backgroundAudio} disabled={creatingVideo || locked} onChange={event => { setRenderOptionsTouched(true); setBackgroundAudio(event.target.checked); }} /><Music size={15} /> Music &amp; effects</label>
          <label className="motion-graphics-toggle" title={state.animatedScenesAvailable === false ? "Animated backgrounds are temporarily unavailable (fal.ai balance low)" : undefined}><input type="checkbox" checked={effectiveAnimateScenes} disabled={creatingVideo || locked || state.animatedScenesAvailable === false} onChange={event => { setRenderOptionsTouched(true); setAnimateScenes(event.target.checked); }} /><Video size={15} /> Animated backgrounds{state.animatedScenesAvailable === false ? " (unavailable)" : ""}</label>

          </div>
          </fieldset>
          <p id="motion-setup-hint" className="motion-hint" role="status">{hint}</p>
          <div className="motion-graphics-actions"><button type="button" className="primary-button" aria-describedby="motion-setup-hint" disabled={creatingVideo || locked || missingBriefCount > 0 || (useUploadedNarration ? !uploadedNarration : spoken ? !narration.trim() || !selectedVoice : !validDuration)} onClick={() => void prepare()}>{busy === "prepare" ? <LoaderCircle className="motion-spin" size={16} /> : <Sparkles size={16} />}{busy === "prepare" ? useUploadedNarration ? "Transcribing & planning…" : "Preparing scenes…" : !spoken ? (state.prepared ? "Update scene plan" : "Create scene plan") : useUploadedNarration ? state.prepared ? "Update scenes from recording" : "Transcribe & create scene plan" : state.prepared ? "Update voice-over & plan" : "Create voice-over & plan"}</button></div>
        </section>
        </div>}
        {state.pipelineError && !creatingVideo && <p className="motion-graphics-error" role="alert">Video creation stopped. {state.pipelineError} Your scene plan is saved.</p>}
        {error && busy !== "render" && busy !== "revise" && <p ref={alert} tabIndex={-1} className="motion-graphics-error" role="alert">{error}</p>}
        {hasBrief && state.plan && <section ref={review} tabIndex={-1} aria-label="Review scenes" className="motion-panel motion-review">
          <div className="motion-section-heading"><span className="motion-section-number" aria-hidden="true">04</span><div><h2>Review your scenes</h2><p>Check the story, on-screen text, and visual direction before creating your video.</p></div></div>
          {stale && <p role="status">This plan uses your previous settings. Update it above before creating a video.</p>}
          <MotionSceneReview key={JSON.stringify(state.plan)} plan={state.plan} narrated={Boolean(state.narration)} />
          <div className="motion-render-settings">
          <h3>Create your video</h3>
          <p className="motion-graphics-muted">Your scene plan uses the render options chosen in setup. Review it, then create your video.</p>
          {pipelineStep || active ? <PipelineProgress step={pipelineStep ?? "done"} detail={pipelineDetail} animateScenes={effectiveAnimateScenes} backgroundAudio={backgroundAudio} active={active} progress={state.versions.find(v => v.status === "queued" || v.status === "rendering")?.progress} /> : (
            <div className="motion-render-action">
              <button type="button" className="primary-button motion-render-button" disabled={creatingVideo || locked || missingBriefCount > 0 || stale || !state.prepared} onClick={() => void render()}>
                <Play size={18} />
                {state.versions.length ? "Create another video" : "Create video"}
              </button>
              <span className="motion-graphics-muted">{price}</span>
            </div>
          )}
          </div>
        </section>}
        {hasBrief && state.versions.length > 0 && <section ref={results} tabIndex={-1} aria-label="Video versions" className="motion-panel motion-review">
          <div className="motion-section-heading"><span className="motion-section-number" aria-hidden="true">05</span><div><h2>Your video versions</h2><p>Preview your results or create a new version from an existing video.</p></div></div>
          <div className="motion-version-scroll">{state.versions.map(version => <article className="motion-version-card" key={version.id}>
            <div className="motion-version-header">
              <span data-status={version.status}>{version.status === "rendering" ? `${version.progress}%` : version.status}</span>
              <span className="motion-version-tag">V{version.revision}</span>
            </div>
            {(version.status === "queued" || version.status === "rendering") && <div className="motion-progress"><span style={{ width: `${Math.max(4, version.progress)}%` }} /></div>}
            {version.videoUrl ? <MotionVersionPlayer src={version.videoUrl} revision={version.revision} renderEditor={() => renderVersionEditor(version)}>
              {version.error && <p className="motion-version-error">{version.error}</p>}
              {version.instruction && <p className="motion-version-instruction">&ldquo;{version.instruction}&rdquo;</p>}
            </MotionVersionPlayer> : <>
              {version.error && <p className="motion-version-error">{version.error}</p>}
              {version.instruction && <p className="motion-version-instruction">&ldquo;{version.instruction}&rdquo;</p>}
              <div className="motion-version-edit">{renderVersionEditor(version)}</div>
            </>}
          </article>)}</div>
        </section>}
        {hasBrief && active && !pipelineStep && <div className="motion-graphics-status" role="status">Rendering on GPU…</div>}
      </div>
    </section>
  );
}

function PipelineProgress({ step, detail, animateScenes, backgroundAudio, active, progress }: { step: PipelineStep; detail?: string | null; animateScenes: boolean; backgroundAudio: boolean; active?: boolean; progress?: number }) {
  const visibleSteps = ALL_PIPELINE_STEPS.filter(s => !s.optional || (s.key === "videos" && animateScenes) || (s.key === "audio" && backgroundAudio));
  const allDone = step === "done";
  return (
    <div className="motion-pipeline" role="status" aria-label="Render progress">
      {visibleSteps.map(({ key, label, icon: Icon }) => {
        const stepOrder = visibleSteps.findIndex(s => s.key === key);
        const currentOrder = visibleSteps.findIndex(s => s.key === step);
        const isDone = allDone || (currentOrder >= 0 && currentOrder > stepOrder);
        const isCurrent = step === key;
        const count = isCurrent && detail ? ` ${detail}` : "";
        return (
          <div key={key} className={`motion-pipeline-step${isDone ? " done" : isCurrent ? " active" : ""}`}>
            <span className="motion-pipeline-icon">{isDone ? <Check size={14} /> : isCurrent ? <LoaderCircle size={14} className="motion-spin" /> : <Icon size={14} />}</span>
            <span>{label}{count}</span>
          </div>
        );
      })}
      {allDone && active && <div className="motion-pipeline-step active">
        <span className="motion-pipeline-icon"><LoaderCircle size={14} className="motion-spin" /></span>
        <span>Rendering{progress !== undefined ? ` ${progress}%` : "…"}</span>
      </div>}
    </div>
  );
}
