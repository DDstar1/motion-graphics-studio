"use client";

import { LinkedMessage } from "@/components/linked-message";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { trackEvent } from "@/lib/mixpanel";
import { LoaderCircle, Music2, Pencil, RefreshCw, Search, Trash2, Upload, X, Plus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { ElevenAudioGenerator } from "./elevenlabs-audio";
import { uploadSoundBytes } from "@/lib/sound-upload";
import s from "./sounds.module.css";

export type BackgroundSound = { id: string; name: string; duration: number; byteSize: number; audioUrl: string; kind?: "music" | "narration" | "dialogue"; projectId?: string; clipId?: string; start?: number; end?: number };
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

async function soundToken() {
  const session = await supabase?.auth.getSession();
  const token = session?.data.session?.access_token;
  if (!token) throw new Error("Sign in to manage your background sounds.");
  return token;
}

type SoundCatalog = {
  sounds: BackgroundSound[];
  clipAudio?: { sourcePath: string; status: string | null; edit: Record<string, unknown> | null };
};

export async function loadSoundCatalog(signal?: AbortSignal, projectId?: string, clipId?: string): Promise<SoundCatalog> {
  const query = new URLSearchParams({ ...(projectId ? { projectId } : {}), ...(clipId ? { clipId } : {}) });
  const response = await fetch(`/api/background-sounds?${query}`, {
    headers: { Authorization: `Bearer ${await soundToken()}` }, cache: "no-store", signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Your background sounds are unavailable.");
  return { sounds: result.sounds ?? [], clipAudio: result.clipAudio };
}

export async function loadBackgroundSounds(signal?: AbortSignal): Promise<BackgroundSound[]> {
  return (await loadSoundCatalog(signal)).sounds;
}

function soundTime(value: number) {
  const seconds = Math.max(0, Math.round(value));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function BackgroundSounds() {
  const [sounds, setSounds] = useState<BackgroundSound[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploadStage, setUploadStage] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [search, setSearch] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [createTab, setCreateTab] = useState<"upload" | "elevenlabs">("upload");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const playing = useRef<HTMLAudioElement | null>(null);
  const uploadRequest = useRef<AbortController | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try { setSounds(await loadBackgroundSounds(signal)); }
    catch (failure) {
      if (!(failure instanceof DOMException && failure.name === "AbortError"))
        setError(failure instanceof Error ? failure.message : "Your background sounds are unavailable.");
    } finally { if (!signal?.aborted) setLoading(false); }
  }, []);

  useEffect(() => {
    const request = new AbortController();
    queueMicrotask(() => { if (!request.signal.aborted) void refresh(request.signal); });
    return () => { request.abort(); uploadRequest.current?.abort(); playing.current?.pause(); };
  }, [refresh]);

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file) { setError("Choose an audio file to upload."); return; }
    if (!file.size || file.size > MAX_UPLOAD_BYTES) { setError("Choose an audio file up to 25 MB."); return; }
    const request = new AbortController();
    let pendingId: string | undefined;
    let uploadToken: string | undefined;
    uploadRequest.current = request;
    setBusy(true); setError(""); setMessage(""); setUploadProgress(null); setUploadStage("Preparing upload…");
    try {
      const token = await soundToken();
      uploadToken = token;
      const response = await fetch("/api/background-sounds", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), filename: file.name, contentType: file.type || "application/octet-stream", byteSize: file.size }), signal: request.signal,
      });
      const pending = await response.json();
      if (!response.ok) throw new Error(pending.error ?? "The upload could not start.");
      pendingId = pending.soundId;
      setUploadStage("Uploading sound"); setUploadProgress(0);
      if (pending.uploadMode === "chunks") {
        const chunkSize = Number(pending.chunkSize);
        if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || chunkSize > 3 * 1024 * 1024)
          throw new Error("The audio upload could not be prepared. Please try again.");
        for (let index = 0, offset = 0; offset < file.size; index++, offset += chunkSize) {
          await uploadSoundBytes(`${pending.uploadUrl}?index=${index}`,
            { ...pending.headers, Authorization: `Bearer ${token}` },
            file.slice(offset, Math.min(file.size, offset + chunkSize)), request.signal,
            loaded => setUploadProgress(Math.min(99, Math.floor((offset + loaded) / file.size * 100))));
        }
      } else {
        await uploadSoundBytes(pending.uploadUrl, pending.headers ?? {}, file, request.signal,
          loaded => setUploadProgress(Math.min(99, Math.floor(loaded / file.size * 100))));
      }
      setUploadProgress(100); setUploadStage("Saving sound…");
      const completed = await fetch(`/api/background-sounds/${pending.soundId}/complete`, {
        method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: request.signal,
      });
      const result = await completed.json();
      if (!completed.ok) throw new Error(result.error ?? "The audio could not be prepared.");
      setSounds(previous => [result.sound, ...previous.filter(sound => sound.id !== result.sound.id)]);
      trackEvent("background_sound_uploaded", {
        upload_mode: pending.uploadMode,
        file_size_bytes: file.size,
      });
      setName(""); setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setMessage("Sound added. Open a generated clip's video editor to place it in your video.");
      setShowCreate(false);
    } catch (failure) {
      if (pendingId && uploadToken) void fetch(`/api/background-sounds/${pendingId}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${uploadToken}` },
      }).catch(() => {});
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : "The upload failed. Please try again.");
    } finally {
      if (!request.signal.aborted) { setBusy(false); setUploadStage(""); setUploadProgress(null); }
      if (uploadRequest.current === request) uploadRequest.current = null;
    }
  }

  async function rename(sound: BackgroundSound) {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/background-sounds/${sound.id}`, {
        method: "PATCH", headers: { Authorization: `Bearer ${await soundToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "The sound could not be renamed.");
      setSounds(previous => previous.map(item => item.id === sound.id ? { ...item, name: newName.trim() } : item));
      setRenaming(null); setMessage("Sound renamed.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The sound could not be renamed."); }
    finally { setBusy(false); }
  }

  async function remove(sound: BackgroundSound) {
    if (!window.confirm(`Delete "${sound.name}" from your sound library?`)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/background-sounds/${sound.id}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${await soundToken()}` },
      });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? "The sound could not be deleted."); }
      playing.current?.pause();
      setSounds(previous => previous.filter(item => item.id !== sound.id));
      setMessage("Sound deleted.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The sound could not be deleted."); }
    finally { setBusy(false); }
  }

  const visible = sounds.filter(sound => sound.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));

  function renderSoundCard(sound: BackgroundSound) {
    const isPlaying = playingId === sound.id;
    return (
      <article key={sound.id} className={`${s.card}${isPlaying ? ` ${s.cardPlaying}` : ""}`}>
        <div className={s.cardTop}>
          <span className={s.soundIcon}><Music2 size={18} /></span>
          <div className={s.cardName}>
            <span className={s.cardNameText}>{sound.name}</span>
            <span className={s.cardMeta}>
              {sound.kind === "narration" ? "Story narration · " : ""}
              {soundTime(sound.duration)} · {(sound.byteSize / 1024 / 1024).toFixed(1)} MB
            </span>
          </div>
          <div className={s.cardActions}>
            <button
              className={s.iconBtn}
              disabled={busy}
              onClick={() => { setRenaming(sound.id); setNewName(sound.name); }}
              aria-label={`Rename ${sound.name}`}
            >
              <Pencil size={15} />
            </button>
            <button
              className={`${s.iconBtn} ${s.iconBtnDanger}`}
              disabled={busy}
              onClick={() => void remove(sound)}
              aria-label={`Delete ${sound.name}`}
            >
              <Trash2 size={15} />
            </button>
          </div>
        </div>

        {renaming === sound.id && (
          <form className={s.renameForm} onSubmit={e => { e.preventDefault(); void rename(sound); }}>
            <input
              className={s.renameInput}
              autoFocus
              required
              maxLength={100}
              value={newName}
              disabled={busy}
              onChange={e => setNewName(e.target.value)}
            />
            <button className={s.renameBtn} disabled={busy}>Save</button>
            <button type="button" className={s.cancelBtn} disabled={busy} onClick={() => setRenaming(null)}>Cancel</button>
          </form>
        )}

        <div className={s.audioRow}>
          <audio
            controls
            preload="none"
            src={sound.audioUrl}
            aria-label={`Preview ${sound.name}`}
            onPlay={e => {
              if (playing.current !== e.currentTarget) playing.current?.pause();
              playing.current = e.currentTarget;
              setPlayingId(sound.id);
            }}
            onPause={() => { if (playingId === sound.id) setPlayingId(null); }}
            onEnded={() => { if (playingId === sound.id) setPlayingId(null); }}
            onError={() => setError("A sound preview could not load. Refresh the library and try again.")}
          />
        </div>
      </article>
    );
  }

  return (
    <section className={s.page} aria-label="Background sound library" aria-busy={busy}>
      {/* ── Creation sheet ── */}
      {showCreate && <div className={s.sheetOverlay} onClick={() => setShowCreate(false)} />}
      {showCreate ? (
        <div className={s.sheet}>
          <button className={s.sheetClose} onClick={() => setShowCreate(false)} aria-label="Close">
            <X size={16} />
          </button>
          <div className={s.creationTabs}>
            <button
              className={`${s.creationTab}${createTab === "upload" ? ` ${s.creationTabActive}` : ""}`}
              onClick={() => setCreateTab("upload")}
            >
              Upload
            </button>
            <button
              className={`${s.creationTab}${createTab === "elevenlabs" ? ` ${s.creationTabActive}` : ""}`}
              onClick={() => setCreateTab("elevenlabs")}
            >
              ElevenLabs
            </button>
          </div>

          {createTab === "upload" ? (
            <form className={s.uploadForm} onSubmit={e => void upload(e)}>
              <label className={s.uploadLabel}>
                Sound name
                <input
                  className={s.uploadInput}
                  required
                  maxLength={100}
                  value={name}
                  disabled={busy}
                  onChange={e => setName(e.target.value)}
                  placeholder="Gentle rain, evening piano…"
                />
              </label>
              <label className={s.uploadLabel}>
                Audio file
                <input
                  ref={fileInput}
                  className={s.uploadFileInput}
                  required
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm"
                  disabled={busy}
                  onChange={e => {
                    const next = e.target.files?.[0] ?? null;
                    setFile(next); setError("");
                    if (next && !name.trim()) setName(next.name.replace(/\.[^.]+$/, "").slice(0, 100));
                  }}
                />
                <span className={s.uploadHint}>Up to 25 MB and 10 minutes per sound.</span>
              </label>
              <button
                className={s.submitBtn}
                aria-label={uploadStage || "Upload sound"}
                disabled={busy || loading || sounds.length >= 100}
              >
                {busy && uploadStage ? <LoaderCircle size={17} className="spin" /> : <Upload size={17} />}
                <span role="status">
                  {uploadStage || "Upload sound"}
                  {uploadStage === "Uploading sound" && uploadProgress !== null ? ` · ${uploadProgress}%` : ""}
                </span>
                {uploadStage && <progress max={100} value={uploadProgress ?? undefined} aria-label="Sound upload progress" />}
              </button>
            </form>
          ) : (
            <ElevenAudioGenerator kind="music" onSaved={() => { void refresh(); setShowCreate(false); }} />
          )}
        </div>
      ) : (
        <button className={s.createBtn} onClick={() => setShowCreate(true)}>
          <Plus size={18} /> <span className={s.mobileOnly}>Add sound</span><span className={s.desktopOnly}>Add a new sound</span>
        </button>
      )}

      {/* ── Status messages ── */}
      {error && <p className={s.error} role="alert"><LinkedMessage text={error} /></p>}
      {message && <p className={s.message} role="status">{message}</p>}

      {/* ── Filter bar ── */}
      <div className={s.filters}>
        <div className={s.filtersRow}>
          <div className={s.filterInput}>
            <Search size={18} />
            <input
              aria-label="Search background sounds"
              type="search"
              value={search}
              placeholder="Search your sounds"
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <span className={s.countLabel}>{sounds.length} / 100</span>
          <button className={s.refreshBtn} disabled={loading || busy} onClick={() => { setError(""); void refresh(); }}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {/* ── Card grid ── */}
      {loading ? (
        <div className={s.loading} role="status">
          <LoaderCircle size={20} className="spin" /> Loading sounds…
        </div>
      ) : visible.length ? (
        <div className={s.cardGrid}>
          {visible.map(renderSoundCard)}
        </div>
      ) : (
        <div className={s.empty}>
          <Music2 size={26} />
          <strong>{search ? "No matching sounds." : "Your soundtrack starts here."}</strong>
          <p>{search ? "Try another name." : "Upload a sound above, then place it in a generated video with Edit video."}</p>
        </div>
      )}
    </section>
  );
}
