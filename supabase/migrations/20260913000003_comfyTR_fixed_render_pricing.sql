begin;

-- A deliberately fixed estimate that the operator changes in Supabase when
-- the endpoint configuration or commercial assumptions change. It is not
-- derived from the GPU that happened to execute a job.
create table public."comfyTR_pricing_settings" (
  pricing_key text primary key check (pricing_key = 'runpod_render'),
  rate_cents_per_hour numeric not null check (rate_cents_per_hour >= 0),
  updated_at timestamptz not null default now()
);

insert into public."comfyTR_pricing_settings" (pricing_key, rate_cents_per_hour)
values ('runpod_render', 58)
on conflict (pricing_key) do nothing;

alter table public."comfyTR_pricing_settings" enable row level security;
revoke all on public."comfyTR_pricing_settings" from public, anon, authenticated;
grant select on public."comfyTR_pricing_settings" to authenticated;
grant all on public."comfyTR_pricing_settings" to service_role;

-- Preserve the configured price which applied when a job was accepted. Later
-- edits to the settings row must never rewrite historical cost estimates.
alter table public."comfyTR_render_jobs"
  add column rate_snapshot_cents_per_hour numeric check (rate_snapshot_cents_per_hour >= 0);

create or replace function public."comfyTR_touch_pricing_settings"()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger "comfyTR_pricing_settings_updated"
before update on public."comfyTR_pricing_settings"
for each row execute function public."comfyTR_touch_pricing_settings"();

commit;