-- Operational history is server-only. Never persist worker credentials or raw logs.
create table public."comfyTR_vast_worker_events" (
  id bigint generated always as identity primary key,
  event_key text not null unique,
  occurred_at timestamptz not null default now(),
  profile text not null check (profile in ('standard', 'enhanced')),
  event text not null,
  instance_id bigint,
  duration_ms bigint check (duration_ms >= 0),
  estimated_cost_usd numeric check (estimated_cost_usd >= 0),
  observed_seconds numeric check (observed_seconds >= 0),
  unpriced_seconds numeric check (unpriced_seconds >= 0),
  details jsonb not null default '{}'::jsonb
);
create index comfytr_vast_worker_events_time on public."comfyTR_vast_worker_events" (occurred_at desc, id desc);
create index comfytr_vast_worker_events_instance on public."comfyTR_vast_worker_events" (instance_id, occurred_at desc);
alter table public."comfyTR_vast_worker_events" enable row level security;
revoke all on public."comfyTR_vast_worker_events" from public, anon, authenticated;
grant select, insert on public."comfyTR_vast_worker_events" to service_role;
grant usage, select on sequence public."comfyTR_vast_worker_events_id_seq" to service_role;
