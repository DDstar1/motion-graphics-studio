-- Storage preparation has its own lease so cron cannot hold up render recovery.
create table public."comfyTR_vast_model_preparation" (
  id text primary key check (id = 'models'),
  enabled boolean not null default true,
  state jsonb not null default '{"version":1}'::jsonb check (jsonb_typeof(state) = 'object'),
  checked_at timestamptz not null default '-infinity',
  lease_token uuid,
  lease_until timestamptz not null default '-infinity'
);

alter table public."comfyTR_vast_model_preparation" enable row level security;
revoke all on public."comfyTR_vast_model_preparation" from public, anon, authenticated;
grant select, insert, update on public."comfyTR_vast_model_preparation" to service_role;

insert into public."comfyTR_vast_model_preparation" (id) values ('models');
