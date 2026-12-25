-- Describe/Enhance workers are now rented directly by the app (like the video
-- render workers) instead of through Vast's serverless autoscaler. This row is
-- the allocation lease that stops two concurrent requests from renting two
-- machines, and keeps machines that failed to boot out of the next pick.
create table if not exists public."comfyTR_tool_worker_allocation" (
  pool text primary key check (pool in ('tools')),
  state jsonb not null default '{}'::jsonb,
  lease_token uuid,
  lease_until timestamptz not null default '-infinity'
);

insert into public."comfyTR_tool_worker_allocation" (pool) values ('tools')
  on conflict (pool) do nothing;

alter table public."comfyTR_tool_worker_allocation" enable row level security;
revoke all on public."comfyTR_tool_worker_allocation" from public, anon, authenticated;
grant select, insert, update, delete on public."comfyTR_tool_worker_allocation" to service_role;

-- Idle tool workers are destroyed by /api/cron/tool-workers. Call it every two
-- minutes, but only while tool jobs were active recently (a worker can only
-- exist shortly after a job), so there is no idle traffic otherwise.
select cron.schedule('clipweave-tool-worker-sweep', '*/2 * * * *', $cmd$
select net.http_get(
  url := 'https://www.clipweave.xyz/api/cron/tool-workers',
  headers := '{"Content-Type":"application/json"}'::jsonb,
  timeout_milliseconds := 60000
)
where exists (select 1 from public."comfyTR_tool_jobs" where updated_at > now() - interval '3 hours');
$cmd$);
