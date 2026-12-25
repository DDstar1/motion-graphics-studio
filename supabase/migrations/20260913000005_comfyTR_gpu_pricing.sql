begin;

-- Operator-maintained prices. Add or edit one row per GPU model shown by the
-- RunPod worker; prices are cents per GPU hour, never fetched dynamically.
create table public."comfyTR_gpu_pricing" (
  gpu_model text primary key,
  rate_cents_per_hour numeric not null check (rate_cents_per_hour >= 0),
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public."comfyTR_gpu_pricing" enable row level security;
revoke all on public."comfyTR_gpu_pricing" from public, anon, authenticated;
grant select on public."comfyTR_gpu_pricing" to authenticated;
grant all on public."comfyTR_gpu_pricing" to service_role;
create policy "Authenticated users can read GPU pricing"
  on public."comfyTR_gpu_pricing" for select to authenticated using (true);

-- The rate is known only after RunPod assigns a worker, so snapshot both the
-- actual model and the operator-configured rate at completion.
alter table public."comfyTR_render_jobs"
  add column gpu_model text;

commit;