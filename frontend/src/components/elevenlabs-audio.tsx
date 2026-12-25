"use client";
import { LinkedMessage } from "@/components/linked-message";
import { voiceDesignBlocker } from "@/lib/voice-design-form";
import { useEffect, useRef, useState } from "react";
import { trackEvent } from "@/lib/mixpanel";
import { LoaderCircle, WandSparkles } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { BackgroundSound } from "./background-sounds";

type Options = { configured: boolean; voices?: { id: string; name: string }[]; models?: string[]; platformVoices?: { id: string; name: string; description: string; elevenVoiceId?: string }[];
  subscription?: { tier: string; used: number; limit: number; voiceLimit: number; voiceSlotsUsed?: number; instantCloning: boolean } };
let cached: { owner: string; until: number; value: Options } | undefined;
let pending: { owner: string; promise: Promise<Options | null> } | undefined;
async function token() { const s = (await supabase?.auth.getSession())?.data.session; if (!s) throw new Error("Sign in to use ElevenLabs."); return s; }
export async function elevenClientRequest(path: string, body: unknown) {
  const session = await token();
  const response = await fetch(path, { method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }) }, body: body instanceof FormData ? body : JSON.stringify(body) });
  const result = await response.json(); if (!response.ok) throw new Error(result.error ?? "The audio request could not finish.");
  cached = undefined; window.dispatchEvent(new Event("weavemotion:elevenlabs-changed")); return result;
}
async function options() {
  const session = await token(), owner = session.user.id;
  if (cached?.owner === owner && cached.until > Date.now()) return cached.value;
  if (pending?.owner === owner) return pending.promise;
  const promise = (async () => {
    const response = await fetch("/api/elevenlabs", { headers: { Authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
    if (response.status === 403) return null;
    const result = await response.json(); if (!response.ok) throw new Error(result.error ?? "ElevenLabs could not load.");
    cached = { owner, until: Date.now() + 30000, value: result }; return result as Options;
  })();
  pending = { owner, promise }; try { return await promise; } finally { if (pending?.promise === promise) pending = undefined; }
}
export function useElevenLabs() {
  const [value, setValue] = useState<Options | null>(null), [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const refresh = () => { void options().then(value => { if (active) { setValue(value); setError(""); } }).catch(error => { if (active) setError(error instanceof Error ? error.message : "ElevenLabs unavailable."); }); };
    refresh(); window.addEventListener("weavemotion:elevenlabs-changed", refresh);
    return () => { active = false; window.removeEventListener("weavemotion:elevenlabs-changed", refresh); };
  }, []);
  return { value, error };
}
function Availability({ value }: { value: Options }) { return !value.configured ? <p role="status">Add ELEVENLABS_API_KEY to this deployment’s server environment to enable generation.</p> : <p className="small muted">Owner preview · {value.subscription?.tier} · {Math.max(0, (value.subscription?.limit ?? 0) - (value.subscription?.used ?? 0)).toLocaleString()} allowance remaining. Generation uses your ElevenLabs subscription.</p>; }

export function ElevenAudioGenerator({ kind, projectId, initialText = "", initialPlatformVoiceId = "", onSaved }: { kind: "music" | "narration"; projectId?: string; initialText?: string; initialPlatformVoiceId?: string; onSaved?: (sound: BackgroundSound) => void }) {
  const { value, error: loadingError } = useElevenLabs();
  const [name, setName] = useState(kind === "music" ? "" : "Story narration"), [text, setText] = useState(initialText), [seconds, setSeconds] = useState(30), [voice, setVoice] = useState(""), [model, setModel] = useState("eleven_v4"), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [saved, setSaved] = useState<BackgroundSound | null>(null), [reused, setReused] = useState(false);
  const [platformId, setPlatformId] = useState(initialPlatformVoiceId);
  const [platformDesign, setPlatformDesign] = useState<{id: string; candidates: {index: number; audioUrl: string}[]} | null>(null);
  const [voiceMessage, setVoiceMessage] = useState("");
  const [autoEmotions, setAutoEmotions] = useState(true), [stability, setStability] = useState(0.5), [similarity, setSimilarity] = useState(0.75);
  const prepared = useRef<string | null>(null);
  async function prepareDelivery() {
    if (prepared.current === text || /\[[^\]]+\]/.test(text)) return text;
    const result = await elevenClientRequest("/api/elevenlabs/narration-prompt", { projectId, text });
    setText(result.text); prepared.current = result.text;
    return result.text as string;
  }

  if (!value) return loadingError ? <p className="small muted" role="status">{loadingError}</p> : null;
  const platformVoice = value.platformVoices?.find(item => item.id === platformId);
  const selectedVoice = platformId ? platformVoice?.elevenVoiceId || "" : voice || value.voices?.[0]?.id || "";
  const estimate = kind === "music" ? Math.ceil(seconds / 60 * 900) : Math.ceil(text.length * (model.includes("turbo") || model.includes("flash") ? 0.5 : 1));
  async function generate() {
    setBusy(true); setError("");
    try {
      const spokenText = kind === "narration" && autoEmotions ? await prepareDelivery() : text;
      const result = await elevenClientRequest("/api/elevenlabs/audio", kind === "music" ? { kind, name, prompt: text, seconds, confirmed } : { kind, name, text: spokenText, voiceId: selectedVoice, model, stability, similarity, projectId, confirmed });
      setSaved(result.sound); setReused(Boolean(result.reused));
      trackEvent("audio_generated", {
        audio_kind: kind,
        reused: Boolean(result.reused),
        ...(kind === "music" ? { requested_duration_seconds: seconds } : { model }),
      });
      onSaved?.(result.sound);
    } catch (error) { setError(error instanceof Error ? error.message : "Audio generation failed."); }
    finally { setBusy(false); }
  }
  async function createPlatformVersion(candidate?: number) {
    setBusy(true); setError(""); setVoiceMessage("");
    try {
      const result = await elevenClientRequest("/api/elevenlabs/voices", candidate === undefined
        ? { action: "platform-design", platformVoiceId: platformId, confirmed }
        : { action: "save", id: platformDesign?.id, candidate });
      if (result.voice.status === "ready") { setPlatformDesign(null); setVoiceMessage("ElevenLabs version saved. Future narration reuses this voice ID."); }
      else { setPlatformDesign({ id: result.voice.id, candidates: result.candidates }); setVoiceMessage("These versions were designed from the platform description. Listen and save one; saving uses a voice slot."); }
    } catch (error) { setError(error instanceof Error ? error.message : "The platform voice version could not be created."); }
    finally { setBusy(false); }
  }
  return <div className="eleven-panel"><div className="eleven-panel-heading"><WandSparkles size={17} />{kind === "music" ? "Generate music with ElevenLabs" : "Optional ElevenLabs narration"}</div><div className="eleven-fields">
    <Availability value={value} />
    <label>{kind === "music" ? "Track name" : "Narration name"}<input aria-label={kind === "music" ? "Track name" : "Narration name"} maxLength={100} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
    <label>{kind === "music" ? "Describe the music" : "Words to read aloud"}<textarea aria-label={kind === "music" ? "Describe the music" : "Words to read aloud"} rows={4} maxLength={kind === "music" ? 2000 : 5000} value={text} disabled={busy} onChange={e => setText(e.target.value)} placeholder={kind === "music" ? "Soft piano, slow tempo, a hopeful ending…" : "Only the words the narrator should say…"} /></label>
    {kind === "music" ? <label>Length (seconds)<input aria-label="Length (seconds)" type="number" min={3} max={120} value={seconds} disabled={busy} onChange={e => setSeconds(Number(e.target.value))} /><span className="small muted">Instrumental · 3–120 seconds. Saved tracks can be reused across projects.</span></label> : <>
      <label>Voice source<select aria-label="Voice source" value={platformId} disabled={busy} onChange={e => { setPlatformId(e.target.value); setPlatformDesign(null); setVoiceMessage(""); }}><option value="">Choose from ElevenLabs voices</option>{value.platformVoices?.map(item => <option key={item.id} value={item.id}>Platform: {item.name}</option>)}</select></label>
      {platformVoice && <div><p className="small muted">{platformVoice.description}</p><p className="small muted">{platformVoice.elevenVoiceId ? "Saved ElevenLabs version · reused for future narration." : "Create an ElevenLabs version from this description once, then reuse its saved ID. It will sound similar; it is not an exact clone. Preview generation spends allowance and saving uses one voice slot."}</p>
        {!platformVoice.elevenVoiceId && <button type="button" className="button secondary" disabled={busy || !confirmed || !value.configured} onClick={() => void createPlatformVersion()}>Create ElevenLabs version</button>}
      </div>}
      {platformDesign && <div className="eleven-candidates">{platformDesign.candidates.map(candidate => <div key={candidate.index}><audio controls preload="none" src={candidate.audioUrl} aria-label={`Platform voice preview ${candidate.index + 1}`} /><button type="button" className="button secondary" disabled={busy} onClick={() => void createPlatformVersion(candidate.index)}>Use version {candidate.index + 1}</button></div>)}</div>}
      {voiceMessage && <p role="status">{voiceMessage}</p>}
      {!platformId && <label>ElevenLabs voice<select aria-label="ElevenLabs voice" value={selectedVoice} disabled={busy} onChange={e => setVoice(e.target.value)}>{value.voices?.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>}
      <label>Speech model<select aria-label="Speech model" value={model} disabled={busy} onChange={e => setModel(e.target.value)}>{value.models?.map(m => <option key={m} value={m}>{m === "eleven_v4" ? "Eleven v4" : m === "eleven_v4_turbo" ? "Eleven v4 Turbo" : m}</option>)}</select></label>

      <label className="eleven-consent"><input type="checkbox" checked={autoEmotions} disabled={busy} onChange={e => setAutoEmotions(e.target.checked)} />Add emotion cues from the story with the Director.</label>
      <p className="small muted">Eleven v4 uses cues such as [measured] or [lower, thoughtful]. The Director inserts cues without rewriting your spoken words. Existing cues are preserved. No SSML, Style or Speed settings are sent.</p>
      <button type="button" className="button secondary" disabled={busy || !text.trim() || !projectId} onClick={() => { setBusy(true); setError(""); void prepareDelivery().catch(error => setError(error instanceof Error ? error.message : "Delivery preparation failed.")).finally(() => setBusy(false)); }}>Preview emotion cues</button>
      <label>Stability · {Math.round(stability * 100)}%<input type="range" min={0} max={1} step={0.05} value={stability} disabled={busy} onChange={e => setStability(Number(e.target.value))} /><span className="small muted">Lower values allow more expressive variation; higher values keep delivery steadier.</span></label>
      <label>Similarity · {Math.round(similarity * 100)}%<input type="range" min={0} max={1} step={0.05} value={similarity} disabled={busy} onChange={e => setSimilarity(Number(e.target.value))} /></label>
      <p className="small muted">Up to 5,000 spoken characters per track. Generate once for this story. In Edit video → Sounds, reuse this track and set each clip’s audio start and duration. A narration placement mutes the entire original soundtrack for that clip, including ambience and music. It does not change the clip plan or word timing automatically.</p>
    </>}
    <p className="small muted">Estimated {estimate.toLocaleString()} ElevenLabs credits{kind === "narration" ? ` · ${text.length} characters` : ""}. Actual billing depends on model, voice and account rates.</p>
    <label className="eleven-consent"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />Use my ElevenLabs allowance for this generation.</label>
    <button type="button" className="button primary" disabled={busy || !value.configured || !confirmed || !name.trim() || text.length > (kind === "music" ? 2000 : 5000) || text.trim().length < (kind === "music" ? 10 : 1) || (kind === "narration" && (!projectId || !selectedVoice)) || (kind === "music" && (!Number.isInteger(seconds) || seconds < 3 || seconds > 120))} onClick={() => void generate()}>{busy ? <LoaderCircle size={16} className="spin" /> : <WandSparkles size={16} />}{busy ? "Generating audio…" : kind === "music" ? "Generate and save music" : "Generate and save narration"}</button>
    {error && <p className="form-error" role="alert"><LinkedMessage text={error} /></p>}
    {saved && <div role="status"><p>{reused ? "Reused saved audio. No new generation." : "Audio saved. Reusing it does not spend more ElevenLabs credits."}</p><audio controls preload="none" src={saved.audioUrl} aria-label={`Preview ${saved.name}`} /></div>}
  </div></div>;
}

export function ElevenVoiceDesigner({ onSaved }: { onSaved: () => void }) {
  const { value, error: loadingError } = useElevenLabs();
  const [name, setName] = useState(""), [description, setDescription] = useState(""), [text, setText] = useState("Every story begins with a choice. Take a breath, trust your instincts, and let the next moment reveal itself."), [consent, setConsent] = useState(false), [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState(""), [design, setDesign] = useState<{id: string; candidates: {index: number; audioUrl: string}[]} | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const resume = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (!id) return;
      setBusy(true); setError("");
      void elevenClientRequest("/api/elevenlabs/voices", { action: "load", id }).then(result => {
        setName(result.voice.name); setDescription(result.voice.voice_description); setText(result.voice.sample_text);
        setDesign({ id: result.voice.id, candidates: result.candidates });
        if (panel.current) { panel.current.scrollIntoView({ block: "start", behavior: "smooth" }); }
      }).catch(error => setError(error instanceof Error ? error.message : "Saved previews unavailable.")).finally(() => setBusy(false));
    };
    window.addEventListener("weavemotion:resume-eleven-voice", resume);
    return () => window.removeEventListener("weavemotion:resume-eleven-voice", resume);
  }, []);
  if (!value) return loadingError ? <p className="small muted" role="status">{loadingError}</p> : null;
  async function action(kind: "design" | "clone" | "save", candidate = 0) {
    setBusy(true); setError(""); setMessage("");
    try {
      let body: unknown;
      if (kind === "clone") { const form = new FormData(); form.set("name", name); form.set("consent", String(consent)); if (file) form.set("file", file); body = form; }
      else body = kind === "save" ? { action: "save", id: design?.id, candidate } : { action: "design", name, description, text, confirmed: consent };
      const result = await elevenClientRequest("/api/elevenlabs/voices", body);
      if (kind === "design" && result.voice.status !== "ready") { setDesign({ id: result.voice.id, candidates: result.candidates }); setMessage("Listen to the previews, then save one voice. Saving uses one ElevenLabs voice slot."); }
      else { setDesign(null); setMessage(result.voice.error_message || "Voice saved in your private Voices library. Its sample can also guide MiniMax narration."); onSaved(); }
    } catch (error) { setError(error instanceof Error ? error.message : "Voice creation failed."); }
    finally { setBusy(false); }
  }
  const designBlocker = voiceDesignBlocker({ configured: !!value.configured, consent, name, description, text });
  return <div ref={panel} className="eleven-panel"><div className="eleven-fields">
    {!value.configured ? <Availability value={value} /> : <p className="small muted">{Math.max(0, (value.subscription?.limit ?? 0) - (value.subscription?.used ?? 0)).toLocaleString()} credits left{value.subscription?.voiceSlotsUsed !== undefined ? ` · ${value.subscription.voiceSlotsUsed} of ${value.subscription.voiceLimit} voice slots used` : ` · ${value.subscription?.voiceLimit} voice slots`}</p>}
    <label>Voice name<input aria-label="Voice name" maxLength={80} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
    <label className="eleven-consent"><input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} />I approve the charge and have permission to use any recording I upload.</label>
    <div className="eleven-voice-columns">
      <section className="eleven-voice-column" aria-label="Design a voice from a description">
    <strong>Design a voice from a description</strong>
    <label>Voice description<textarea aria-label="Voice description" minLength={20} maxLength={1000} value={description} disabled={busy} onChange={e => setDescription(e.target.value)} placeholder="A warm, gentle narrator with a Nigerian English accent…" /></label>
    <label>Preview script<textarea aria-label="Preview script" minLength={100} maxLength={1000} value={text} disabled={busy} onChange={e => setText(e.target.value)} /></label>
    <p className="small muted">About {text.length} credits for three previews. Repeating a design is free.</p>
    {!busy && designBlocker && <p className="small muted" role="status">{designBlocker}</p>}
    <button type="button" className="button primary" disabled={busy || !!designBlocker} onClick={() => void action("design")}>{busy && <LoaderCircle size={16} className="spin" />}Generate voice previews</button>
    {design && <div className="eleven-candidates">{design.candidates.map(candidate => <div key={candidate.index}><audio controls preload="none" src={candidate.audioUrl} aria-label={`Voice preview ${candidate.index + 1}`} /><button type="button" className="button secondary" disabled={busy} onClick={() => void action("save", candidate.index)}>Save voice {candidate.index + 1}</button></div>)}</div>}
      </section>
      <section className="eleven-voice-column" aria-label="Clone a reference recording">
    <strong>Or clone a reference recording</strong>    <label>Voice recording<input type="file" accept="audio/*" disabled={busy} onChange={e => setFile(e.target.files?.[0] ?? null)} /><span className="small muted">Up to 4 MB. 1–2 minutes of clear speech works best.</span></label>
    <button type="button" className="button secondary" disabled={busy || !value.configured || !value.subscription?.instantCloning || !file || !consent || !name.trim()} onClick={() => void action("clone")}>Clone and save voice</button>
      </section>
    </div>
    {message && <p role="status">{message}</p>}{error && <p className="form-error" role="alert"><LinkedMessage text={error} /></p>}
  </div></div>;
}
