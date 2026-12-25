-- Fixed clip pricing: charge a flat rate per clip instead of GPU-time billing.
begin;

alter table public."comfyTR_render_jobs"
  add column fixed_charge_cents integer check (fixed_charge_cents >= 0);

-- Override tick_rental to use the job's fixed charge when set, falling back to
-- time-based billing for legacy jobs that predate this migration.
create or replace function public."comfyTR_tick_rental"(rental_uuid uuid)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare r "comfyTR_gpu_rentals"; j "comfyTR_render_jobs"; cost numeric:=0; keep bigint; finished timestamptz;
begin
 select * into strict r from "comfyTR_gpu_rentals" where id=rental_uuid for update;
 if r.status<>'active' then return r.status; end if;
 if r.current_job is not null then
  select * into strict j from "comfyTR_render_jobs" where id=r.current_job;
  if j.status not in ('completed','failed','cancelled') then return 'active'; end if;
  finished:=least(now(),coalesce(j.completed_at,j.updated_at,now()));
  if j.status='completed' and r.instance_started_at is not null then
   if j.fixed_charge_cents is not null then
    cost:=j.fixed_charge_cents;
   else
    cost:=greatest(0,extract(epoch from(finished-greatest(r.job_since,r.instance_started_at)))*r.hourly_cents/3600);
   end if;
  end if;
  keep:=ceil(r.hourly_cents/3);
  begin
   if r.release_requested or r.instance_started_at is null or j.status<>'completed' then keep:=0; end if;
   cost:="comfyTR_rental_wallet"(r.id,keep,cost);
  exception when raise_exception then
   if sqlerrm not like 'INSUFFICIENT_FUNDS:%' then raise; end if;
   keep:=0; cost:="comfyTR_rental_wallet"(r.id,0,cost);
  end;
  update "comfyTR_render_jobs" set rental_charge_cents=least(cost,r.hold_cents) where id=j.id;
  update "comfyTR_story_runs" set rental_spent_cents=rental_spent_cents+least(cost,r.hold_cents)
    where id=j.rental_story_run_id and owner_id=r.owner_id;
  update "comfyTR_gpu_rentals" set current_job=null,job_since=null,idle_since=finished,
    status=case when keep=0 then 'releasing' else 'active' end where id=r.id;
  if keep=0 then return 'releasing'; end if;
  r.idle_since:=finished;
 end if;
 if r.release_requested or r.idle_since<=now()-interval '20 minutes' then
  perform "comfyTR_rental_wallet"(r.id,0,greatest(0,extract(epoch from(least(now(),r.idle_since+interval '20 minutes')-r.idle_since))*r.hourly_cents/3600));
  update "comfyTR_gpu_rentals" set status='releasing' where id=r.id;
  return 'releasing';
 end if;
 return 'active';
end $$;

commit;
