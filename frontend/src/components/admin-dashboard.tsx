'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { isVoiceGeneration, summarize, type AdminUser, type Generation } from '@/lib/admin-analytics';
import type { volumeBudgetReport } from '@/lib/volume-observations';
import styles from './admin-dashboard.module.css';

type Data = { volumePricing?: ReturnType<typeof volumeBudgetReport> | null; users: AdminUser[]; generations: Generation[]; summary: ReturnType<typeof summarize>;
  deposits: number; walletLiability: number; trackingConfigured: boolean; runpodRateCentsPerHour: number | null; commissionTargets: { vast: number; runpod: number }; since: string; until: string; analyticsSince: string | null };
const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(cents / 100);
const duration = (milliseconds?: number | null) => milliseconds == null ? 'Not recorded' : `${(milliseconds / 1000).toFixed(1)} sec`;

function PaymentModeToggle() {
  const [mode, setMode] = useState<'test' | 'live' | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError('');
    try {
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      if (!token) throw new Error('Sign in with the owner account to see the payment mode.');
      const response = await fetch('/api/admin/payment-mode', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Payment mode unavailable.');
      setMode(body.mode);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Payment mode unavailable.'); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  async function setPaymentMode(next: 'test' | 'live') {
    if (next === mode || busy) return;
    if (next === 'live' && !window.confirm('Switch Flutterwave checkout to LIVE mode? Customers will be charged real money.')) return;
    setBusy(true); setError('');
    try {
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      if (!token) throw new Error('Sign in with the owner account.');
      const response = await fetch('/api/admin/payment-mode', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ mode: next }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Payment mode update failed.');
      setMode(body.mode);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Payment mode update failed.'); }
    finally { setBusy(false); }
  }
  return <section className={`${styles.reliability} ${styles.paymentMode}`} aria-label="Flutterwave payment mode">
    <span>Flutterwave checkout mode
      <strong data-status={mode === 'live' ? 'failed' : 'completed'}> {mode ?? 'Loading...'}</strong>
    </span>
    <button disabled={busy || mode === 'test'} onClick={() => void setPaymentMode('test')}>Use test keys</button>
    <button disabled={busy || mode === 'live'} onClick={() => void setPaymentMode('live')}>Use live keys</button>
    {error && <span className={styles.warning} role="alert">{error}</span>}
  </section>;
}

// The GPU market when a Vast render queued and the machine that ran it.
function VastDetails({ metadata }: { metadata: Generation['worker_metadata'] }) {
  const market = metadata?.vast_market;
  const worker = metadata?.vast_worker;
  const types = market?.gpu_types ? Object.entries(market.gpu_types).map(([name, count]) => `${count} × ${name}`).join(', ') : '';
  return <>
    <div><dt>Machines available</dt><dd>{market ? `${market.offers_available ?? 0}${market.cheapest_dollars_per_hour != null ? ` · from $${market.cheapest_dollars_per_hour.toFixed(3)} / hr` : ''}${types ? ` · ${types}` : ''}` : 'Not recorded'}</dd></div>
    <div><dt>Workers at request</dt><dd>{market ? `${market.workers_running ?? 0} running · ${market.workers_stopped ?? 0} stopped` : 'Not recorded'}</dd></div>
    <div><dt>Machine</dt><dd>{worker ? [worker.gpu_name, worker.gpu_ram_gb != null && `${Math.round(worker.gpu_ram_gb)} GB VRAM`, worker.cpu_ram_gb != null && `${Math.round(worker.cpu_ram_gb)} GB RAM`, worker.tflops != null && `${Math.round(worker.tflops)} TF`].filter(Boolean).join(' · ') : 'Not recorded'}</dd></div>
    <div><dt>Host</dt><dd>{worker ? [worker.location, worker.reliability != null && `${(worker.reliability * 100).toFixed(1)}% reliable`, `instance ${worker.instance_id}`, worker.machine_id != null && `machine ${worker.machine_id}`].filter(Boolean).join(' · ') : 'Not recorded'}</dd></div>
  </>;
}

export function AdminDashboard() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState('30');
  const [tab, setTab] = useState('overview');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('activity');
  const [selected, setSelected] = useState('');
  const [provider, setProvider] = useState('all');
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState<Generation | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true); setError(''); setData(null);
    try {
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      if (!token) throw new Error('Sign in with the owner account in Studio, then return here.');
      const response = await fetch(`/api/admin/analytics?days=${days}`, { headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Analytics unavailable.');
      if (!signal.aborted) setData(body);
    } catch (error) {
      if (!signal.aborted) setError(error instanceof Error ? error.message : 'Analytics unavailable.');
    } finally { if (!signal.aborted) setLoading(false); }
  }, [days]);
  const [refresh, setRefresh] = useState(0);
  const [resetting, setResetting] = useState(false);
  async function resetAnalytics(reset: boolean) {
    if (reset && !window.confirm('Reset analytics? The dashboard will count from now on. No records are deleted, and you can undo this.')) return;
    setResetting(true); setError('');
    try {
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      if (!token) throw new Error('Sign in with the owner account.');
      const response = await fetch('/api/admin/analytics', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ reset }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Analytics could not be reset.');
      setRefresh(value => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Analytics could not be reset.'); }
    finally { setResetting(false); }
  }
  useEffect(() => { const controller = new AbortController(); queueMicrotask(() => { if (!controller.signal.aborted) void load(controller.signal); }); return () => controller.abort(); }, [load, refresh]);
  useEffect(() => {
    const subscription = supabase?.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') { setData(null); setError('Sign in with the owner account.'); setRefresh(value => value + 1); }
    });
    return () => subscription?.data.subscription.unsubscribe();
  }, []);
  const users = useMemo(() => (data?.users ?? []).map(user => ({ ...user,
    ...summarize(data?.generations.filter(row => row.owner_id === user.id) ?? []),
    lastActive: data?.generations.find(row => row.owner_id === user.id)?.created_at,
  })).filter(user => `${user.email} ${user.full_name}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => sort === 'revenue' ? b.revenue - a.revenue : sort === 'cost' ? b.cost - a.cost : sort === 'failures' ? b.failed - a.failed : b.count - a.count), [data, search, sort]);
  const rows = (data?.generations ?? []).filter(row => (!selected || row.owner_id === selected) && (provider === 'all' || row.provider === provider));
  const daily = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of data?.generations ?? []) counts.set(row.created_at.slice(0, 10), (counts.get(row.created_at.slice(0, 10)) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  }, [data]);
  const videoCommission = useMemo(() => {
    const completed = (data?.generations ?? []).filter(row =>
      (row.provider === 'runpod' || row.provider === 'vast') && !isVoiceGeneration(row) && row.status === 'completed',
    );
    const collected = completed.reduce((sum, row) => sum + row.revenue, 0);
    const knownCost = completed.reduce((sum, row) => sum + Number(row.cost ?? 0), 0);
    const unknownCosts = completed.filter(row => row.cost === null).length;
    return { completed: completed.length, value: collected - knownCost, unknownCosts };
  }, [data]);
  const voiceActivity = useMemo(() => summarize((data?.generations ?? []).filter(isVoiceGeneration)), [data]);
  return <main className={styles.admin}>
    <div className={styles.heading}><div><span className={styles.eyebrow}>Operations</span><h1>Analytics</h1><p>Monitor wallet exposure, generation activity, and provider costs.</p></div><div className={styles.controls}>
      <label>Period<select value={days} onChange={event => { setDays(event.target.value); setPage(0); }}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option></select></label>
      <button title="Refresh analytics" aria-label="Refresh analytics" disabled={loading} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={18} /></button>
      <button className={styles.resetButton} disabled={loading || resetting} onClick={() => void resetAnalytics(true)}>Reset analytics</button>
    </div></div>
    <PaymentModeToggle />
    <nav className={styles.tabs} aria-label="Analytics views">{['overview', 'users', 'generations'].map(value => <button key={value} aria-current={tab === value ? 'page' : undefined} onClick={() => { setTab(value); setPage(0); }}>{value}</button>)}</nav>
    {loading && <p role="status">Loading analytics...</p>}
    {error && <p className={styles.warning} role="alert">{error}</p>}
    {data && <>
      {data.analyticsSince && <p className={styles.resetNote}>Counting from {new Date(data.analyticsSince).toLocaleString()} (analytics reset). Wallet credit always shows the full current balance. <button disabled={resetting} onClick={() => void resetAnalytics(false)}>Show full history</button></p>}
      <p className={styles.warning}>Estimates exclude OpenAI tools, idle GPU time, storage, payment fees, refunds and operating expenses. {data.runpodRateCentsPerHour === null ? 'Fixed Supabase render rate is not configured, so GPU estimates are shown as unknown.' : `Fixed Supabase render rate: ${money(data.runpodRateCentsPerHour)} per hour.`} Historical OpenAI requests are not backfilled. Net profit is unavailable until these costs are reconciled.</p>
      {!data.trackingConfigured && <p className={styles.warning}>Usage tracking is not configured: SUPABASE_SERVICE_ROLE_KEY is required on the server. New OpenAI calls and failed-render costs are not being recorded.</p>}
      {tab === 'overview' && <>
        <section className={styles.metrics} aria-label="Financial overview">
          <div className={styles.commissionMetric}>
            <span>Your video commission</span>
            <strong>{money(videoCommission.value)}</strong>
            <small>Target: {money(data.commissionTargets.vast)} Vast · {money(data.commissionTargets.runpod)} RunPod per completed video</small>
            <small>{videoCommission.completed ? `${videoCommission.completed} completed video${videoCommission.completed === 1 ? '' : 's'} in this period${videoCommission.unknownCosts ? ` · ${videoCommission.unknownCosts} cost estimate${videoCommission.unknownCosts === 1 ? '' : 's'} missing` : ''}` : 'No completed videos in this period'}</small>
          </div>
          {[['Collected from video generations', money(data.summary.revenue)], ['Known provider cost (est.)', money(data.summary.cost)], ['Net profit', 'Unavailable'], ['Wallet deposits', money(data.deposits)], ['Outstanding wallet credit', money(data.walletLiability)], ['Generations', String(data.summary.count)], ['Voice generations', String(voiceActivity.count)], ['Missing generation costs', String(data.summary.unknown)]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </section>
        <VolumePrices report={data.volumePricing} />
        <section><h2>Generation activity</h2><div className={styles.reliability}><span>Active users <strong>{users.filter(user => user.count > 0).length}</strong></span><span>Completed <strong>{data.summary.completed}</strong></span><span>Failed / cancelled <strong>{data.summary.failed}</strong></span><span>In progress <strong>{data.summary.active}</strong></span><span>Success rate <strong>{data.summary.successRate === null ? 'No completed attempts' : `${data.summary.successRate.toFixed(1)}%`}</strong></span></div>
          <div className={styles.chart} aria-label="Daily generation counts in UTC">{daily.map(([date, count]) => <div key={date} title={`${date}: ${count} generations`}><span style={{ height: `${Math.max(3, count / Math.max(...daily.map(([, n]) => n)) * 100)}%` }} /><small>{date.slice(5)}</small><b>{count}</b></div>)}</div>
          {!daily.length && <p>No generations in this period.</p>}
        </section>
        <section><h2>Provider breakdown</h2><div className={styles.reliability}>{(['runpod', 'vast', 'openai', 'fal'] as const).map(name => { const totals = summarize(data.generations.filter(row => row.provider === name)); return <div key={name}><h3>{name === 'fal' ? 'fal.ai' : name === 'openai' ? 'OpenAI / ChatGPT' : name === 'vast' ? 'Vast.ai' : 'RunPod'}</h3><p>{totals.count} attempts · {money(totals.cost)} known estimate · {totals.unknown} unknown costs</p></div>; })}</div></section>
      </>}
      {tab === 'users' && <section><div className={styles.controls}><label><Search size={16} /> Search users<input value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} /></label><label>Sort by<select value={sort} onChange={event => { setSort(event.target.value); setPage(0); }}><option value="activity">Most active</option><option value="revenue">Highest revenue</option><option value="cost">Highest known cost</option><option value="failures">Most failures</option></select></label></div>
        <div className={styles.tableWrap}><table><thead><tr>{['User', 'Current balance', 'Generations', 'Revenue', 'Cost (est.)', 'Unknown costs', 'Failures', 'Last activity'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{users.slice(page * 25, page * 25 + 25).map(user => <tr key={user.id}><td><button className={styles.userLink} onClick={() => { setSelected(user.id); setTab('generations'); setPage(0); }}>{user.full_name || user.email}<small>{user.email}</small></button></td><td title="Current available wallet credit">{money(user.balance_cents)}</td><td>{user.count}</td><td>{money(user.revenue)}</td><td>{money(user.cost)}</td><td>{user.unknown}</td><td>{user.failed}</td><td>{user.lastActive ? new Date(user.lastActive).toLocaleDateString() : 'No activity'}</td></tr>)}</tbody></table></div>
        {!users.length && <p>No matching users.</p>}
      </section>}
      {tab === 'generations' && <section><div className={styles.controls}><label>User<select value={selected} onChange={event => { setSelected(event.target.value); setPage(0); }}><option value="">All users</option>{data.users.map(user => <option key={user.id} value={user.id}>{user.email}</option>)}</select></label><label>Provider<select value={provider} onChange={event => { setProvider(event.target.value); setPage(0); }}><option value="all">All providers</option><option value="runpod">RunPod</option><option value="vast">Vast.ai</option><option value="openai">OpenAI / ChatGPT</option><option value="fal">fal.ai</option></select></label></div>
        <div className={styles.tableWrap}><table><thead><tr>{['Created', 'User / project', 'Provider / action', 'Status', 'Usage', 'GPU rate / hr', 'Revenue', 'Cost (est.)', ''].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{rows.slice(page * 25, page * 25 + 25).map(row => <tr key={`${row.provider}-${row.id}`}><td>{new Date(row.created_at).toLocaleString()}<small>{row.id}</small></td><td>{row.owner_id ? data.users.find(user => user.id === row.owner_id)?.email ?? row.owner_id : isVoiceGeneration(row) ? 'Platform catalogue' : 'Local development'}<small>{isVoiceGeneration(row) ? row.action : row.project_id ?? 'No project'}</small></td><td>{row.provider}<small>{row.model ?? row.action ?? 'render'}</small></td><td><span className={styles.status} data-status={row.status}>{row.status}</span></td><td>{(row.provider === 'runpod' || row.provider === 'vast') ? duration(row.runtime_ms) : `${row.input_tokens ?? '?'} in / ${row.output_tokens ?? '?'} out`}</td><td>{(row.provider === 'runpod' || row.provider === 'vast') ? row.gpu_rate_cents_per_hour == null ? 'Not recorded' : `${money(row.gpu_rate_cents_per_hour)} / hr` : 'Not applicable'}</td><td>{money(row.revenue)}</td><td>{row.cost === null ? 'Unknown' : money(Number(row.cost))}</td><td><button className={styles.detailButton} type="button" onClick={() => setDetail(row)}>Details</button></td></tr>)}</tbody></table></div>
        {!rows.length && <p>No generations match these filters.</p>}
      </section>}
      {detail && <div className={styles.modalBackdrop} role="presentation" onMouseDown={() => setDetail(null)}><section className={styles.detailModal} role="dialog" aria-modal="true" aria-labelledby="generation-detail-title" onMouseDown={(event) => event.stopPropagation()}><header><div><span className={styles.eyebrow}>Generation detail</span><h2 id="generation-detail-title">{isVoiceGeneration(detail) ? detail.action : detail.provider === 'fal' ? 'fal.ai request' : detail.provider === 'openai' ? 'OpenAI request' : detail.provider === 'vast' ? 'Vast.ai render' : 'RunPod render'}</h2></div><button type="button" aria-label="Close detail" onClick={() => setDetail(null)}><X size={18} /></button></header><dl><div><dt>Status</dt><dd><span className={styles.status} data-status={detail.status}>{detail.status}</span></dd></div><div><dt>Created</dt><dd>{new Date(detail.created_at).toLocaleString()}</dd></div>{(detail.provider === 'runpod' || detail.provider === 'vast') ? <><div><dt>Waiting time</dt><dd>{duration(detail.worker_metadata?.waiting_ms)}</dd></div><div><dt>Execution time</dt><dd>{duration(detail.worker_metadata?.execution_ms ?? detail.runtime_ms)}</dd></div><div><dt>Cold boot time</dt><dd>{duration(detail.worker_metadata?.cold_boot_ms)}</dd></div><div><dt>GPU rate</dt><dd>{detail.gpu_rate_cents_per_hour == null ? 'Not recorded' : `${money(detail.gpu_rate_cents_per_hour)} / hr`}</dd></div>{detail.provider === 'vast' && <VastDetails metadata={detail.worker_metadata} />}</> : <><div><dt>Input tokens</dt><dd>{detail.input_tokens ?? 'Not recorded'}</dd></div><div><dt>Output tokens</dt><dd>{detail.output_tokens ?? 'Not recorded'}</dd></div></>}<div><dt>Estimated cost</dt><dd>{detail.cost === null ? 'Unknown' : money(Number(detail.cost))}</dd></div></dl></section></div>}
      {tab !== 'overview' && <div className={styles.pagination}><button disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page + 1} of {Math.max(1, Math.ceil((tab === 'users' ? users.length : rows.length) / 25))}</span><button disabled={(page + 1) * 25 >= (tab === 'users' ? users.length : rows.length)} onClick={() => setPage(value => value + 1)}>Next</button></div>}
      <footer className={styles.footer}>USD · Activity cohort by generation start · UTC {data.since.slice(0, 10)} to {data.until.slice(0, 10)} · Wallet credit is current, not period-bound</footer>
    </>}
  </main>;
}


function VolumePrices({ report }: { report: Data['volumePricing'] }) {
  const dollars = (amount: number | null) => amount === null ? '—' : '$' + amount.toFixed(2);
  const quoted = report?.hosts.filter(h => h.usd_per_gb_30d !== null).length;
  return <section className={styles.volumePrices}>
    <h2>Persistent storage</h2>
    {!report ? <p>Storage prices are temporarily unavailable.</p> : !report.hosts.length ?
      <p>No video hosts checked during this period.</p> : <>
      <p>{quoted} of {report.hosts.length} Vast video hosts quoted a 40 GB volume. Estimates cover 31 days per volume, excluding GPU and container costs.</p>
      <div className={styles.tableWrap}><table>
        <thead><tr><th>Volume</th><th>Hosts with room</th><th>Average</th><th>Median</th><th>Within $5 cap</th></tr></thead>
        <tbody>{report.sizes.map(row => <tr key={row.gb}>
          <td>{row.gb} GB</td><td>{row.count}</td><td>{dollars(row.average)}</td>
          <td>{dollars(row.median)}</td><td>{row.withinCap}</td>
        </tr>)}</tbody>
      </table></div>
      <p>Each host counts once. We scale its latest quoted rate by size and allow another 40 GB for the container. A missing quote is excluded from prices.</p>
      <details><summary>View host quotes</summary>
        <div className={styles.tableWrap}><table>
          <thead><tr><th>Machine</th><th>GPU</th><th>Available</th><th>Per GB / 30 days</th><th>Checked (UTC)</th></tr></thead>
          <tbody>{report.hosts.map(host => <tr key={host.machine_id}>
            <td>{host.machine_id}</td><td>{host.gpu_name ?? '—'}</td>
            <td>{host.available_gb === null ? '—' : host.available_gb + ' GB'}</td>
            <td>{host.usd_per_gb_30d === null ? 'No quote' : money(host.usd_per_gb_30d * 100)}</td>
            <td>{new Date(host.observed_at).toISOString().slice(0,16).replace('T',' ')}</td>
          </tr>)}</tbody>
        </table></div>
      </details>
    </>}
  </section>;
}
