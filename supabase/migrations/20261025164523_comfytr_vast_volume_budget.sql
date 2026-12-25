-- One global lease coordinates Standard, Enhanced and operator allocations.
-- Ambiguous provider requests retain their durable budget reservation.
create table public."comfyTR_vast_volume_budget" (
  id text primary key check (id = 'models'),
  budget_usd numeric not null default 35 check (budget_usd >= 0 and budget_usd <= 35),
  state jsonb not null default '{"version":1,"known":{},"reservations":{}}'::jsonb
    check (jsonb_typeof(state) = 'object'),
  lease_token uuid,
  lease_until timestamptz not null default '-infinity',
  updated_at timestamptz not null default now()
);
alter table public."comfyTR_vast_volume_budget" enable row level security;
revoke all on public."comfyTR_vast_volume_budget" from public, anon, authenticated;
grant select, insert, update on public."comfyTR_vast_volume_budget" to service_role;
insert into public."comfyTR_vast_volume_budget" (id) values ('models');
