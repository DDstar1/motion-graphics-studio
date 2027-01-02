'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleCheck, CircleAlert, LoaderCircle, KeyRound, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import styles from './admin-environment.module.css';

type Job = { id: string; status: 'running' | 'completed' | 'failed'; message: string; keys: string[] };
type Snapshot = { version: string; variables: { name: string; configured: boolean; editable: boolean; buildTime: boolean }[]; job: Job | null };
async function call(method = 'GET', body?: unknown) {
  const session = await supabase?.auth.getSession(); const token = session?.data.session?.access_token;
  if (!token) throw new Error('Sign in with the owner account.');
  const res = await fetch('/api/admin/environment', { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error ?? 'Environment settings unavailable.');
  return result;
}
export function AdminEnvironment() {
  const [data, setData] = useState<Snapshot | null>(null), [changes, setChanges] = useState<Record<string, string | null>>({});
  const [search, setSearch] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [newKey, setNewKey] = useState(''), [newValue, setNewValue] = useState('');
  const [tracking, setTracking] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const snapshot: Snapshot = await call();
      if (id !== request.current) return;
      setData(snapshot);
      setError('');
      if (snapshot.job?.status === 'running') {
        setTracking(snapshot.job.id);
        setUnconfirmed(false);
      }
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : 'Settings unavailable.');
    }
  }, []);
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => clearTimeout(timer); }, [load]);
  const running = data?.job?.status === 'running';
  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      await load();
      if (!cancelled) timer = setTimeout(poll, 5000);
    }
    timer = setTimeout(poll, 5000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [running, load]);
  const job = data?.job;
  const updating = busy || running;
  const completed = !busy && job?.id === tracking && job?.status === 'completed';
  const failed = !busy && job?.id === tracking && job?.status === 'failed';
  const names = [...new Set([...(data?.variables.map(v => v.name) ?? []), ...Object.keys(changes)])].sort();
  async function apply() {
    if (!data || !Object.keys(changes).length) return;
    if (!window.confirm(`Apply changes to ${Object.keys(changes).join(', ')}? A replacement website container will be checked before traffic switches. Existing requests are allowed to finish.`)) return;
    request.current++;
    setTracking(null);
    setUnconfirmed(false);
    setBusy(true); setError('');
    try { const result = await call('PATCH', { version: data.version, changes }); setTracking(result.job.id); setChanges({}); setNewValue(''); setData({ ...data, job: result.job }); }
    catch (e) { setUnconfirmed(true); setError(e instanceof Error ? e.message : 'Changes could not be confirmed. Refresh before retrying.'); }
    finally { setBusy(false); }
  }
  return <div className={styles.page}>
    <div role="status" aria-live="polite" aria-atomic="true">
      {(updating || tracking || unconfirmed) && (
        <div className={styles.overlay}>
          {updating ? <LoaderCircle className={styles.spinner} aria-hidden /> :
            completed ? <CircleCheck color="#197346" aria-hidden /> : <CircleAlert color="#a23d21" aria-hidden />}
          <div>
            <strong>{busy ? 'Saving changes…' : running ? error ? 'Reconnecting…' : 'Updating website…' :
              completed ? 'Environment updated' : failed ? 'Update failed' : 'Update unconfirmed'}</strong>
            <div>{busy ? 'Sending your changes.' : running ? error ? 'Status unavailable. Retrying automatically.' :
              'Checking update status every 5 seconds. You can leave this page.' :
              completed ? 'Your changes are active.' : failed ? 'Check the status message for details.' :
              'Refresh the status before retrying.'}</div>
          </div>
          {!updating && <button onClick={() => { setTracking(null); setUnconfirmed(false); }}>Dismiss</button>}
        </div>
      )}
    </div>
    <header className={styles.header}><div><h1><KeyRound size={26} /> Website environment</h1><p>Manage server settings and API keys. Existing values are never shown.</p></div><button onClick={() => void load()} disabled={busy}><RefreshCw size={16} /> Refresh status</button></header>
    <p className={styles.note}>Saving applies a checked website restart. Public <code>NEXT_PUBLIC_*</code> variables need a GitHub rebuild; deployment settings are managed on the host. This editor manages the website, including its provider integrations.</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {data?.job && <p className={styles.status} role="status">{data.job.message} {running && 'You can leave this page and check the result later.'}</p>}
    {!data && !error && <p role="status">Loading environment settings…</p>}
    {data && <>
      <label className={styles.search}>Find a variable<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name" /></label>
      <div className={styles.variables}>{names.filter(name => name.toLowerCase().includes(search.toLowerCase())).map(name => {
        const variable = data.variables.find(v => v.name === name), editable = variable?.editable ?? true;
        const pending = Object.hasOwn(changes, name), removed = pending && changes[name] === null;
        return <div className={styles.variable} key={name}>
          <label htmlFor={`env-${name}`}><code>{name}</code><small>{variable?.buildTime ? 'Rebuild required' : !editable ? 'Managed by deployment' : removed ? 'Will be removed' : pending ? 'Replacement ready to save' : variable?.configured ? 'Value configured' : 'Empty or not configured'}</small></label>
          <input id={`env-${name}`} type="password" autoComplete="new-password" value={changes[name] ?? ''} disabled={!editable || removed || busy || running}
            placeholder={editable ? 'Enter a replacement value' : 'Managed outside this editor'} onChange={e => setChanges(current => ({ ...current, [name]: e.target.value }))} />
          {editable && <label className={styles.remove}><input type="checkbox" checked={removed} disabled={busy || running} onChange={e => setChanges(current => { const next = { ...current }; if (e.target.checked) next[name] = null; else delete next[name]; return next; })} /> Remove</label>}
        </div>;
      })}</div>
      <section className={styles.add}><h2>Add a variable</h2><div><label>Name<input value={newKey} onChange={e => setNewKey(e.target.value)} placeholder="PROVIDER_SETTING" disabled={busy || running} /></label><label>Value<input type="password" autoComplete="new-password" value={newValue} onChange={e => setNewValue(e.target.value)} disabled={busy || running} /></label>
        <button disabled={busy || running || !newKey} onClick={() => { if (!/^[A-Z][A-Z0-9_]{0,95}$/.test(newKey)) { setError('Use uppercase letters, numbers and underscores for the variable name.'); return; } if (newKey.startsWith('NEXT_PUBLIC_') || data.variables.some(v => v.name === newKey && !v.editable)) { setError('This variable is managed by deployment. Public variables need a GitHub rebuild.'); return; } setChanges(current => ({ ...current, [newKey]: newValue })); setNewKey(''); setNewValue(''); }}>Add to changes</button></div><p>For certificates, enter literal <code>\n</code> between lines.</p></section>
      <footer className={styles.footer}><span>{Object.keys(changes).length} pending change{Object.keys(changes).length === 1 ? '' : 's'}</span><button disabled={busy || running || !Object.keys(changes).length} onClick={() => void apply()}>{busy ? 'Saving…' : running ? 'Applying changes…' : 'Apply changes & restart website'}</button></footer>
    </>}
  </div>;
}
