"use client";
import { LinkedMessage } from "@/components/linked-message";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, Check, Copy, Dice5, Info, LoaderCircle, Pause, Play, Plus, Search, SlidersHorizontal, Tags, Trash2, WandSparkles, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { loadPlatformCatalog, type PlatformVoice } from "@/lib/account-requests";
import { ElevenVoiceDesigner } from "./elevenlabs-audio";
import { Modal } from "./ui";
import s from "./voices.module.css";

type Voice = { id: string; name: string; voice_description: string; sample_text: string; seed: number; status: string; runpod_job_id?: string; error_message?: string | null };
const QUICK_TAGS = ["All", "Nigerian", "British", "Female", "Male", "Dramatic", "Calm"];

// Case-insensitive tag match. A compound tag such as "british-nigerian" also
// matches its parts ("british", "nigerian"), but whole segments only, so
// "male" never matches "female".
function voiceHasTag(tags: string[] | null | undefined, wanted: string) {
  const target = wanted.toLowerCase();
  return (tags ?? []).some(tag => {
    const value = tag.toLowerCase();
    return value === target || value.split(/[-_\s]+/).includes(target);
  });
}

function ElevenLabsLoader({ onSaved }: { onSaved: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [empty, setEmpty] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setEmpty(!el.hasChildNodes());
    check();
    const obs = new MutationObserver(check);
    obs.observe(el, { childList: true });
    return () => obs.disconnect();
  }, []);
  return (
    <>
      {empty && <p className={s.loading}><LoaderCircle size={20} className="spin" />Loading ElevenLabs…</p>}
      <div ref={ref}><ElevenVoiceDesigner onSaved={onSaved} /></div>
    </>
  );
}

async function auth() {
  const sess = await supabase?.auth.getSession();
  const t = sess?.data.session?.access_token;
  if (!t) throw new Error("Sign in to manage your voices.");
  return t;
}

