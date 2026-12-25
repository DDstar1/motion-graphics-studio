-- Shared production debug log. Publicly writable by design (owner decision,
-- 2026-12-07): anything holding the publishable key — browser, server, GPU
-- workers — can insert rows with a plain REST POST. Rows are NOT readable by
-- anon/authenticated; only the service role (dashboard, MCP, server) reads them.

create table public."comfyTR_debug_logs" (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  source text not null default 'unknown',
  event text not null,
  level text not null default 'info',
  job_id text,
  data jsonb not null default '{}'::jsonb,
  constraint comfytr_debug_logs_source_len check (char_length(source) <= 100),
  constraint comfytr_debug_logs_event_len check (char_length(event) <= 200),
  constraint comfytr_debug_logs_level check (level in ('debug', 'info', 'warn', 'error')),
  constraint comfytr_debug_logs_job_len check (job_id is null or char_length(job_id) <= 100),
  -- Keep a single public insert from bloating the table.
  constraint comfytr_debug_logs_data_size check (pg_column_size(data) <= 32768)
);

create index comfytr_debug_logs_time on public."comfyTR_debug_logs" (created_at desc);
create index comfytr_debug_logs_job on public."comfyTR_debug_logs" (job_id, created_at desc) where job_id is not null;
create index comfytr_debug_logs_source on public."comfyTR_debug_logs" (source, created_at desc);

alter table public."comfyTR_debug_logs" enable row level security;
revoke all on public."comfyTR_debug_logs" from public, anon, authenticated;
grant insert (source, event, level, job_id, data) on public."comfyTR_debug_logs" to anon, authenticated;

create policy "comfyTR debug logs public insert"
  on public."comfyTR_debug_logs" for insert to anon, authenticated
  with check (true);

-- Retention: keep 14 days.
select cron.schedule('clipweave-debug-log-retention', '17 3 * * *', $schedule$
  delete from public."comfyTR_debug_logs" where created_at < now() - interval '14 days';
$schedule$);
