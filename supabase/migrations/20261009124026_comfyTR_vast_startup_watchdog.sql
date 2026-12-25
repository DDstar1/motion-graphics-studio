create table public."comfyTR_vast_startup_watchdog" (
  profile text primary key check (profile in ('standard', 'enhanced')),
  state jsonb not null default '{}'::jsonb,
  lease_token uuid,
  lease_until timestamptz not null default '-infinity',
  checked_at timestamptz not null default '-infinity'
);
alter table public."comfyTR_vast_startup_watchdog" enable row level security;
revoke all on public."comfyTR_vast_startup_watchdog" from public, anon, authenticated;
grant select, insert, update, delete on public."comfyTR_vast_startup_watchdog" to service_role;
