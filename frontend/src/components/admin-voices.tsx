'use client';

import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Check, Info, LoaderCircle, Plus, RefreshCw, Search, SlidersHorizontal, Tags } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { VoicePreviewButton } from './voice-preview-button';
import styles from './admin-voices.module.css';

type Voice = {
  id: string;
  name: string;
  voice_description: string;
  sample_text: string;
  language: string;
  seed: number;
  status: string;
  tags: string[];
  error_message?: string | null;
  created_at: string;
  scope?: "platform" | "personal";
  owner_id?: string;
};

type Sort = 'newest' | 'name' | 'tags' | 'status';

async function token() {
  const session = await supabase?.auth.getSession();
  const value = session?.data.session?.access_token;
  if (!value) throw new Error('Sign in with the owner account.');
  return value;
}

function normalizeVoice(voice: Omit<Voice, 'tags'> & { tags?: unknown }): Voice {
  return { ...voice, tags: Array.isArray(voice.tags) ? voice.tags.filter((tag): tag is string => typeof tag === 'string') : [] };
}

export function AdminVoices({ legacyCreation = false }: { legacyCreation?: boolean }) {
  const [voices, setVoices] = useState<Voice[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [editingTagsId, setEditingTagsId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState('');
  const [savingTags, setSavingTags] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sample, setSample] = useState('Every story begins with a choice. Take a breath, trust your instincts, and let the next moment reveal itself.');
  const [seed, setSeed] = useState('729754692978412');

  const load = useCallback(async () => {
    try {
      const access = await token();
      const response = await fetch('/api/admin/voices', { headers: { Authorization: `Bearer ${access}` }, cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setVoices((body.voices ?? []).map(normalizeVoice));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Voice library is unavailable.');
    }
  }, []);

  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  useEffect(() => () => audioRef.current?.pause(), []);
  useEffect(() => {
    if (!legacyCreation) return;
    const timer = setInterval(() => {
      const pending = voices.filter((voice) => voice.status === 'queued' || voice.status === 'running');
      if (!pending.length) return;
      void Promise.all(pending.map(async (voice) => {
        const access = await token();
        await fetch(`/api/admin/voices/${voice.id}`, { headers: { Authorization: `Bearer ${access}` } });
      })).then(load);
    }, 5000);
    return () => clearInterval(timer);
  }, [voices, load, legacyCreation]);

  const tags = useMemo(() => [...new Set(voices.flatMap((voice) => voice.tags))].sort(), [voices]);
  const visibleVoices = useMemo(() => {
    const query = search.trim().toLowerCase();
    return voices.filter((voice) => {
      const searchable = `${voice.name} ${voice.voice_description} ${voice.tags.join(' ')}`.toLowerCase();
      return (!query || searchable.includes(query)) && (!tag || voice.tags.includes(tag));
    }).sort((first, second) => {
      if (sort === 'name') return first.name.localeCompare(second.name);
      if (sort === 'tags') return first.tags.join(' ').localeCompare(second.tags.join(' '));
      if (sort === 'status') return first.status.localeCompare(second.status) || first.name.localeCompare(second.name);
      return new Date(second.created_at).getTime() - new Date(first.created_at).getTime();
    });
  }, [voices, search, sort, tag]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const access = await token();
      const response = await fetch('/api/admin/voices', {
        method: 'POST',
        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, voiceDescription: description, sampleText: sample, language: 'English', seed: Number(seed) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setName(''); setDescription('');
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Voice creation failed.');
    } finally { setBusy(false); }
  }

  async function saveTags(voice: Voice) {
    const tags = tagDraft.split(',').map((item) => item.trim()).filter(Boolean);
    setSavingTags(true); setError('');
    try {
      const access = await token();
      const response = await fetch(`/api/admin/voices/${voice.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ tags }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setVoices((current) => current.map((item) => item.id === voice.id ? normalizeVoice(body.voice) : item));
      setEditingTagsId(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Voice tags could not be saved.'); }
    finally { setSavingTags(false); }
  }
  async function togglePreview(voice: Voice) {
    if (playingId === voice.id) { audioRef.current?.pause(); setPlayingId(null); return; }
    setLoadingPreviewId(voice.id);
    try {
      const access = await token();
      const response = await fetch(`/api/admin/voices/${voice.id}`, { headers: { Authorization: `Bearer ${access}` }, cache: 'no-store' });
      const body = await response.json();
      if (!response.ok || !body.audioUrl) throw new Error(body.error || 'The preview is not ready yet.');
      audioRef.current?.pause();
      const audio = new Audio(body.audioUrl);
      audioRef.current = audio;
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => { setPlayingId(null); setError('The voice preview could not be played.'); };
      await audio.play(); setPlayingId(voice.id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The voice preview could not be played.'); }
    finally { setLoadingPreviewId(null); }
  }

  return <main className={styles.admin}>
    <header className={styles.header}>
      <div><span className={styles.eyebrow}>Platform catalogue</span><h1>Voice library</h1><p>Approve voices, hear the result, and keep the character picker well organised.</p></div>
      <button className={styles.refresh} type="button" onClick={() => void load()}><RefreshCw size={16} /> Refresh</button>
    </header>

    {legacyCreation && <section className={styles.createPanel} aria-labelledby="create-voice-title">
      <div className={styles.panelHeading}><div><span className={styles.eyebrow}>Voice design</span><h2 id="create-voice-title">Create a voice</h2></div></div>
      <form className={styles.form} onSubmit={create}>
        <label className={styles.name}>Name<input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Nia, warm Nigerian alto" /></label>
        <label className={styles.description}>Voice description<textarea required value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe accent, age, pitch, pace, texture, and emotional quality." /></label>
        <label className={styles.sample}>Preview script<textarea required value={sample} onChange={(event) => setSample(event.target.value)} /></label>
        <label className={styles.seed}>Seed<input required type="number" inputMode="numeric" value={seed} onChange={(event) => setSeed(event.target.value)} /></label>
        <div className={styles.formFooter}>
          <p><Tags size={15} /> Tags are generated from the description.</p>
          <button className={styles.create} disabled={busy}>{busy ? <LoaderCircle size={17} className={styles.spin} /> : <Plus size={17} />} {busy ? 'Creating voice' : 'Create voice'}</button>
        </div>
      </form>
      {error && <p className={styles.warning} role="alert">{error}</p>}
    </section>}

    <section className={styles.catalogue} aria-labelledby="catalogue-title">
      <div className={styles.catalogueHeading}><div><span className={styles.eyebrow}>Ready for casting</span><h2 id="catalogue-title">Generated voices</h2></div><span>{visibleVoices.length} of {voices.length}</span></div>
      <div className={styles.filters}>
        <label className={styles.search}><Search size={17} /><span className="sr-only">Search voices</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, description, or tag" /></label>
        <label className={styles.select}><Tags size={16} /><span className="sr-only">Filter by tag</span><select value={tag} onChange={(event) => setTag(event.target.value)}><option value="">All tags</option>{tags.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className={styles.select}><SlidersHorizontal size={16} /><span className="sr-only">Sort voices</span><select value={sort} onChange={(event) => setSort(event.target.value as Sort)}><option value="newest">Newest first</option><option value="name">Name A to Z</option><option value="tags">Tags A to Z</option><option value="status">Status</option></select></label>
      </div>
      <div className={styles.rows}>
        {visibleVoices.map((voice) => <article className={styles.voiceRow} key={voice.id}>
          <div className={styles.nameColumn}><strong>{voice.name}</strong><span>Seed {voice.seed}{voice.scope === "personal" && <><span> · Personal</span><span title={voice.owner_id}> · Owner {voice.owner_id?.slice(0, 8)}</span></>}</span></div>
          <div className={styles.descriptionInfo}>
            <button type="button" aria-label={`Read ${voice.name} voice description`}><Info size={16} /></button>
            <span role="tooltip">{voice.voice_description}</span>
          </div>
          <div className={styles.tagList}>{editingTagsId === voice.id ? <form className={styles.tagEditor} onSubmit={(event) => { event.preventDefault(); void saveTags(voice); }}><input aria-label={`Tags for ${voice.name}`} value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} autoFocus /><button disabled={savingTags} aria-label="Save tags"><Check size={13} /></button></form> : <button type="button" className={styles.tagButton} onClick={() => { setEditingTagsId(voice.id); setTagDraft(voice.tags.join(", ")); }}>{voice.tags.length ? voice.tags.map((item) => <span key={item}>{item}</span>) : <em>Assign tags</em>}</button>}</div>
          <div className={styles.state}><span data-status={voice.status}>{voice.status}</span></div>
          <VoicePreviewButton className={styles.preview} name={voice.name} isPlaying={playingId === voice.id} isLoading={loadingPreviewId === voice.id || voice.status === 'queued' || voice.status === 'running'} disabled={voice.status !== 'ready'} onClick={() => void togglePreview(voice)} />
          {voice.status === 'failed' && voice.error_message && <p className={styles.rowError} role="note">{voice.error_message}</p>}
        </article>)}
        {!visibleVoices.length && <div className={styles.empty}><AudioLines size={22} /><p>{voices.length ? 'No voices match these filters.' : 'Create your first platform voice to start the catalogue.'}</p></div>}
      </div>
    </section>
  </main>;
}
