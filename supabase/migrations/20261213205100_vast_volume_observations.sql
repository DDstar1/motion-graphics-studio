-- One snapshot per UTC day and physical machine, regardless of GPU count.
create table public."comfyTR_vast_volume_observations" (
  machine_id bigint not null check (machine_id > 0),
  observed_day date not null,
  observed_at timestamptz not null,
  gpu_name text,
  available_gb integer check (available_gb >= 0),
  usd_per_gb_30d numeric check (usd_per_gb_30d >= 0),
  primary key (observed_day, machine_id),
  check (observed_day = (observed_at at time zone 'UTC')::date),
  check ((available_gb is null) = (usd_per_gb_30d is null))
);
alter table public."comfyTR_vast_volume_observations" enable row level security;
revoke all on public."comfyTR_vast_volume_observations" from public, anon, authenticated;
grant select, insert, update on public."comfyTR_vast_volume_observations" to service_role;
create index on public."comfyTR_vast_volume_observations" (machine_id, observed_at desc);

create function public."comfyTR_latest_volume_quotes"(since_at timestamptz, until_at timestamptz)
returns setof public."comfyTR_vast_volume_observations"
language sql stable security invoker set search_path = '' as $$
  select distinct on (machine_id) *
  from public."comfyTR_vast_volume_observations"
  where observed_at >= since_at and observed_at <= until_at
  order by machine_id, observed_at desc
$$;
revoke all on function public."comfyTR_latest_volume_quotes"(timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public."comfyTR_latest_volume_quotes"(timestamptz,timestamptz) to service_role;
