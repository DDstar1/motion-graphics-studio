-- Serialize provider allocation across app processes, retaining uncertain outcomes.
create table public."comfyTR_motion_worker_leases" (
  endpoint_id bigint primary key check (endpoint_id > 0),
  lease_token uuid,
  lease_until timestamptz not null default '-infinity',
  instance_id bigint,
  rental_pending boolean not null default false
);
alter table public."comfyTR_motion_worker_leases" enable row level security;
revoke all on public."comfyTR_motion_worker_leases" from public, anon, authenticated;
grant select, insert, update on public."comfyTR_motion_worker_leases" to service_role;

create function public."comfyTR_claim_motion_worker"(endpoint bigint, token uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result public."comfyTR_motion_worker_leases";
begin
  insert into public."comfyTR_motion_worker_leases"(endpoint_id) values(endpoint) on conflict do nothing;
  update public."comfyTR_motion_worker_leases" set lease_token=token, lease_until=clock_timestamp()+interval '10 minutes'
    where endpoint_id=endpoint and lease_until<clock_timestamp() returning * into result;
  if not found then return null; end if;
  return to_jsonb(result);
end $$;
revoke all on function public."comfyTR_claim_motion_worker"(bigint,uuid) from public,anon,authenticated;
grant execute on function public."comfyTR_claim_motion_worker"(bigint,uuid) to service_role;
