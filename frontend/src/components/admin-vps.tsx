'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Server } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import styles from './admin-vps.module.css';

type Snapshot = {
  checkedAt: string; stale: boolean; revision: string; runningRevision: string | null; slot: string;
  uptime: number; load: number; cpus: number; memoryTotal: number; memoryUsed: number; swapUsed: number; diskTotal: number; diskUsed: number;
  services: { name: string; status: string; health: string | null; restarts: number; oom: boolean; started: string; image: string; memoryLimit: number }[];
  certificates: { name: string; expires: number | null }[];
  deployments: { at: string; revision: string; status: string }[];
  history: { checkedAt: string; memoryUsed: number; load: number }[];
};
const builds = 'https://github.com/DDstar1/Comfy__Video_Creator/actions/workflows/website-vps-deploy.yml';
const bytes = (n: number) => `${(n / 1024 ** (n >= 1024 ** 3 ? 3 : 2)).toFixed(1)} ${n >= 1024 ** 3 ? 'GiB' : 'MiB'}`;
const when = (value: string) => new Date(value).toLocaleString();
const sha = (value: string) => value.slice(0, 7);

function Trend({ history, total }: { history: Snapshot['history']; total: number }) {
  if (history.length < 2) return <p>Collecting resource history…</p>;
  const points = history.map((point, i) => `${i / (history.length - 1) * 600},${95 - Math.min(point.memoryUsed / total, 1) * 85}`).join(' ');
  return <figure className={styles.trend}>
    <svg viewBox="0 0 600 100" role="img" aria-label="Host memory usage over the most recent samples" preserveAspectRatio="none"><path d="M0 95H600 M0 10H600" stroke="currentColor" opacity=".18" /><polyline fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" points={points} /></svg>
    <figcaption><span>{when(history[0].checkedAt)}</span><span>Host memory · {history.length} samples</span><span>Now</span></figcaption>
  </figure>;
}

export function AdminVps() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function load() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const session = await supabase?.auth.getSession();
        const token = session?.data.session?.access_token;
        if (!token) throw new Error('Sign in with the owner account.');
        const response = await fetch('/api/admin/vps', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? 'VPS telemetry unavailable.');
        if (!controller.signal.aborted) { setData(body); setError(''); }
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'VPS telemetry unavailable.');
      } finally { busy = false; if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    document.addEventListener('visibilitychange', load);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [refresh]);
  const active = data?.services.find(service => service.name === `clipweave-web-${data.slot}`);
  const ready = data && !data.stale && !error && active?.status === 'running' && active.health === 'healthy';
  return <div className={styles.page}>
    <header className={styles.heading}><div><h1><Server size={28} aria-hidden="true" /> VPS overview</h1><p>Production deployments and the health of your server.</p></div>
      <div className={styles.actions}><a href={builds} target="_blank" rel="noreferrer">GitHub builds <ExternalLink size={15} /></a><button disabled={loading} onClick={() => { setLoading(true); setRefresh(value => value + 1); }}><RefreshCw size={16} /> {loading ? 'Refreshing…' : 'Refresh'}</button></div>
    </header>
    {error && <p role="alert" className={styles.warning}>{error} {data && 'Showing the last successful sample.'}</p>}
    {loading && !data && <p role="status">Loading server telemetry…</p>}
    {data && <>
      <section className={styles.production} aria-label="Production deployment"><div><span className={`${styles.badge} ${ready ? styles.good : styles.bad}`}>{ready ? 'Website healthy' : 'Needs attention'}</span><h2><a href="https://www.weavemotion.xyz" target="_blank" rel="noreferrer">www.weavemotion.xyz <ExternalLink size={16} /></a></h2><p>216.158.233.6 · {data.slot} slot · Up {(data.uptime / 86400).toFixed(1)} days</p></div><div><span>Serving revision</span><a className={styles.commit} href={`https://github.com/DDstar1/Comfy__Video_Creator/commit/${data.runningRevision ?? data.revision}`} target="_blank" rel="noreferrer">{sha(data.runningRevision ?? data.revision)}</a><small>Sampled {when(data.checkedAt)}</small></div></section>
      {data.stale && <p className={styles.warning} role="alert">Telemetry is over two minutes old. Service status may have changed.</p>}
      <section className={styles.resources} aria-label="Host resources">
        <div><span>Memory</span><strong>{bytes(data.memoryUsed)} <small>/ {bytes(data.memoryTotal)}</small></strong><meter aria-label="Host memory used" min={0} max={data.memoryTotal} value={data.memoryUsed} /><small>Swap used: {bytes(data.swapUsed)}</small></div>
        <div><span>CPU load, 1 minute</span><strong>{data.load.toFixed(2)} <small>/ {data.cpus} CPU</small></strong><small>Load includes processes waiting for I/O.</small></div>
        <div><span>Disk</span><strong>{bytes(data.diskTotal - data.diskUsed)} <small>free</small></strong><meter aria-label="Disk used" min={0} max={data.diskTotal} value={data.diskUsed} /><small>{bytes(data.diskUsed)} used of {bytes(data.diskTotal)}</small></div>
      </section>
      <Trend history={data.history} total={data.memoryTotal} />
      <section className={styles.section}><h2>Services</h2><p>Inactive website slots are retained for rollback. An exited inactive slot is expected.</p><div className={styles.scroll}><table><thead><tr><th>Service</th><th>Status</th><th>Restarts</th><th>RAM limit</th><th>Image</th></tr></thead><tbody>{data.services.map(service => <tr key={service.name}><th scope="row">{service.name}{service.name === `clipweave-web-${data.slot}` && <small>Serving production</small>}</th><td><span className={styles.badge}>{service.health ?? service.status}</span>{service.oom && <small className={styles.danger}>Memory limit exceeded</small>}</td><td>{service.restarts}</td><td>{bytes(service.memoryLimit)}</td><td><code title={service.image}>{service.image.length > 46 ? `${service.image.slice(0, 43)}…` : service.image}</code></td></tr>)}</tbody></table></div></section>
      <section className={styles.section}><h2>Deployment activity</h2><p>VPS installation events. Queued builds and build errors are available in <a href={builds} target="_blank" rel="noreferrer">GitHub Actions</a>.</p>{data.deployments.length ? <ol className={styles.events}>{data.deployments.map((event, index) => <li key={`${event.at}-${index}`}><span className={`${styles.badge} ${event.status === 'failed' ? styles.bad : ''}`}>{event.status}</span><a href={`https://github.com/DDstar1/Comfy__Video_Creator/commit/${event.revision}`} target="_blank" rel="noreferrer"><code>{sha(event.revision)}</code></a><time dateTime={event.at}>{when(event.at)}</time></li>)}</ol> : <p>No installation events recorded yet. History starts when monitoring is installed.</p>}</section>
      <section className={styles.section}><h2>HTTPS certificates</h2><div className={styles.certificates}>{data.certificates.map(cert => <div key={cert.name}><strong>{cert.name}</strong><span className={cert.expires && cert.expires * 1000 - Date.parse(data.checkedAt) > 14 * 86400000 ? '' : styles.danger}>{cert.expires ? `Expires ${new Date(cert.expires * 1000).toLocaleDateString()}` : 'Certificate unavailable'}</span></div>)}</div></section>
      <p className={styles.note}>Updates every 30 seconds while this tab is visible. This dashboard shares the VPS; if the host is unreachable, use GitHub Actions or SSH for recovery.</p>
    </>}
  </div>;
}

