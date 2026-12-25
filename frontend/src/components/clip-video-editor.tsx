"use client";
import { waitForVideoProcessing, processingIntent } from "@/lib/processing-client";

import type { PlaybackSettings } from "./playback-settings";
import { SubtitleEditor } from "./subtitle-editor";
import type { Subtitles } from "@/lib/subtitles";
import { ACTIVE_DIALOGUE_STATUSES } from "@/lib/dialogue-status";
import { soundColour } from "@/lib/sound-colour";

import { type CSSProperties, type KeyboardEvent, type ReactNode, useCallback, useMemo, useEffect, useId, useRef, useState } from "react";
import { trackEvent } from "@/lib/mixpanel";
import { ChevronDown, ChevronUp, LoaderCircle, LockKeyhole, Music2, Pause, Play, Plus, RefreshCw, Scissors, Trash2, Undo2 } from "lucide-react";
import { MediaVideo, WavyText } from "./ui";
import { supabase } from "@/lib/supabase";
import { editedDuration, normalizeCuts, type CutRange, type VideoEdit } from "@/lib/video-edits";
import type { Clip } from "@/lib/studio-model";
import { dialogueMuteRanges, backgroundSoundGain, editedToOriginalTime, MAX_BACKGROUND_SOUND_PLACEMENTS, normalizeSoundPlacements, originalToEditedTime, type SoundPlacement } from "@/lib/background-sounds";
import { loadSoundCatalog, type BackgroundSound } from "./background-sounds";
import { videoEditForSource } from "@/lib/project-store";
import { SoundTimeline } from "./sound-timeline";
import { SoundPreviewPlayback, soundPreviewError } from "@/lib/sound-preview-playback";