export function UserVoices() {
  const [voices, setVoices] = useState<Voice[]>([]);
  const [platformVoices, setPlatformVoices] = useState<PlatformVoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingVoices, setLoadingVoices] = useState(true);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<Voice | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sample, setSample] = useState("Every story begins with a choice. Take a breath, trust your instincts, and let the next moment reveal itself.");
  const [seed, setSeed] = useState("729754692978412");
  const [playing, setPlaying] = useState("");
  const [loadingPreview, setLoadingPreview] = useState("");
  const [platformSearch, setPlatformSearch] = useState("");
  const [platformTag, setPlatformTag] = useState("");
  const [platformSort, setPlatformSort] = useState("newest");
  const [detailVoice, setDetailVoice] = useState<PlatformVoice | null>(null);
  const [openSection, setOpenSection] = useState<"personal" | "platform">("platform");
  const [showCreate, setShowCreate] = useState(false);
  const [copied, setCopied] = useState("");
  const [audioProgress, setAudioProgress] = useState(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const personalRequest = useRef<Promise<void> | null>(null);
  const previousStatuses = useRef<Map<string, string>>(new Map());
  const progressTimer = useRef<ReturnType<typeof setInterval>>(undefined);

  const load = useCallback(async () => {
    if (personalRequest.current) return personalRequest.current;
    const request = (async () => {
      try {
        const token = await auth();
        const r = await fetch("/api/user-voices", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        const b = await r.json();
        if (!r.ok) throw new Error(b.error);
        const next: Voice[] = b.voices ?? [];
        if (next.some(v => previousStatuses.current.has(v.id) && previousStatuses.current.get(v.id) !== v.status))
          window.dispatchEvent(new Event("weavemotion:wallet-changed"));
        previousStatuses.current = new Map(next.map(v => [v.id, v.status]));
        setVoices(next);
      } catch (e) { setError(e instanceof Error ? e.message : "Your voices are unavailable."); }
    })();
    personalRequest.current = request;
    try { await request; } finally { personalRequest.current = null; }
  }, []);

  const loadPlatform = useCallback(async (force = false) => {
    const session = await supabase?.auth.getSession();
    if (!session?.data.session) throw new Error("Sign in to manage your voices.");
    const current = session.data.session;
    setPlatformVoices(await loadPlatformCatalog(current.user.id, current.access_token, force));
  }, []);

  useEffect(() => {
    queueMicrotask(() => void Promise.all([load(), loadPlatform()])
      .catch(e => setError(e instanceof Error ? e.message : "Voices unavailable."))
      .finally(() => setLoadingVoices(false)));
  }, [load, loadPlatform]);

  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== "visible") return; void loadPlatform().catch(e => setError(e instanceof Error ? e.message : "Platform voices unavailable.")); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); audio.current?.pause(); };
  }, [loadPlatform]);

  useEffect(() => {
    if (!voices.some(v => v.status === "queued" || v.status === "running")) return;
    const id = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(id);
  }, [voices, load]);

  const platformTags = [...new Set(platformVoices.flatMap(voice => voice.tags ?? []))].sort();
  const visiblePlatformVoices = platformVoices.filter(voice => {
    const searchable = `${voice.name} ${voice.voice_description} ${(voice.tags ?? []).join(" ")}`.toLowerCase();
    return (!platformSearch || searchable.includes(platformSearch.toLowerCase())) && (!platformTag || voiceHasTag(voice.tags, platformTag));
  }).sort((a, b) => platformSort === "name" ? a.name.localeCompare(b.name) : platformSort === "tags" ? (a.tags ?? []).join(" ").localeCompare((b.tags ?? []).join(" ")) : 0);

  function startProgress() {
    clearInterval(progressTimer.current);
    setAudioProgress(0);
    progressTimer.current = setInterval(() => {
      if (!audio.current) return;
      const pct = audio.current.duration ? (audio.current.currentTime / audio.current.duration) * 100 : 0;
      setAudioProgress(pct);
    }, 200);
  }

  async function preview(v: Voice | PlatformVoice, platform = false) {
    const key = `${platform ? "platform" : "personal"}:${v.id}`;
    try {
      if (playing === key) { audio.current?.pause(); setPlaying(""); clearInterval(progressTimer.current); setAudioProgress(0); return; }
      setLoadingPreview(key);
      const r = await fetch(`${platform ? "/api/platform-voices" : "/api/user-voices"}/${v.id}`, { headers: { Authorization: `Bearer ${await auth()}` } });
      const b = await r.json();
      if (!r.ok || !b.audioUrl) throw new Error(b.error ?? "Preview unavailable.");
      audio.current?.pause();
      audio.current = new Audio(b.audioUrl);
      audio.current.onended = () => { setPlaying(""); clearInterval(progressTimer.current); setAudioProgress(0); };
      await audio.current.play();
      setPlaying(key);
      startProgress();
    } catch (x) { setError(x instanceof Error ? x.message : "Preview unavailable."); } finally { setLoadingPreview(""); }
  }

  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const r = await fetch(edit ? `/api/user-voices/${edit.id}` : "/api/user-voices", {
        method: edit ? "PATCH" : "POST",
        headers: { Authorization: `Bearer ${await auth()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name, voiceDescription: description, sampleText: sample, language: "English", seed: Number(seed) }),
      });
      const b = await r.json(); if (!r.ok) throw new Error(b.error);
      setEdit(null); setName(""); setDescription(""); setShowCreate(false);
      window.dispatchEvent(new Event("weavemotion:wallet-changed"));
      await load();
    } catch (x) { setError(x instanceof Error ? x.message : "Voice generation could not start."); } finally { setBusy(false); }
  }

  async function remove(v: Voice) {
    if (!confirm(`Delete ${v.name}? This cannot be undone.`)) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/user-voices/${v.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${await auth()}` } });
      if (!r.ok) throw new Error((await r.json()).error);
      await load();
    } catch (x) { setError(x instanceof Error ? x.message : "Voice could not be deleted."); } finally { setBusy(false); }
  }

  function copyName(voiceName: string) {
    navigator.clipboard.writeText(voiceName).then(() => { setCopied(voiceName); setTimeout(() => setCopied(""), 1400); });
  }

  function handleTagClick(tag: string) {
    setPlatformTag(prev => prev === tag ? "" : tag);
  }

  function renderVoiceCard(v: Voice | PlatformVoice, platform: boolean) {
    const key = `${platform ? "platform" : "personal"}:${v.id}`;
    const isPlaying = playing === key;
    const isLoading = loadingPreview === key;
    const pv = platform ? (v as PlatformVoice) : null;
    const uv = !platform ? (v as Voice) : null;

    return (
      <article key={v.id} className={`${s.card} ${isPlaying ? s.cardPlaying : ""}`}>
        <div className={s.cardTop}>
          <button
            type="button"
            className={`${s.playBtn} ${isPlaying ? s.playBtnPlaying : ""}`}
            disabled={!platform && uv?.status !== "ready"}
            onClick={() => void preview(v, platform)}
            aria-label={`${isPlaying ? "Pause" : "Play"} ${v.name}`}
          >
            {isLoading ? <LoaderCircle size={18} className="spin" /> :
              isPlaying ? <span className={s.waveform} aria-hidden="true"><i /><i /><i /><i /></span> :
                <Play size={18} fill="currentColor" />}
          </button>
          <span className={s.cardName}>{v.name}</span>
          <div className={s.cardActions}>
            <button type="button" className={s.iconBtn} onClick={() => copyName(v.name)} aria-label="Copy name" style={{ position: "relative" }}>
              {copied === v.name ? <Check size={15} /> : <Copy size={15} />}
              {copied === v.name && <span className={s.copiedToast}>Copied</span>}
            </button>
            {pv && (
              <button type="button" className={s.iconBtn} onClick={() => setDetailVoice(pv)} aria-label={`Details for ${v.name}`}>
                <Info size={15} />
              </button>
            )}
          </div>
        </div>

        <p className={s.cardDesc}>{v.voice_description}</p>

        {pv && (pv.tags ?? []).length > 0 && (
          <div className={s.cardTags}>
            {(pv.tags ?? []).slice(0, 5).map(tag => (
              <button key={tag} type="button" className={`${s.cardTag} ${platformTag === tag ? s.cardTagActive : ""}`} onClick={() => handleTagClick(tag)}>{tag}</button>
            ))}
          </div>
        )}

        {uv && (
          <>
            <div className={`${s.statusBadge} ${uv.status === "queued" || uv.status === "running" ? s.statusPending : uv.status === "ready" ? s.statusReady : uv.status === "failed" ? s.statusFailed : ""}`}>
              {uv.status === "queued" || uv.status === "running" ? (
                <><LoaderCircle size={14} className="spin" />{uv.runpod_job_id?.startsWith("elevenlabs:") ? "Choose a preview above" : uv.status === "queued" ? "Preparing voice…" : "Generating voice…"}</>
              ) : (
                <>{uv.status}{uv.error_message ? `: ${uv.error_message}` : ""}</>
              )}
            </div>
            <div className={s.privateFooter}>
              <div className={s.privateFooterBtns}>
                {uv.runpod_job_id?.startsWith("elevenlabs:") && uv.status !== "ready" && (
                  <button type="button" className={s.privateBtn} onClick={() => window.dispatchEvent(new CustomEvent("weavemotion:resume-eleven-voice", { detail: uv.id }))}>Choose preview</button>
                )}
              </div>
              <button type="button" className={`${s.privateBtn} ${s.deleteBtnColor}`} onClick={() => void remove(uv)}>
                <Trash2 size={14} />Delete
              </button>
            </div>
          </>
        )}

        {isPlaying && (
          <div className={s.progressBar}>
            <div className={s.progressFill} style={{ width: `${audioProgress}%` }} />
          </div>
        )}
      </article>
    );
  }

  const creationPanel = (
    <ElevenLabsLoader onSaved={() => { void load(); setShowCreate(false); }} />
  );

  return (
    <section className={s.page}>
      {/* Tabs + create */}
      <div className={s.header}>
        {openSection === "personal" && (
          <button type="button" className={s.createBtn} onClick={() => setShowCreate(true)}>
            <Plus size={18} />Create voice
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className={s.tabs} role="tablist" aria-label="Voice catalogues">
        <button role="tab" aria-selected={openSection === "platform"} className={`${s.tab} ${openSection === "platform" ? s.tabActive : ""}`} onClick={() => setOpenSection("platform")}>
          <span className={s.mobileOnly}>Platform ({platformVoices.length})</span>
          <span className={s.desktopOnly}>Platform voices ({platformVoices.length})</span>
        </button>
        <button role="tab" aria-selected={openSection === "personal"} className={`${s.tab} ${openSection === "personal" ? s.tabActive : ""}`} onClick={() => setOpenSection("personal")}>
          <span className={s.mobileOnly}>Private ({voices.length})</span>
          <span className={s.desktopOnly}>Private voices ({voices.length})</span>
        </button>
      </div>

      {loadingVoices && <p className={s.loading} role="status" aria-live="polite"><LoaderCircle size={20} className="spin" aria-hidden="true" />Loading voices…</p>}
      {error && openSection === "platform" && <p className={s.error} role="alert"><LinkedMessage text={error} /></p>}

      {/* ── Platform tab ── */}
      {openSection === "platform" && (
        <>
          {!loadingVoices && (
            <>
              <div className={s.filters}>
                <label className={`${s.filterInput} ${s.filtersSearch}`}>
                  <Search size={18} />
                  <input value={platformSearch} onChange={e => setPlatformSearch(e.target.value)} placeholder="Search name, description, or tag" aria-label="Search platform voices" />
                </label>
                <div className={s.filtersRow}>
                  <label className={s.filterInput}>
                    <Tags size={17} />
                    <select value={platformTag} onChange={e => setPlatformTag(e.target.value)} aria-label="Filter by tag">
                      <option value="">All tags</option>
                      {platformTag && !platformTags.includes(platformTag) && <option value={platformTag}>{platformTag}</option>}
                      {platformTags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
                    </select>
                  </label>
                  <label className={s.filterInput}>
                    <SlidersHorizontal size={17} />
                    <select value={platformSort} onChange={e => setPlatformSort(e.target.value)} aria-label="Sort voices">
                      <option value="newest">Newest first</option>
                      <option value="name">Name A–Z</option>
                      <option value="tags">Tags A–Z</option>
                    </select>
                  </label>
                </div>
              </div>
              <div className={s.tagStrip}>
                {QUICK_TAGS.map(tag => {
                  const value = tag.toLowerCase();
                  const active = tag === "All" ? !platformTag : platformTag.toLowerCase() === value;
                  return (
                    <button key={tag} type="button" className={`${s.tagPill} ${active ? s.tagPillActive : ""}`} onClick={() => setPlatformTag(tag === "All" ? "" : (active ? "" : value))}>
                      {tag}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className={s.cardGrid}>
            {visiblePlatformVoices.map(v => renderVoiceCard(v, true))}
          </div>
          {!loadingVoices && !visiblePlatformVoices.length && <p className={s.empty}><AudioLines size={22} />No platform voices match those filters.</p>}
          <button type="button" className={s.refreshBtn} onClick={() => void loadPlatform(true).catch(e => setError(e instanceof Error ? e.message : "Platform voices unavailable."))}>Refresh platform voices</button>
        </>
      )}

      {/* ── Private tab ── */}
      {openSection === "personal" && (
        <>
          {/* Creation sheet (mobile) / inline (desktop) */}
          {showCreate && (
            <>
              <div className={s.sheetOverlay} onClick={() => setShowCreate(false)} />
              <div className={s.sheet}>
                <button type="button" className={s.sheetClose} onClick={() => setShowCreate(false)} aria-label="Close"><X size={16} /></button>
                {creationPanel}
              </div>
            </>
          )}

          {error && openSection === "personal" && !showCreate && <p className={s.error} role="alert"><LinkedMessage text={error} /></p>}

          <div className={s.cardGrid}>
            {voices.map(v => renderVoiceCard(v, false))}
          </div>
          {!loadingVoices && !voices.length && <p className={s.empty}><AudioLines size={22} />Your generated voices will appear here.</p>}
        </>
      )}

      {/* Detail modal */}
      {detailVoice && (
        <Modal title={detailVoice.name} eyebrow="PLATFORM VOICE" onClose={() => setDetailVoice(null)}>
          <p className="modal-intro">{detailVoice.voice_description}</p>
          <div className={s.cardTags}>
            {(detailVoice.tags ?? []).map(tag => (
              <button key={tag} type="button" className={`${s.cardTag} ${platformTag === tag ? s.cardTagActive : ""}`} onClick={() => { handleTagClick(tag); setDetailVoice(null); }}>{tag}</button>
            ))}
          </div>
          <div className="modal-footer">
            <button className="button secondary" onClick={() => setDetailVoice(null)}>Close</button>
            <button className="button primary" onClick={() => void preview(detailVoice, true)}>
              {playing === `platform:${detailVoice.id}` ? <><Pause size={16} />Pause</> : <><Play size={16} />Play preview</>}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
