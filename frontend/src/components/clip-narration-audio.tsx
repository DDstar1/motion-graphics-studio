"use client";
import { LinkedMessage } from "@/components/linked-message";
import { useEffect, useRef, useState } from "react";
import { Play, Pause, LoaderCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { narrationAudioState, type NarrationAudio } from "@/lib/narration-workflow";
import type { Project, Clip } from "@/lib/studio-model";

type Playback = { state: string; audio?: NarrationAudio; sound?: { audioUrl: string } | null; playbackOffset?: number };
export function ClipNarrationAudio({ project, clip, disabled, onOpenStory, onStatusChange }: {
  project: Project; clip: Clip; disabled: boolean; onOpenStory: () => void;
  onStatusChange: (state: "checking" | "ready" | "changed") => void;
}) {
  const [playback, setPlayback] = useState<Playback | null>(null), [error, setError] = useState("");
  const [playing, setPlaying] = useState(false), [retry, setRetry] = useState(0);
  const player = useRef<HTMLAudioElement>(null);
  const local = narrationAudioState(project, clip);
  const changed = local !== "ready" || playback?.state === "changed" || playback?.state === "missing";
  const unavailable = playback?.state === "unavailable";
  const checking = !playback && !error;
  useEffect(() => { onStatusChange(checking ? "checking" : changed || unavailable || error ? "changed" : "ready"); }, [checking, changed, unavailable, error, onStatusChange]);
  useEffect(() => {
    let active = true;
    async function load() {
      const token = (await supabase?.auth.getSession())?.data.session?.access_token;
      if (!token) return;
      const response = await fetch(`/api/narration/clips/${clip.id}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const body = await response.json(); if (!response.ok) throw new Error(body.error ?? "Narration playback is unavailable.");
      if (active) { setPlayback(body); setError(""); }
    }
    void load().catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Narration playback is unavailable."); });
    return () => { active = false; };
  }, [clip.id, clip.revision, clip.narratorVoice?.audio?.soundId, project.defaultNarratorVoice?.elevenVoiceId, retry]);
  // The audio element mounts after the API response, so capture it when its
  // source exists rather than during the initial loading effect.
  useEffect(() => {
    const element = player.current;
    return () => { element?.pause(); };
  }, [playback?.sound?.audioUrl]);
  const audio = playback?.audio ?? clip.narratorVoice?.audio;
  async function play() {
    const element = player.current;
    if (!element || !audio) return;
    if (!element.paused) { element.pause(); return; }
    if (playback?.playbackOffset !== 0) { setError("Refresh this clip to load its bounded narration preview."); return; }
    if (element.ended) element.currentTime = 0;
    try { await element.play(); } catch { setError("Narration playback could not start. Try again."); }
  }
  return <section className={`clip-narration-audio${changed ? " needs-update" : ""}`} aria-label="Clip narration">
    <div className="clip-narration-heading"><div><strong>Narration</strong><span>{project.defaultNarratorVoice?.name} · AI voice-over</span></div>
      <span className="badge" role="status" aria-busy={checking}>{checking && <LoaderCircle size={12} className="spin" aria-hidden="true" />}{checking ? "Checking narration" : unavailable ? "Narration unavailable" : changed ? "Narration changed" : "Narration ready"}</span></div>
    <>
      {unavailable && <p className="small muted">Your saved narration could not be verified. Retry the check before generating video; this does not purchase audio.</p>}
      {changed && <p className="small muted">Your spoken words or voice changed. Go to Story and recreate the clip plan + narration before generating video.</p>}
      {/* Hold the player's space during the check so the clip below doesn't jump when it appears. */}
      {checking && audio && <div className="clip-narration-player is-checking" aria-hidden="true">
        <button className="narration-play" type="button" disabled tabIndex={-1}><Play size={18} /></button>
        <span>Prepared narration</span><span>{audio.duration.toFixed(1)}s</span>
      </div>}
      {playback?.sound?.audioUrl && audio && <div className="clip-narration-player">
        <button className="narration-play" type="button" onClick={() => void play()} aria-label={playing ? "Pause narration" : changed ? "Play previous narration" : "Play narration"}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
        <span>{changed ? "Previous audio" : "Prepared narration"}</span><span>{audio.duration.toFixed(1)}s</span>
        <audio ref={player} src={playback.sound.audioUrl} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      </div>}
    </>
    {error && <p className="warning" role="alert"><LinkedMessage text={error} /></p>}
    {unavailable && <button type="button" className="button secondary" disabled={disabled} onClick={() => { setPlayback(null); setError(""); setRetry(value => value + 1); }}>Retry narration check</button>}
    {changed && <button type="button" className="button primary" onClick={onOpenStory}>Go to Story</button>}
    <p className="small muted">{unavailable ? "Your saved recording is preserved." : changed ? "Narration is prepared for the whole story, then placed into each clip automatically." : "Audio is placed automatically. Visual-only prompt edits reuse this narration."}</p>
  </section>;
}
