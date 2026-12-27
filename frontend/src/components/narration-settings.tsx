"use client";
import { voiceDisplayName } from "@/lib/voice-display";
import { useEffect, useState } from "react";
import type { NarratorVoice } from "@/lib/narration";
import { supabase } from "@/lib/supabase";
import { NarratorVoicePicker } from "./narrator-voice-picker";
import { ELEVEN_UNAVAILABLE } from "@/lib/narration-workflow";
import { elevenEngineSuffix, nextCatalogueDelay } from "@/lib/catalogue-retry";

type Catalogue = {
  available: boolean;
  voices: {
    id: string;
    name: string;
    previewUrl?: string;
    platformVoiceId?: string;
    internalVoiceId?: string;
  }[];
  message?: string | null;
};
export function NarrationSettings({
  value,
  onChange,
  progress,
  disabled = false,
}: {
  value?: NarratorVoice | null;
  onChange: (voice: NarratorVoice | null) => void;
  progress?: { done: number; total: number } | null;
  disabled?: boolean;
}) {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  useEffect(() => {
    let active = true;
    let failures = 0;
    let timer: number | undefined;
    const schedule = (available: boolean) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), nextCatalogueDelay(failures, available));
    };
    async function load() {
      if (document.hidden) { schedule(false); return; }
      try {
        const token = (await supabase?.auth.getSession())?.data.session
          ?.access_token;
        // Sign-in can still be restoring right after the page opens.
        if (!token) { failures++; if (active) schedule(false); return; }
        const response = await fetch("/api/narration/catalog", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const next: Catalogue = await response.json();
        if (!active) return;
        failures = next.available ? 0 : failures + 1;
        setCatalogue(next);
        schedule(next.available);
      } catch {
        if (!active) return;
        failures++;
        // Keep a list that already worked; only a first load shows unavailable.
        setCatalogue(previous => previous?.available ? previous : {
          available: false,
          voices: [],
          message: ELEVEN_UNAVAILABLE,
        });
        schedule(false);
      }
    }
    const visible = () => { if (!document.hidden) void load(); };
    void load();
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  const eleven = value?.engine === "elevenlabs";
  const selected = catalogue?.voices.find(
    (voice) => voice.id === value?.elevenVoiceId,
  );
  return (
    <section className="narration-settings" aria-label="Narration settings">
      {progress && (
        <p className="small muted" role="status" aria-live="polite">
          Updating narration audio… {progress.done}/{progress.total} clips
        </p>
      )}
      <label className="field">
        Narration engine
        <select
          aria-label="Narration engine"
          value={eleven ? "elevenlabs" : "native"}
          disabled={disabled}
          onChange={(event) => {
            if (event.target.value === "native")
              onChange({
                source: "generated",
                name: "Generated narrator",
                engine: "native",
              });
            else {
              const voice =
                catalogue?.voices.find(
                  (voice) =>
                    (value?.source === "platform" &&
                      voice.platformVoiceId === value.id) ||
                    (value?.source === "personal" && voice.internalVoiceId === value.id) ||
                    voiceDisplayName(value?.name ?? "").toLowerCase() ===
                      voiceDisplayName(voice.name).toLowerCase(),
                ) ??
                catalogue?.voices.find((voice) => !voice.platformVoiceId && !voice.internalVoiceId) ??
                catalogue?.voices[0];
              if (voice)
                onChange({
                  source: voice.internalVoiceId ? "personal" : voice.platformVoiceId ? "platform" : "generated",
                  id: voice.internalVoiceId ?? voice.platformVoiceId,
                  name: voice.name,
                  engine: "elevenlabs",
                  elevenVoiceId: voice.id,
                });
            }
          }}
        >
          <option value="native">Standard</option>
          <option value="elevenlabs" disabled={!catalogue?.available}>
            AI voice-over
            {elevenEngineSuffix(catalogue)}
          </option>
        </select>
      </label>
      {eleven ? (
        <>
          <label className="field">
            Narrator voice
            <select
              aria-label="Narrator voice"
              value={value?.elevenVoiceId ?? ""}
              disabled={disabled || !catalogue?.voices.length}
              onChange={(event) => {
                const voice = catalogue?.voices.find(
                  (voice) => voice.id === event.target.value,
                );
                if (voice)
                  onChange({
                    source: voice.internalVoiceId ? "personal" : voice.platformVoiceId ? "platform" : "generated",
                    id: voice.internalVoiceId ?? voice.platformVoiceId,
                    name: voice.name,
                    engine: "elevenlabs",
                    elevenVoiceId: voice.id,
                  });
              }}
            >
              {value?.elevenVoiceId && !selected && (
                <option value={value.elevenVoiceId}>
                  {voiceDisplayName(value.name)}
                </option>
              )}
              {catalogue?.voices.some((voice) => voice.platformVoiceId) && (
                <optgroup label="Platform voices">
                  {catalogue.voices
                    .filter((voice) => voice.platformVoiceId)
                    .map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voiceDisplayName(voice.name)}
                      </option>
                    ))}
                </optgroup>
              )}
              {catalogue?.voices.some(voice => voice.internalVoiceId) && (
                <optgroup label="Your saved voices">
                  {catalogue.voices.filter(voice => voice.internalVoiceId).map(voice => (
                    <option key={voice.id} value={voice.id}>{voiceDisplayName(voice.name)}</option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Narrator voices">
                {catalogue?.voices
                  .filter((voice) => !voice.platformVoiceId && !voice.internalVoiceId)
                  .map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voiceDisplayName(voice.name)}
                    </option>
                  ))}
              </optgroup>
            </select>
          </label>
          {selected?.previewUrl && (
            <audio
              controls
              preload="none"
              src={selected.previewUrl}
              aria-label="Saved narrator sample"
            />
          )}
          <p className="small muted">
            Your clip plan includes prepared narration. Listen on each clip,
            then generate its video.
          </p>
        </>
      ) : (
        <NarratorVoicePicker
          compact
          label="Narrator voice"
          value={value}
          onChange={onChange}
          disabled={disabled}
        />
      )}
      {!eleven && (!value || value.source === "generated") && (
        <p className="small muted">
          Generated narrator is not a fixed voice identity and can vary between
          clips. Choose a platform/saved voice reference or AI voice-over for more
          consistent narration.
        </p>
      )}
      {catalogue && !catalogue.available && (
        <p className="small muted" role="status">
          {ELEVEN_UNAVAILABLE} Saved narration can still be played and used.
        </p>
      )}
    </section>
  );
}
