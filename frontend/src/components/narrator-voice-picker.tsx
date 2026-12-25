"use client";

import { voiceDisplayName } from "@/lib/voice-display";
import { useEffect, useState } from "react";
import { loadPlatformCatalog, type PlatformVoice } from "@/lib/account-requests";
import { supabase } from "@/lib/supabase";
import type { NarratorVoice } from "@/lib/narration";

type PersonalVoice = { id: string; name: string; status: string; runpod_job_id?: string };
export function NarratorVoicePicker({ value, inherited, onChange, disabled = false, label = "Narrator voice", allowInherit = false, compact = false }: {
  value?: NarratorVoice | null;
  inherited?: NarratorVoice | null;
  onChange: (voice: NarratorVoice | null) => void;
  disabled?: boolean;
  label?: string;
  allowInherit?: boolean;
  compact?: boolean;
}) {
  const [platform, setPlatform] = useState<PlatformVoice[]>([]);
  const [personal, setPersonal] = useState<PersonalVoice[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState<{ endpoint: string; url?: string; error?: string } | null>(null);
  const selected = value ?? inherited;
  useEffect(() => {
    let active = true;
    async function load() {
      const session = await supabase?.auth.getSession();
      const access = session?.data.session?.access_token;
      if (!access || !session?.data.session) return;
      const [catalog, response] = await Promise.all([
        loadPlatformCatalog(session.data.session.user.id, access),
        fetch("/api/user-voices", { headers: { Authorization: `Bearer ${access}` }, cache: "no-store" }),
      ]);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Your voices could not be loaded.");
      if (active) { setPlatform(catalog); setPersonal((body.voices ?? []).filter((v: PersonalVoice) => v.status === "ready" && !v.runpod_job_id?.startsWith("elevenlabs:"))); }
    }
    void load().catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Voices unavailable."); });
    return () => { active = false; };
  }, []);
  async function upload(file?: File) {
    if (!file) return;
    setBusy(true); setError("");
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error("Choose a short voice sample up to 4 MB.");
      const access = (await supabase?.auth.getSession())?.data.session?.access_token;
      if (!access) throw new Error("Sign in to upload a voice.");
      const form = new FormData();
      form.set("kind", "voice"); form.set("referenceId", crypto.randomUUID()); form.set("file", file);
      const response = await fetch("/api/reference-media", { method: "POST", headers: { Authorization: `Bearer ${access}` }, body: form });
      const body = await response.json();
      if (!response.ok || !body.path) throw new Error(body.error ?? "Voice upload failed.");
      onChange({ source: "upload", path: body.path, name: file.name });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Voice upload failed."); }
    finally { setBusy(false); }
  }
  const sampleEndpoint = !selected || selected.source === "generated" ? null
    : selected.source === "upload" ? `/api/reference-media?path=${encodeURIComponent(selected.path ?? "")}`
    : `/api/${selected.source === "personal" ? "user-voices" : "platform-voices"}/${selected.id}`;
  useEffect(() => {
    if (!sampleEndpoint) return;
    const controller = new AbortController();
    const endpoint = sampleEndpoint;
    void (async () => {
      try {
        const access = (await supabase?.auth.getSession())?.data.session?.access_token;
        if (!access) throw new Error("Sign in to preview a voice.");
        const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${access}` }, cache: "no-store", signal: controller.signal });
        const body = await response.json();
        const url = body.audioUrl ?? body.url;
        if (!response.ok || !url) throw new Error(body.error ?? "Voice preview unavailable.");
        if (!controller.signal.aborted) setSample({ endpoint, url });
      } catch (reason) {
        if (!controller.signal.aborted) setSample({ endpoint, error: reason instanceof Error ? reason.message : "Voice preview unavailable." });
      }
    })();
    return () => controller.abort();
  }, [sampleEndpoint]);
  const currentSample = sample?.endpoint === sampleEndpoint ? sample : null;
  const choice = !value ? (allowInherit ? "inherit" : "generated") : value.source === "upload" ? "upload" : value.source === "generated" ? "generated" : `${value.source}:${value.id}`;
  return <div className="narrator-voice-picker">
    <label className="field">{label}
      <select aria-label={label} disabled={disabled || busy} value={choice} onChange={event => {
        const key = event.target.value;
        if (key === "inherit") onChange(null);
        else if (key === "generated") onChange({ source: "generated", name: "Generated narrator" });
        else {
          const [source, id] = key.split(":");
          const voice = (source === "platform" ? platform : personal).find(v => v.id === id);
          if (voice) onChange({ source: source as "platform" | "personal", id, name: voice.name });
        }
      }}>
        {allowInherit && <option value="inherit">Use project voice ({voiceDisplayName(inherited?.name ?? "Generated narrator")})</option>}
        <option value="generated">Generated narrator</option>
        {value?.source === "upload" && <option value="upload">{value.name}</option>}
        {value?.id && ![...platform, ...personal].some(v => v.id === value.id) && <option value={choice}>{value.source === "upload" ? value.name : voiceDisplayName(value.name)}</option>}
        <optgroup label="Your saved voices">{personal.map(v => <option key={v.id} value={`personal:${v.id}`}>{voiceDisplayName(v.name)}</option>)}</optgroup>
        <optgroup label="Platform voices">{platform.map(v => <option key={v.id} value={`platform:${v.id}`}>{voiceDisplayName(v.name)}</option>)}</optgroup>
      </select>
    </label>
    {!compact && <div className="narrator-voice-actions">
      <label className="button secondary">{busy ? "Working…" : "Upload voice sample"}<input type="file" accept="audio/wav,audio/x-wav,audio/mpeg,audio/mp4,audio/ogg,audio/flac" disabled={disabled || busy} onChange={e => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
    </div>}
    {!compact && <p className="small muted">Voice samples guide the off-screen narrator, independently of image references. Use a clear 3–10 second sample you have permission to use.</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {currentSample?.error && <p role="status" className="small muted">{currentSample.error}</p>}
    {currentSample?.url && <audio key={sampleEndpoint} src={currentSample.url} controls preload="none" aria-label="Narrator voice sample preview" />}
  </div>;
}
