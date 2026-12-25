'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type { summarizeStandbyEvents, WorkerEvent } from '@/lib/vast-standby-metrics';
import type { VastVolumeBudgetSummary } from '@/lib/vast-volume-budget';
import styles from './admin-dashboard.module.css';

type Data = {
  summary: ReturnType<typeof summarizeStandbyEvents>;
  logs: (WorkerEvent & { id: number; profile: string })[];
  next_before: string | null;
  model_volume_budget?: { available: boolean; summary: VastVolumeBudgetSummary | null };
  model_preparation?: { available: boolean; enabled: boolean; checked_at: string | null; status: string; message: string;
    source?: { provider: 'r2'; prefix: string } | null };
};
const money = (value: number | null) => value === null ? 'Not recorded' : `$${value.toFixed(4)}`;
const minutes = (seconds: number | null) => seconds === null ? 'Not recorded' : `${(seconds / 60).toFixed(1)} min`;
const label = (value: string) => value.replaceAll('_', ' ');
const when = (value: string | null | undefined) => value ? new Date(value).toLocaleString() : 'Not recorded';
const detail = (value: unknown) => typeof value === 'object' ? JSON.stringify(value) : String(value);

export function AdminOperationalHistory() {
  const [days, setDays] = useState('30');
  const [refresh, setRefresh] = useState(0);
  const [cursors, setCursors] = useState<string[]>([]);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const cursor = cursors.at(-1);
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setLoading(true); setError(''); setData(null);
      void (async () => {
        try {
          const session = await supabase?.auth.getSession();
          const token = session?.data.session?.access_token;
          if (!token) throw new Error('Sign in with the owner account.');
          const params = new URLSearchParams({ days });
          if (cursor) params.set('before', cursor);
          const response = await fetch(`/api/admin/vast-standby?${params}`, {
            headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal,
          });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error ?? 'Operational history is unavailable.');
          if (!controller.signal.aborted) setData(body);
        } catch (reason) {
          if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Operational history is unavailable.');
        } finally { if (!controller.signal.aborted) setLoading(false); }
      })();
    });
    return () => controller.abort();
  }, [days, cursor, refresh]);
  return <div className={styles.admin}>
    <div className={styles.heading}>
      <div><span className={styles.eyebrow}>Vast workers</span><h1>Operational history</h1><p>Model-storage checks, cached models, worker replacements and GPU costs.</p></div>
      <div className={styles.controls}>
        <label>Period<select value={days} onChange={event => { setDays(event.target.value); setCursors([]); }}>
          <option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </select></label>
        <button type="button" aria-label="Refresh operational history" disabled={loading} onClick={() => { setCursors([]); setRefresh(value => value + 1); }}><RefreshCw size={18} /></button>
      </div>
    </div>
    {loading && <p role="status">Loading operational history…</p>}
    {error && <p className={styles.warning} role="alert">{error}</p>}
    {data && <>
      <section className={styles.metrics} aria-label="Worker availability metrics">
        <div><span>Model-storage checker</span><strong>{data.model_preparation?.available
          ? data.model_preparation.enabled ? label(data.model_preparation.status) : 'Disabled' : 'Not available'}</strong>
          <small>{data.model_preparation?.message ?? 'Preparation status unavailable.'} Last check: {when(data.model_preparation?.checked_at)}</small>
          {data.model_preparation?.source && <small>Source: R2 · {data.model_preparation.source.prefix}</small>}</div>
        <div><span>Retained storage budget</span><strong>{data.model_volume_budget?.summary
          ? `${money(data.model_volume_budget.summary.projected_monthly_usd)} / ${money(data.model_volume_budget.summary.limit_usd)}`
          : 'Not available'}</strong><small>{data.model_volume_budget?.summary
            ? `${money(data.model_volume_budget.summary.remaining_monthly_usd)} remaining · 31-day estimate including pending allocations`
            : 'New volume creation requires verified pricing.'}</small></div>
        <div><span>Workers replaced</span><strong>{data.summary.replacements}</strong><small>{data.summary.replacements_per_day === null ? 'Collecting history' : `${data.summary.replacements_per_day.toFixed(2)} per day observed`}</small></div>
        <div><span>Average cold startup</span><strong>{minutes(data.summary.average_cold_start_seconds)}</strong><small>{data.summary.cold_starts_measured} measured starts</small></div>
        <div><span>Average resume</span><strong>{minutes(data.summary.average_resume_seconds)}</strong><small>{data.summary.resumes_measured} measured resumes</small></div>
        <div><span>Estimated standby spend</span><strong>{money(data.summary.estimated_standby_cost_usd)}</strong><small>{money(data.summary.average_cost_per_observed_standby_hour_usd)} per observed standby hour</small></div>
      </section>
      <p className={styles.warning}>{data.summary.cost_note} Covered: {(data.summary.observed_standby_seconds / 3600).toFixed(2)} worker-hours. Unpriced: {(data.summary.unpriced_standby_seconds / 3600).toFixed(2)} worker-hours.</p>
      <section aria-label="Latest worker observations"><h2>Latest worker observations</h2>
        <p>Availability is a marketplace snapshot. GPU readiness is recorded separately when verified during preparation or a render.</p>
        {data.summary.workers.length === 0 ? <p>No current worker observations in this period.</p> : <div className={styles.tableWrap}><table>
          <thead><tr><th scope="col">Worker / State</th><th scope="col">GPU availability</th><th scope="col">Cached model files</th><th scope="col">Last GPU ready</th><th scope="col">Provider hourly prices</th></tr></thead>
          <tbody>{data.summary.workers.map(worker => <tr key={worker.instance_id}>
            <td>{worker.instance_id}<small>{worker.profile} · {label(worker.status)}</small><small>Observed {when(worker.observed_at)}</small></td>
            <td>{label(worker.availability)}<small>{label(worker.availability_reason)}</small><small>{when(worker.availability_at)}</small></td>
            <td>{label(worker.inventory_state)}<small>{worker.present_files === null ? 'File count not recorded' : `${worker.present_files} / ${worker.expected_files ?? '?'} expected files`}{worker.model_bytes === null ? '' : ` · ${(worker.model_bytes / 1e9).toFixed(2)} GB`}</small><small>{when(worker.inventory_at)}</small></td>
            <td>{when(worker.last_runtime_ready_at)}</td>
            <td>{money(worker.total_hourly_usd)} total<small>GPU {money(worker.gpu_hourly_usd)} · storage {money(worker.storage_hourly_usd)}</small><small>Quoted {when(worker.price_at)}</small></td>
          </tr>)}</tbody>
        </table></div>}
      </section>
      <section aria-label="Provider reported worker charges"><h2>Provider reported worker charges</h2>
        <div className={styles.metrics}>
          <div><span>Whole worker charges</span><strong>{money(data.summary.provider_billed_total_usd)}</strong><small>{data.summary.provider_billing_worker_days} worker-days reported</small></div>
          <div><span>GPU charges</span><strong>{money(data.summary.provider_billed_gpu_usd)}</strong></div>
          <div><span>Storage charges</span><strong>{money(data.summary.provider_billed_storage_usd)}</strong></div>
          <div><span>Network charges</span><strong>{money(data.summary.provider_billed_network_usd)}</strong></div>
        </div>
        <p className={styles.warning}>{data.summary.billing_note} Last report: {when(data.summary.provider_billing_reported_at)}. {data.summary.provider_billing_incomplete_worker_days > 0 && `${data.summary.provider_billing_incomplete_worker_days} worker-days have incomplete billing results.`}</p>
      </section>
      <p>{data.summary.checks} checks · {data.summary.checks_skipped} checks skipped · {data.summary.resume_requests} resume requests · {data.summary.resume_retries} resume retries · {data.summary.replacement_requests} replacement requests</p>
      <section aria-label="Worker event history"><h2>Process log</h2>
        {data.logs.length === 0 ? <p>No operational history has been recorded in this period.</p> : <div className={styles.tableWrap}><table>
          <thead><tr><th scope="col">Time</th><th scope="col">Event</th><th scope="col">Pool / Worker</th><th scope="col">Duration</th><th scope="col">Estimated cost</th><th scope="col">Details</th></tr></thead>
          <tbody>{data.logs.map(event => <tr key={event.id}>
            <td>{when(event.occurred_at)}</td>
            <td>{label(event.event)}</td><td>{event.profile}<small>{event.instance_id ?? 'Pool'}</small></td>
            <td>{minutes(event.duration_ms == null ? null : event.duration_ms / 1000)}</td>
            <td>{money(event.estimated_cost_usd ?? null)}</td>
            <td>{Object.entries(event.details ?? {}).filter(([, value]) => value !== null).map(([key, value]) => `${label(key)}: ${detail(value)}`).join(' · ') || '—'}</td>
          </tr>)}</tbody>
        </table></div>}
        <div className={styles.pagination}>
          <button type="button" disabled={loading || !cursors.length} onClick={() => setCursors(value => value.slice(0, -1))}>Newer entries</button>
          <span>Page {cursors.length + 1}</span>
          <button type="button" disabled={loading || !data.next_before} onClick={() => { if (data.next_before) setCursors(value => [...value, data.next_before!]); }}>Older entries</button>
        </div>
      </section>
    </>}
  </div>;
}