function time(seconds: number) { return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`; }

export function ClipVideoEditor({ clip, projectId, onSaved, startEditing = false, playback, playbackControls, clipNumber }: {
  clip: Clip;
  /** Shown top-right like the merged video's label; omit to hide. */
  clipNumber?: number;
  projectId?: string;
  startEditing?: boolean;
  onSaved: (edit?: VideoEdit) => void;
  playback?: PlaybackSettings;
  playbackControls?: ReactNode;
}) {
  const saved = clip.videoEdit?.sourcePath === clip.videoStoragePath ? clip.videoEdit : undefined;
  const editorId = useId();
  const video = useRef<HTMLVideoElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(startEditing);
  const [activeTab, setActiveTab] = useState<"trim" | "sounds" | "subtitles">(startEditing && saved?.backgroundSounds?.length ? "sounds" : "trim");
  const [expandedSound, setExpandedSound] = useState<string | null>(null);
  const [timingOpen, setTimingOpen] = useState<string[]>([]);
  const [originalView, setOriginalView] = useState(false);
  const [duration, setDuration] = useState(saved?.originalDuration ?? 0);
  const [current, setCurrent] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [removed, setRemoved] = useState<CutRange[]>(saved?.removed ?? []);
  const [backgroundSounds, setBackgroundSounds] = useState<SoundPlacement[]>(saved?.backgroundSounds ?? []);
  const [subtitles,setSubtitles]=useState<Subtitles>(saved?.subtitles??{enabled:true,position:"bottom",portrait:true,cues:[]});
  const [subtitleState,setSubtitleState]=useState("loading");
  const draftChanged = useRef(false);
  const savingEdit = useRef(false);
  const loadedRevision = useRef(saved?.revision ?? null);
  const baseRevision = useRef(saved?.revision ?? null);
  const publishEdit = useRef(onSaved);
  useEffect(() => { publishEdit.current = onSaved; }, [onSaved]);
  const [picture, setPicture] = useState({ left: 0, top: 0, width: 0, height: 0 });
  useEffect(() => {
    if ((!editing && !clipNumber) || !video.current) return;
    const player = video.current, wrap = player.parentElement;
    if (!wrap) return;
    const update = () => {
      if (!player.videoWidth || !player.videoHeight) return;
      const scale = Math.min(player.clientWidth / player.videoWidth, player.clientHeight / player.videoHeight);
      const width = player.videoWidth * scale, height = player.videoHeight * scale;
      setPicture({ left: player.offsetLeft + (player.clientWidth - width) / 2, top: player.offsetTop + (player.clientHeight - height) / 2, width, height });
    };
    const observer = new ResizeObserver(update);
    observer.observe(player); player.addEventListener("loadedmetadata", update); update();
    return () => { observer.disconnect(); player.removeEventListener("loadedmetadata", update); };
  }, [editing, clipNumber, clip.videoUrl, originalView]);

  useEffect(()=>{
    if(!editing)return;
    const controller=new AbortController();
    const revision = loadedRevision.current;
    void (async()=>{
      try {
        const token=(await supabase?.auth.getSession())?.data.session?.access_token;
        if(!token)throw Error("Sign in required");
        const response=await fetch(`/api/videos/subtitles?clipId=${encodeURIComponent(clip.id)}`,{headers:{Authorization:`Bearer ${token}`},signal:controller.signal});
        const result=await response.json();if(!response.ok)throw Error("Unavailable");
        if (!controller.signal.aborted && revision === loadedRevision.current) {
          setSubtitles(result.settings);
          setSubtitleState(result.state);
        }
      } catch {
        if (!controller.signal.aborted && revision === loadedRevision.current) setSubtitleState("unavailable");
      }
    })();
    return ()=>controller.abort();
  },[editing,clip.id,clip.videoStoragePath]);
  const [sounds, setSounds] = useState<BackgroundSound[]>([]);
  const [loadingSounds, setLoadingSounds] = useState(startEditing);
  const [soundError, setSoundError] = useState("");
  const [selectedSound, setSelectedSound] = useState("");
  const [dialogueStatus, setDialogueStatus] = useState<string | null>();
  const [newerEdit, setNewerEdit] = useState(false);
  const soundRequest = useRef<AbortController | null>(null);
  const watchingDialogue = ACTIVE_DIALOGUE_STATUSES.includes(dialogueStatus ?? "");
  const refreshSounds = useCallback(async (silent = false) => {
    if (silent && soundRequest.current) return;
    if (!supabase || !clip.videoStoragePath) return;
    soundRequest.current?.abort();
    const request = new AbortController();
    soundRequest.current = request;
    if (!silent) setLoadingSounds(true);
    try {
      const { sounds: items, clipAudio } = await loadSoundCatalog(request.signal, projectId, clip.id);
      if (request.signal.aborted) return;
      setSounds(items); setSoundError("");
      if (clipAudio?.sourcePath !== clip.videoStoragePath) return;
      setDialogueStatus(clipAudio.status);
      const latest = videoEditForSource(supabase, clipAudio.edit, clip.videoStoragePath);
      const latestRevision = latest?.revision ?? null;
      if (latestRevision === loadedRevision.current || savingEdit.current) return;
      loadedRevision.current = latestRevision;
      publishEdit.current(latest);
      if (draftChanged.current) { setNewerEdit(true); return; }
      baseRevision.current = latestRevision;
      setBackgroundSounds(latest?.backgroundSounds ?? []);
      setRemoved(latest?.removed ?? []);
      if (latest?.subtitles) { setSubtitles(latest.subtitles); setSubtitleState("ready"); }
      setSubtitleState(previous => previous === "loading" && !latest?.subtitles ? "unavailable" : previous);
      if (latest?.originalDuration) setDuration(latest.originalDuration);
    } catch (failure) {
      if (!request.signal.aborted && !silent)
        setSoundError(failure instanceof Error ? failure.message : "Your sound library could not load.");
    } finally {
      if (soundRequest.current === request) {
        soundRequest.current = null;
        setLoadingSounds(false);
      }
    }
  }, [projectId, clip.id, clip.videoStoragePath]);

  useEffect(() => {
    void refreshSounds();
    const refreshOnFocus = () => void refreshSounds(true);
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      window.removeEventListener("focus", refreshOnFocus);
      soundRequest.current?.abort();
    };
  }, [refreshSounds]);
  useEffect(() => {
    if (!watchingDialogue) return;
    const poll = window.setInterval(() => void refreshSounds(true), 12_000);
    return () => window.clearInterval(poll);
  }, [watchingDialogue, refreshSounds]);
  useEffect(() => {
    if (dialogueStatus !== null) return;
    // Completion can publish the source before it enqueues its dialogue job.
    const check = window.setTimeout(() => void refreshSounds(true), 12_000);
    return () => window.clearTimeout(check);
  }, [dialogueStatus, refreshSounds]);
  const audioPlayers = useRef<Map<string, HTMLAudioElement>>(new Map());
  const audioContext = useRef<AudioContext | null>(null);
  const audioNodes = useRef<Map<string, { source: MediaElementAudioSourceNode; gain: GainNode }>>(new Map());
  const audioPlayback = useRef<Map<string, SoundPreviewPlayback>>(new Map());
  const previewGeneration = useRef(0);
  const previewRequested = useRef(false);
  const playbackReady = useRef(false);
  const [preview, setPreview] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [busy, setBusy] = useState(false);
  const [errorState, setErrorState] = useState({ message: "", revision: 0 });
  const error = errorState.message;
  const [message, setMessage] = useState("");
  const [playbackResult, setPlaybackResult] = useState<{ key: string; url?: string; failed?: boolean }>();
  const [playbackRetry, setPlaybackRetry] = useState(0);
  const playbackCache = useRef(new Map<string, string>());
  const resumePlayback = useRef<{ time: number; playing: boolean } | null>(null);
  const selectedSoundtrack = playback?.soundtrack;
  const selectedSubtitles = playback?.subtitles === undefined ? "legacy" : playback.subtitles ? "on" : "off";
  const playbackKey = !editing && !originalView && selectedSoundtrack && clip.videoStoragePath?.startsWith("r2:videos/") ?
    [clip.videoStoragePath, saved?.revision, selectedSoundtrack, selectedSubtitles, dialogueStatus].join("|") : "";
  useEffect(() => {
    if (!playbackKey || !selectedSoundtrack) return;
    const request = new AbortController();
    function publish(url: string, currentKey: string) {
      const player = video.current;
      if (player && player.readyState > 0 && player.getAttribute("src") !== url)
        resumePlayback.current = { time: player.currentTime, playing: !player.paused };
      setPlaybackResult({ key: currentKey, url });
    }
    void (async () => {
      try {
        const cached = playbackCache.current.get(playbackKey);
        if (cached) { await Promise.resolve(); if (!request.signal.aborted) publish(cached, playbackKey); return; }
        const token = (await supabase?.auth.getSession())?.data.session?.access_token;
        if (!token) throw new Error("Sign in required");
        const query = new URLSearchParams({ clipId: clip.id, soundtrack: selectedSoundtrack, subtitles: selectedSubtitles });
        const response = await fetch(`/api/videos/playback?${query}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: request.signal, cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok || !result.videoUrl) throw new Error("Playback unavailable");
        if (request.signal.aborted) return;
        if (playbackCache.current.size >= 16) playbackCache.current.clear();
        playbackCache.current.set(playbackKey, result.videoUrl);
        publish(result.videoUrl, playbackKey);
      } catch {
        if (!request.signal.aborted) setPlaybackResult({ key: playbackKey, failed: true });
      }
    })();
    return () => request.abort();
  }, [clip.id, playbackKey, playbackRetry, selectedSoundtrack, selectedSubtitles]);
  const source = editing || originalView ? clip.videoUrl :
    (playbackKey && playbackResult?.url ? playbackResult.url : saved?.videoUrl ?? clip.videoUrl);
  const auditionSounds = useMemo(() => selectedSoundtrack === "minimax"
    ? backgroundSounds.filter(placement => !sounds.some(sound => sound.id === placement.soundId && sound.kind === "dialogue"))
    : backgroundSounds, [backgroundSounds, selectedSoundtrack, sounds]);
  const replacingNarration = backgroundSounds.some(placement => placement.soundId === clip.narratorVoice?.audio?.soundId || sounds.some(sound => sound.id === placement.soundId && sound.kind === "narration"));
  useEffect(() => {
    if (video.current) video.current.muted = editing && replacingNarration;
  }, [editing, replacingNarration, source]);
  const remaining = duration > 0 ? editedDuration(removed, duration) : 0;
  const editedCurrent = duration > 0 ? originalToEditedTime(current, removed, duration) : 0;

  // Preview speed is local to the editor; it never enters the saved edit/export.
  useEffect(() => {
    if (video.current) video.current.playbackRate = editing ? playbackRate : 1;
    for (const audio of audioPlayers.current.values()) audio.playbackRate = editing ? playbackRate : 1;
  }, [editing, playbackRate, source]);

  const setError = useCallback((message: string) => {
    setErrorState(previous => ({ message, revision: previous.revision + 1 }));
  }, []);
  const pauseSounds = useCallback((cancelPriming = false) => {
    for (const playback of audioPlayback.current.values()) if (cancelPriming || !playback.priming) playback.pause();
    for (const node of audioNodes.current.values()) node.gain.gain.value = 0;
  }, []);
  const stopPreview = useCallback(() => {
    previewGeneration.current++; previewRequested.current = false;
    video.current?.pause(); pauseSounds(true); setPreview(false);
  }, [pauseSounds]);
  const previewFailed = useCallback((failure: unknown, generation: number, media: "sound" | "video" = "sound") => {
    if (generation !== previewGeneration.current) return;
    const feedback = soundPreviewError(failure);
    if (feedback) { stopPreview(); setError(media === "video" ? "The video preview could not start. Tap Play in the video player to try again." : feedback); }
  }, [stopPreview, setError]);

  function chooseTab(tab: "trim" | "sounds" | "subtitles", focus = false) {
    setActiveTab(tab);
    if (focus) requestAnimationFrame(() => document.getElementById(`${editorId}-${tab}-tab`)?.focus());
  }

  function tabKey(event: KeyboardEvent<HTMLButtonElement>) {
    const tabs = ["trim", "sounds", "subtitles"] as const;
    const target = event.key === "Home" ? "trim" : event.key === "End" ? "subtitles"
      : event.key === "ArrowLeft" ? tabs[(tabs.indexOf(activeTab)+2)%3] : event.key === "ArrowRight" ? tabs[(tabs.indexOf(activeTab)+1)%3] : null;
    if (target) { event.preventDefault(); chooseTab(target, true); }
  }

  function soundIsInvalid(placement: SoundPlacement, timeline = remaining) {
    try {
      normalizeSoundPlacements([placement], timeline,
        sounds.length ? new Map(sounds.map(sound => [sound.id, sound.duration])) : undefined);
      return false;
    } catch { return true; }
  }

  function revealSoundIssue(placements = backgroundSounds, timeline = remaining) {
    const invalid = placements.find(placement => soundIsInvalid(placement, timeline));
    if (!invalid) return;
    setActiveTab("sounds"); setExpandedSound(invalid.id);
    setTimingOpen(previous => previous.includes(invalid.id) ? previous : [...previous, invalid.id]);
    requestAnimationFrame(() => {
      const card = editor.current?.querySelector<HTMLElement>(`[data-sound-id="${invalid.id}"]`);
      const timing = card?.querySelector<HTMLDetailsElement>("details");
      if (timing) timing.open = true;
      (card?.querySelector<HTMLInputElement>("input:invalid") ?? card?.querySelector<HTMLButtonElement>(".sound-placement-toggle"))?.focus();
    });
  }

  function preparePreviewSounds() {
    const generation = ++previewGeneration.current;
    previewRequested.current = true;
    if (!auditionSounds.length) return;
    const Constructor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Constructor) throw new Error("This browser cannot preview the sound mix. Try a current browser.");
    const context = audioContext.current ?? new Constructor();
    audioContext.current = context;
    void context.resume().catch(failure => previewFailed(failure, generation));
    for (const placement of auditionSounds) {
      const sound = sounds.find(item => item.id === placement.soundId);
      if (!sound) continue;
      const url = new URL(sound.audioUrl, window.location.href).href;
      let audio = audioPlayers.current.get(placement.id);
      if (!audio) {
        audio = new Audio(url); audio.preload = "auto"; audio.volume = 1;
        audioPlayers.current.set(placement.id, audio);
        audioPlayback.current.set(placement.id, new SoundPreviewPlayback(audio));
      } else if (audio.src !== url) audio.src = url;
      if (!audioNodes.current.has(placement.id)) {
        const source = context.createMediaElementSource(audio);
        const gain = context.createGain(); gain.gain.value = 0;
        source.connect(gain); gain.connect(context.destination);
        audioNodes.current.set(placement.id, { source, gain });
      }
      // Start each element inside the user's gesture, including sounds placed later.
      // The GainNode keeps this unlock inaudible on iOS, where media.volume is ignored.
      const node = audioNodes.current.get(placement.id)!;
      node.gain.gain.value = 0;
      audioPlayback.current.get(placement.id)!.prime(failure => previewFailed(failure, generation));
    }
  }

  useEffect(() => {
    const players = audioPlayers.current;
    const nodes = audioNodes.current;
    const playback = audioPlayback.current;
    return () => {
      for (const control of playback.values()) control.pause();
      for (const audio of players.values()) { audio.pause(); audio.removeAttribute("src"); audio.load(); }
      for (const node of nodes.values()) { node.source.disconnect(); node.gain.disconnect(); }
      players.clear(); nodes.clear(); playback.clear();
      if (audioContext.current) void audioContext.current.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!editing || !editor.current) return;
    const host = editor.current.closest<HTMLDialogElement>("dialog") ?? editor.current;
    const viewport = window.visualViewport;
    const properties = ["--video-editor-viewport-height", "--video-editor-viewport-top", "--video-editor-preview-height"];
    const previousProperties = properties.map(property => ({ property, value: host.style.getPropertyValue(property), priority: host.style.getPropertyPriority(property) }));
    const previousCompact = host.getAttribute("data-video-editor-compact");
    const previousTight = host.getAttribute("data-video-editor-tight");
    let frame = 0;
    const update = () => {
      const height = viewport?.height ?? window.innerHeight;
      const phone = (viewport?.width ?? window.innerWidth) <= 600;
      const compact = phone || height <= 640;
      host.style.setProperty("--video-editor-viewport-height", `${height}px`);
      host.style.setProperty("--video-editor-viewport-top", `${viewport?.offsetTop ?? 0}px`);
      host.style.setProperty("--video-editor-preview-height", `${Math.min(phone ? 180 : 200, Math.max(compact ? 72 : 96, height * (height <= 640 ? 0.18 : 0.22)))}px`);
      host.toggleAttribute("data-video-editor-compact", compact);
      host.toggleAttribute("data-video-editor-tight", height <= 420);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    update();
    // Editing owns its internal scroll pane; the surrounding preview dialog stays still.
    host.scrollTop = 0;
    window.addEventListener("resize", schedule);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      for (const { property, value, priority } of previousProperties) {
        if (value) host.style.setProperty(property, value, priority);
        else host.style.removeProperty(property);
      }
      if (previousCompact === null) host.removeAttribute("data-video-editor-compact");
      else host.setAttribute("data-video-editor-compact", previousCompact);
      if (previousTight === null) host.removeAttribute("data-video-editor-tight");
      else host.setAttribute("data-video-editor-tight", previousTight);
    };
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const pauseHiddenPreview = () => {
      if (document.hidden) { previewGeneration.current++; previewRequested.current = false; video.current?.pause(); for (const control of audioPlayback.current.values()) control.pause(); setPreview(false); }
    };
    document.addEventListener("visibilitychange", pauseHiddenPreview);
    return () => document.removeEventListener("visibilitychange", pauseHiddenPreview);
  }, [editing]);

  useEffect(() => {
    if (!editing || !preview) return;
    let frame = 0;
    let stopped = false;
    const generation = previewGeneration.current;
    const previewVideo = video.current;
    const mutedRanges = dialogueMuteRanges(auditionSounds, sounds, clip.id);
    const players = audioPlayers.current;
    const playback = audioPlayback.current;
    for (const [id, audio] of players) if (!auditionSounds.some(placement => placement.id === id)) {
      audio.pause(); players.delete(id);
      playback.get(id)?.pause(); playback.delete(id);
      const node = audioNodes.current.get(id); node?.source.disconnect(); node?.gain.disconnect(); audioNodes.current.delete(id);
    }
    const step = () => {
      const player = video.current;
      if (player && !player.paused && !player.ended && !player.seeking && playbackReady.current && player.readyState >= 3) {
        const cut = removed.find(range => player.currentTime >= range.start && player.currentTime < range.end);
        if (cut) {
          if (cut.end >= duration - 0.001) { player.pause(); player.currentTime = duration; }
          else player.currentTime = cut.end;
          for (const control of playback.values()) if (!control.priming) control.pause();
        } else {
          player.muted = replacingNarration || mutedRanges.some(range => player.currentTime >= range.start && player.currentTime < range.end);
          const timeline = originalToEditedTime(player.currentTime, removed, duration);
          for (const placement of auditionSounds) {
            const audio = players.get(placement.id);
            const node = audioNodes.current.get(placement.id);
            const control = playback.get(placement.id);
            if (!audio || !node || !control || control.priming) continue;
            const elapsed = timeline - placement.start;
            if (elapsed < 0 || elapsed >= placement.duration || placement.volume === 0) { control.pause(); node.gain.gain.value = 0; continue; }
            const position = placement.sourceOffset + elapsed;
            if (Math.abs(audio.currentTime - position) > 0.15) audio.currentTime = position;
            node.gain.gain.value = backgroundSoundGain(placement, timeline);
            audio.playbackRate = player.playbackRate;
            control.play(failure => { if (!stopped) previewFailed(failure, generation); });
          }
        }
      } else for (const control of playback.values()) if (!control.priming) control.pause();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => { stopped = true; cancelAnimationFrame(frame); for (const control of playback.values()) control.pause(); if (previewVideo) previewVideo.muted = replacingNarration; };
  }, [editing, preview, removed, duration, auditionSounds, sounds, previewFailed, replacingNarration, clip.id]);

  function begin() {
    stopPreview();
    draftChanged.current = false;
    setNewerEdit(false);
    setSubtitleState("loading");
    const length = saved?.originalDuration ?? video.current?.duration;
    if (length && Number.isFinite(length)) setDuration(length);
    setRemoved(saved?.removed.map(range => ({ ...range })) ?? []);
    setBackgroundSounds(saved?.backgroundSounds?.map(placement => ({ ...placement })) ?? []);
    setActiveTab(saved?.backgroundSounds?.length ? "sounds" : "trim");
    setExpandedSound(null);
    setTimingOpen([]);
    baseRevision.current = saved?.revision ?? null;
    setStart(0); setEnd(0); setPreview(false); setError(""); setMessage(""); setEditing(true);
    requestAnimationFrame(() => document.getElementById(`${editorId}-${saved?.backgroundSounds?.length ? "sounds" : "trim"}-tab`)?.focus());
    void refreshSounds();
  }
  function seek(value: number) {
    stopPreview();
    if (video.current) { video.current.pause(); video.current.currentTime = value; }
    setCurrent(value);
  }
  function markBoundary(boundary: "start" | "end") {
    const position = Math.max(0, Math.min(duration, video.current?.currentTime ?? current));
    stopPreview();
    setCurrent(position);
    if (boundary === "start") setStart(position);
    else setEnd(position);
  }
  function addCut() {
    try {
      stopPreview();
      const cuts = normalizeCuts([...removed, { start, end }], duration);
      draftChanged.current = true;
      setRemoved(cuts);
      setError(""); setPreview(false); setStart(end); setEnd(end);
    } catch (e) { setError(e instanceof Error ? e.message : "Choose the section to remove."); }
  }
  async function save(cuts: CutRange[], placements: SoundPlacement[] = [], reset = false) {
    savingEdit.current = true;
    setBusy(true); setError(""); stopPreview();
    try {
      if (!reset && subtitleState === "ready" && subtitles.cues.some(c => !c.text.trim())) throw new Error("Enter wording for every caption before saving.");
      // A library outage must never silently discard placements from an existing edit.
      const normalized = normalizeSoundPlacements(placements, editedDuration(cuts, duration),
        sounds.length ? new Map(sounds.map(sound => [sound.id, sound.duration])) : undefined);
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      if (!token) throw new Error("Sign in to save video edits.");
      const payload={ clipId: clip.id, sourcePath: clip.videoStoragePath,
        reset, expectedRevision: editing ? baseRevision.current : saved?.revision ?? null, removed: cuts,
        subtitles: subtitleState === "ready" || !subtitles.enabled ? subtitles : undefined, backgroundSounds: normalized };
      const intent=processingIntent(clip.id,payload);
      const response = await fetch("/api/videos/edit", { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({...payload,intentId:intent.id}) });
      let result = await response.json();
      if (!response.ok) { if(response.status<500) intent.finish(); throw new Error(result.error ?? "Your edit could not be saved."); }
      if (result.processing) { setMessage("Processing video… You can leave this page; the job will continue."); try { result = await waitForVideoProcessing(result,token); }
        catch(error) { if(error instanceof Error && /processing failed|cancelled|video changed|Media processing failed/.test(error.message)) intent.finish(); throw error; } }
      intent.finish();
      loadedRevision.current = result.edit?.revision ?? null;
      draftChanged.current = false;
      setNewerEdit(false);
      onSaved(result.edit ?? undefined);
      setRemoved(result.edit?.removed ?? []); setEditing(false); setOriginalView(false);
      setBackgroundSounds(result.edit?.backgroundSounds ?? []);
      trackEvent("video_edit_saved", {
        restored_original: reset,
        removed_section_count: cuts.length,
        background_sound_count: normalized.length,
        subtitles_enabled: Boolean(payload.subtitles?.enabled),
      });
      setMessage(result.edit ? "Video edits saved." : "Original video restored.");
      requestAnimationFrame(() => editButton.current?.focus());
    } catch (e) {
      try { revealSoundIssue(placements, editedDuration(cuts, duration)); } catch { /* A cut error is shown below. */ }
      setError(e instanceof Error ? e.message : "Your edit could not be saved.");
    }
    finally { savingEdit.current = false; setBusy(false); }
  }
  function changeSound(id: string, change: Partial<SoundPlacement>) {
    draftChanged.current = true;
    stopPreview(); setError("");
    setBackgroundSounds(previous => previous.map(placement => placement.id === id ? { ...placement, ...change } : placement));
  }
  function addSound() {
    const sound = sounds.find(item => item.id === selectedSound);
    if (!sound || !remaining) return;
    draftChanged.current = true;
    stopPreview(); setError("");
    const requestedStart = sound.kind === "dialogue" && sound.start !== undefined
      ? originalToEditedTime(sound.start, removed, duration) : editedCurrent;
    const at = Math.min(Math.max(0, requestedStart), Math.max(0, remaining - 0.01));
    const length = Math.min(sound.duration, remaining - at);
    const id = crypto.randomUUID();
    setExpandedSound(null);
    setBackgroundSounds(previous => [...previous, { id, soundId: sound.id,
      start: Math.round(at * 1000) / 1000, sourceOffset: 0, duration: Math.floor(length * 1000) / 1000,
      volume: sound.kind === "music" || !sound.kind ? 0.25 : 1, fadeIn: 0, fadeOut: 0 }]);
  }
  function removeSound(id: string) {
    draftChanged.current = true;
    stopPreview();
    const next = backgroundSounds.filter(placement => placement.id !== id);
    setBackgroundSounds(next); setExpandedSound(null);
    setTimingOpen(previous => previous.filter(value => value !== id));
    requestAnimationFrame(() => {
      const button = next[0] ? editor.current?.querySelector<HTMLButtonElement>(`[data-sound-id="${next[0].id}"] .sound-placement-toggle`) : null;
      (button ?? document.getElementById(`${editorId}-sounds-tab`))?.focus();
    });
  }
  return <div ref={editor} className={`clip-video-editor${editing ? " is-editing" : ""}`} aria-busy={busy}>
    {playbackControls && <div className="clip-playback-settings">{playbackControls}</div>}
    <div className="subtitle-video-wrap"><MediaVideo ref={video} className="video-preview" controls playsInline muted={editing && replacingNarration} src={source} preload="metadata"
      onLoadedMetadata={event => {
        if (!editing && !originalView && resumePlayback.current) {
          const resume = resumePlayback.current;
          resumePlayback.current = null;
          event.currentTarget.currentTime = Math.min(resume.time, event.currentTarget.duration);
          if (resume.playing) void event.currentTarget.play().catch(() => {});
        }
        event.currentTarget.playbackRate = editing ? playbackRate : 1;
        event.currentTarget.muted = editing && replacingNarration;
        if (editing || !saved || originalView) {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value) && value > 0) setDuration(value);
        }
      }} onTimeUpdate={event => setCurrent(event.currentTarget.currentTime)}
      onPlay={event => {
        // A queued play event can arrive after a failed preview has paused the
        // video. It must not silently start a new session or clear that error.
        if (!editing || previewRequested.current || event.currentTarget.paused) return;
        setError("");
        try { normalizeSoundPlacements(backgroundSounds, remaining, new Map(sounds.map(sound => [sound.id, sound.duration]))); preparePreviewSounds(); setPreview(true); }
        catch (failure) { stopPreview(); revealSoundIssue(); setError(failure instanceof Error ? failure.message : "Check your background sound settings."); }
      }}
      onVolumeChange={event => { if (editing && replacingNarration && !event.currentTarget.muted) event.currentTarget.muted = true; }}
      onPlaying={() => { playbackReady.current = true; }}
      onWaiting={() => { playbackReady.current = false; pauseSounds(); }}
      onPause={() => { playbackReady.current = false; pauseSounds(); }}
      onSeeking={() => { playbackReady.current = false; pauseSounds(); }}
      onSeeked={event => { playbackReady.current = !event.currentTarget.paused && event.currentTarget.readyState >= 3; }}
      onEnded={() => { playbackReady.current = false; stopPreview(); }} />
    {editing && <button type="button" className="video-editor-restore-overlay" aria-label="Restore original video" title="Restore original video" disabled={busy} onClick={() => void save([], [], true)}><Undo2 size={14} /><span>Restore original video</span></button>}
    {!!clipNumber && picture.width > 0 && <div className="clip-number-overlay" style={{ left:picture.left, top:picture.top, width:picture.width, height:picture.height }} aria-hidden="true"><span>Clip {clipNumber}</span></div>}
    {editing && (playback?.subtitles ?? subtitles.enabled) && picture.width > 0 && <div className="subtitle-picture-overlay" style={{ left:picture.left, top:picture.top, width:picture.width, height:picture.height }}><div className={`subtitle-preview is-${subtitles.position}${subtitles.portrait?" is-portrait":""}`} aria-hidden="true">{subtitles.cues.filter(c=>current>=c.start&&current<c.end).map(c=><span key={c.id}>{c.text}</span>)}</div></div>}
    </div>
    {!editing && playbackKey && (playbackResult?.key !== playbackKey || playbackResult.failed) &&
      <p className="small muted" role="status">{playbackResult?.key === playbackKey && playbackResult.failed ?
        <>Could not prepare this playback. <button type="button" className="text-button" onClick={() => setPlaybackRetry(value => value + 1)}>Retry</button></>
        : "Preparing playback…"}</p>}
    {!editing && watchingDialogue && selectedSoundtrack === "elevenlabs" && <p className="small muted" role="status">Refining sound…</p>}
    {editing && <div className="video-editor-speed">
      <label htmlFor={`${editorId}-playback-speed`}>Playback speed</label>
      <select id={`${editorId}-playback-speed`} value={playbackRate} disabled={busy} aria-describedby={`${editorId}-speed-hint`} onChange={event => setPlaybackRate(Number(event.target.value))}>
        <option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={0.75}>0.75×</option><option value={1}>1× · Normal</option>
      </select>
      <p id={`${editorId}-speed-hint`}>Preview only · exports play at normal speed.</p>
    </div>}
    {!editing ? <div className="video-edit-toolbar">
      <button ref={editButton} className="button secondary" onClick={begin} disabled={busy || !clip.videoStoragePath}><Scissors size={16} /> Edit video</button>
      {saved && <><span className="video-edit-badge">Edited · {time(saved.duration)}</span>
        <button className="text-button" onClick={() => setOriginalView(value => !value)}>{originalView ? "View edited" : "View original"}</button>
        <button className="text-button" disabled={busy} onClick={() => void save([], [], true)}><Undo2 size={14} /> Reset edits</button></>}
    </div> : <section className="video-edit-panel video-edit-tabbed" aria-label="Video editing timeline">
      <div className="video-editor-heading"><h3>Edit video</h3><span>Original {time(duration)} · Edited {time(remaining)}</span></div>
      <div className="video-editor-tabs" role="tablist" aria-label="Video edit tools">
        <button type="button" role="tab" id={`${editorId}-trim-tab`} aria-label="Trim" aria-selected={activeTab === "trim"} aria-controls={`${editorId}-trim-panel`} tabIndex={activeTab === "trim" ? 0 : -1} onKeyDown={tabKey} onClick={() => chooseTab("trim")}><Scissors size={17} />Trim{removed.length > 0 && <span aria-hidden="true">{removed.length}</span>}</button>
        <button type="button" role="tab" id={`${editorId}-sounds-tab`} aria-label="Sounds" aria-selected={activeTab === "sounds"} aria-controls={`${editorId}-sounds-panel`} tabIndex={activeTab === "sounds" ? 0 : -1} onKeyDown={tabKey} onClick={() => chooseTab("sounds")}><Music2 size={18} />Sounds{backgroundSounds.length > 0 && <span aria-hidden="true">{backgroundSounds.length}</span>}</button>
        <button type="button" role="tab" id={`${editorId}-subtitles-tab`} aria-label="Subtitles" aria-selected={activeTab === "subtitles"} aria-controls={`${editorId}-subtitles-panel`} tabIndex={activeTab === "subtitles" ? 0 : -1} onKeyDown={tabKey} onClick={()=>chooseTab("subtitles")}>Subtitles</button>
      </div>
      <div className="video-editor-tab-panel" role="tabpanel" id={`${editorId}-trim-panel`} aria-labelledby={`${editorId}-trim-tab`} hidden={activeTab !== "trim"}>
        <div className="video-edit-summary"><strong>Remove unwanted sections</strong></div>
        <p className="small muted">Mark a start and end, then remove that section.</p>
        <div className="video-edit-timeline" role="group" aria-label="Original video timeline">
          <div className="video-timeline-ruler" aria-hidden="true">{Array.from({ length: 5 }, (_, index) => <span key={index} style={{ left: `${index * 25}%` }}>{time(duration * index / 4)}</span>)}</div>
          <div className="video-timeline-track" aria-hidden="true"><span>Original video</span></div>
          {duration > 0 && <>
            <span className="video-edit-selection" style={{ left: `${start / duration * 100}%`, width: `${Math.max(0, end - start) / duration * 100}%` }} />
            {removed.map((range, i) => <span key={i} className="video-edit-cut" style={{ left: `${range.start / duration * 100}%`, width: `${(range.end - range.start) / duration * 100}%` }} title={`Removed ${time(range.start)}–${time(range.end)}`} />)}
            <span className="video-edit-playhead" style={{ left: `${Math.min(current / duration, 1) * 100}%` }} />
          </>}
          <input type="range" min="0" max={duration || 0.01} step="0.01" value={Math.min(current, duration)} aria-label="Seek original video" disabled={!duration || busy} onChange={event => seek(Number(event.target.value))} />
        </div>
        <div className="video-edit-time-labels"><span>0:00</span><span>{time(current)} / {time(duration)}</span></div>
        <div className="video-edit-boundaries">
          <label>Start <input aria-label="Cut start (seconds)" type="number" min="0" max={duration} step="0.01" value={start.toFixed(2)} disabled={busy} onChange={event => { setStart(Math.max(0, Math.min(duration, Number(event.target.value)))); stopPreview(); }} />
            <input type="range" min="0" max={duration || 0.01} step="0.01" value={start} aria-label="Selection start" disabled={busy || !duration} onChange={event => { setStart(Number(event.target.value)); stopPreview(); }} />
            <button className="button secondary" disabled={busy} onClick={() => markBoundary("start")}>Mark start</button></label>
          <label>End <input aria-label="Cut end (seconds)" type="number" min="0" max={duration} step="0.01" value={end.toFixed(2)} disabled={busy} onChange={event => { setEnd(Math.max(0, Math.min(duration, Number(event.target.value)))); stopPreview(); }} />
            <input type="range" min="0" max={duration || 0.01} step="0.01" value={end} aria-label="Selection end" disabled={busy || !duration} onChange={event => { setEnd(Number(event.target.value)); stopPreview(); }} />
            <button className="button secondary" disabled={busy} onClick={() => markBoundary("end")}>Mark end</button></label>
        </div>
        <button className="button secondary" disabled={busy || end <= start || !duration || removed.length >= 50} onClick={addCut}><Scissors size={15} /> Remove section</button>
        {removed.length > 0 && <ul className="video-edit-cuts" aria-label="Removed sections">{removed.map((range, i) => <li key={`${range.start}:${range.end}`}><span>{time(range.start)}–{time(range.end)}</span><button className="text-button" disabled={busy} onClick={() => { draftChanged.current = true; stopPreview(); setRemoved(removed.filter((_, index) => index !== i)); }} aria-label={`Undo cut ${time(range.start)} to ${time(range.end)}`}><Undo2 size={14} /> Undo</button></li>)}</ul>}
        {backgroundSounds.some(placement => soundIsInvalid(placement)) && <p className="warning">A sound no longer fits after these cuts. <button type="button" className="text-button" onClick={() => revealSoundIssue()}>Adjust sounds</button></p>}
      </div>
      <div className="video-editor-tab-panel sound-editor-panel" role="tabpanel" id={`${editorId}-sounds-panel`} aria-labelledby={`${editorId}-sounds-tab`} hidden={activeTab !== "sounds"}>
        <div className="sound-editor-heading"><div><h3>Background sounds</h3><p>Add a sound, then adjust its timing, volume and fades.</p></div><a className="text-button" href="/studio/background-sounds" target="_blank" rel="noopener noreferrer">Sound library ↗</a></div>
        <div className="sound-editor-picker"><label>Choose a sound<select aria-label="Choose a sound" value={selectedSound} disabled={busy || loadingSounds} onChange={event => setSelectedSound(event.target.value)}><option value="">{loadingSounds ? "Loading sounds…" : "Select from your library"}</option>{sounds.map(sound => <option key={sound.id} value={sound.id}>{sound.name} · {time(sound.duration)}</option>)}</select></label><button className="button secondary" disabled={busy || !selectedSound || !remaining || backgroundSounds.length >= MAX_BACKGROUND_SOUND_PLACEMENTS} onClick={addSound}><Plus size={16} />Add at playhead</button><button className="text-button sound-editor-refresh" disabled={busy || loadingSounds} onClick={() => { stopPreview(); void refreshSounds(); }} aria-label="Refresh background sounds"><RefreshCw size={16} className={loadingSounds ? "spin" : undefined} /></button></div>
        {soundError && <p className="warning video-editor-error shake" role="alert">{soundError} Existing sound placements are kept.</p>}
        {watchingDialogue && (
          <p className="small refining-sound" role="status">
            <span className="voice-waveform" aria-hidden="true"><i /><i /><i /><i /></span>
            {dialogueStatus === "pending" ? "ElevenLabs dialogue queued" : "Adding ElevenLabs dialogue…"}
          </p>
        )}
        {dialogueStatus === "skipped" && <p className="small muted">This clip uses its original audio.</p>}
        {dialogueStatus === "failed" && <p className="small">The automatic ElevenLabs edit could not be saved. Any available dialogue tracks are in the sound list.</p>}
        {!watchingDialogue && !loadingSounds && !soundError && !sounds.length && <p className="small muted">Upload music or an effect in your sound library, then refresh this list.</p>}
        <SoundTimeline placements={backgroundSounds} sounds={sounds} duration={remaining} current={editedCurrent} disabled={busy}
          onSeek={value => seek(editedToOriginalTime(value, removed, duration))}
          onChange={(id, placement) => changeSound(id, placement)} onSelect={id => setExpandedSound(previous => previous === id ? null : id)} />
        <div className="sound-placement-list">{backgroundSounds.map((placement, index) => {
          const sound = sounds.find(item => item.id === placement.soundId);
          const invalid = soundIsInvalid(placement);
          const expanded = expandedSound === placement.id;
          const soundBodyId = `${editorId}-sound-${placement.id}`;
          return <article className={`sound-placement-card${invalid ? " is-invalid" : ""}${expanded ? " is-expanded" : ""}`} key={placement.id} style={soundColour(placement.soundId) as CSSProperties} data-sound-id={placement.id}>
            <button type="button" className="sound-placement-toggle" aria-label={`Edit sound ${index + 1}: ${sound?.name ?? "Saved background sound"}`} aria-expanded={expanded} aria-controls={soundBodyId} onClick={() => setExpandedSound(expanded ? null : placement.id)}><span className="sound-card-icon sound-card-number" aria-hidden="true">{index + 1}</span><span className="sound-card-title"><strong>{sound?.name ?? "Saved background sound"}</strong><span>{time(placement.start)}–{time(placement.start + placement.duration)}{!expanded && <> · {Math.round(placement.volume * 100)}%</>}</span></span>{expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</button>
            {invalid && <p className="warning sound-placement-warning">Check this sound’s timing and fades.</p>}
            <div id={soundBodyId} className="sound-placement-body" hidden={!expanded}>
              <fieldset disabled={busy} className="sound-placement-controls"><legend className="sr-only">{sound?.name ?? `Sound ${index + 1}`} settings</legend>
                <label className="sound-placement-volume">Sound volume <output>{Math.round(placement.volume * 100)}%</output><input type="range" min="0" max="100" step="1" value={Math.round(placement.volume * 100)} aria-label={`Sound ${index + 1} volume`} onChange={event => changeSound(placement.id, { volume: Number(event.target.value) / 100 })} /></label>
                <div className="sound-placement-fades"><label>Fade in <span>seconds</span><input aria-label="Fade in (seconds)" type="number" min="0" max={Math.max(0, placement.duration - placement.fadeOut)} step="0.01" value={placement.fadeIn} onChange={event => changeSound(placement.id, { fadeIn: Number(event.target.value) })} /></label><label>Fade out <span>seconds</span><input aria-label="Fade out (seconds)" type="number" min="0" max={Math.max(0, placement.duration - placement.fadeIn)} step="0.01" value={placement.fadeOut} onChange={event => changeSound(placement.id, { fadeOut: Number(event.target.value) })} /></label></div>
                <details className="sound-placement-timing" open={timingOpen.includes(placement.id)} onToggle={event => { const open = event.currentTarget.open; setTimingOpen(previous => open ? previous.includes(placement.id) ? previous : [...previous, placement.id] : previous.filter(id => id !== placement.id)); }}><summary>Timing &amp; audio section <ChevronDown size={16} /></summary><div className="sound-placement-fields"><label>Video start (seconds)<input type="number" min="0" max={remaining} step="0.01" value={placement.start} onChange={event => changeSound(placement.id, { start: Number(event.target.value) })} /></label><label>Audio start (seconds)<input type="number" min="0" max={sound?.duration} step="0.01" value={placement.sourceOffset} onChange={event => changeSound(placement.id, { sourceOffset: Number(event.target.value) })} /></label><label>Play for (seconds)<input type="number" min="0.01" max={Math.max(0.01, Math.min(remaining - placement.start, (sound?.duration ?? remaining) - placement.sourceOffset))} step="0.01" value={placement.duration} onChange={event => changeSound(placement.id, { duration: Number(event.target.value) })} /></label></div></details>
                <div className="sound-card-actions"><button type="button" className="text-button" onClick={() => seek(editedToOriginalTime(placement.start, removed, duration))}>Go to sound</button>{sound?.kind !== "narration" && <button type="button" className="text-button sound-placement-remove" aria-label={`Remove sound ${index + 1}`} onClick={() => removeSound(placement.id)}><Trash2 size={15} />Remove</button>}</div>
              </fieldset>
              {invalid && <p className="warning">Keep the sound inside the edited video and source audio. Combined fades must fit its duration.</p>}
            </div>
          </article>;
        })}</div>
        {!watchingDialogue && !backgroundSounds.length && sounds.length > 0 && <div className="sound-editor-empty"><Music2 size={23} /><p>Choose a sound above to add music or atmosphere.</p></div>}
        <p className="sound-original-status"><LockKeyhole size={16} /><span>{replacingNarration ? "Original soundtrack muted · narration replaces all native audio" : backgroundSounds.some(p => sounds.some(sound => sound.id === p.soundId && sound.kind === "dialogue")) ? "Converted dialogue replaces the original speech in its source regions" : "Original audio · unchanged"}</span></p>
      </div>
      <div className="video-editor-tab-panel" role="tabpanel" id={`${editorId}-subtitles-panel`} aria-labelledby={`${editorId}-subtitles-tab`} hidden={activeTab!=="subtitles"}>
        <SubtitleEditor settings={subtitles} onChange={settings => { draftChanged.current = true; setSubtitles(settings); }} duration={duration} current={current} disabled={busy || subtitleState === "loading"} state={subtitleState} onSeek={seek}/>
      </div>
      <div className="video-editor-actions">
        {newerEdit && <p className="warning" role="status">A newer edit was saved while you were editing. Reopen the editor to load it.</p>}
        {error && <p key={errorState.revision} className="warning video-editor-error shake" role="alert">{error}</p>}
        <div className="video-editor-primary-actions"><button className="button secondary" disabled={busy || !duration} onClick={() => {
          if (preview) { stopPreview(); return; }
          const player = video.current; if (!player) return;
          setError("");
          try { normalizeSoundPlacements(backgroundSounds, remaining, new Map(sounds.map(sound => [sound.id, sound.duration]))); preparePreviewSounds(); }
          catch (failure) { stopPreview(); revealSoundIssue(); setError(failure instanceof Error ? failure.message : "Check your background sound settings."); return; }
          player.currentTime = removed[0]?.start === 0 ? removed[0].end : 0;
          const generation = previewGeneration.current;
          setPreview(true); void player.play().catch(failure => previewFailed(failure, generation, "video"));
        }}>{preview ? <Pause size={17} /> : <Play size={17} />}<span>{preview ? "Stop preview" : "Preview edits"}</span></button>
          <button className="button primary" disabled={busy || !duration || subtitleState === "loading"} onClick={() => void save(removed, backgroundSounds)}>{busy && <LoaderCircle className="spin" size={16} />}<span>{busy ? "Saving video…" : "Save edit"}</span></button></div>
      </div>
      <p className="small muted video-editor-continuity-note">Edits change playback and exports. Continued clips use the original video and motion.</p>
    </section>}
    {error && !editing && <p key={errorState.revision} className="warning video-editor-error shake" role="alert">{error}</p>}
    {message && <p className="small" role="status">{message.startsWith("Processing video") ? <WavyText text={message} /> : message}</p>}
  </div>;
}
