create table public."comfyTR_gpu_rentals" (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id),
 profile text not null check(profile in ('standard','enhanced')), fast boolean not null,
 hourly_cents numeric not null check(hourly_cents>0 and hourly_cents<=125 and (fast or hourly_cents<=50)),
 choice jsonb not null, status text not null default 'quote' check(status in ('quote','active','releasing','closed')),
 created_at timestamptz not null default now(), instance_started_at timestamptz,
 idle_since timestamptz, hold_cents bigint not null default 0 check(hold_cents>=0),
 rounding_credit numeric not null default 0 check(rounding_credit>=0 and rounding_credit<1),
 current_job uuid references public."comfyTR_render_jobs"(id), job_since timestamptz,
 release_requested boolean not null default false
);
create unique index "comfyTR_one_live_rental" on public."comfyTR_gpu_rentals"(owner_id) where status in ('active','releasing');
alter table public."comfyTR_gpu_rentals" enable row level security;
revoke all on public."comfyTR_gpu_rentals" from public, anon, authenticated;
grant all on public."comfyTR_gpu_rentals" to service_role;
alter table public."comfyTR_render_jobs" add column rental_charge_cents bigint, add column rental_story_run_id uuid references public."comfyTR_story_runs"(id), add foreign key(gpu_rental_id) references public."comfyTR_gpu_rentals"(id);
alter table public."comfyTR_story_runs" add column gpu_rental_id uuid references public."comfyTR_gpu_rentals"(id);

alter table public."comfyTR_story_runs" drop constraint "comfyTR_story_runs_status_check",
 add constraint "comfyTR_story_runs_status_check" check (status in ('running','stopped','completed','failed','paused_funds'));
alter table public."comfyTR_story_runs" add column spend_limit_cents bigint check(spend_limit_cents>0),
 add column rental_spent_cents bigint not null default 0;

-- Settle each phase under the rental row lock. A provider failure refunds that
-- clip's entire hold. The platform absorbs any render time beyond its hold.
create function public."comfyTR_rental_wallet"(rental_uuid uuid, requested_hold bigint, charge numeric)
returns bigint language plpgsql security invoker set search_path=public,pg_temp as $$
declare r "comfyTR_gpu_rentals"; cost bigint; available bigint; difference bigint;
begin
 select * into strict r from "comfyTR_gpu_rentals" where id=rental_uuid for update;
 if requested_hold<0 or charge<0 then raise exception 'Invalid rental accounting'; end if;
 -- Carry sub-cent overpayment into the next phase, including idle intervals.
 charge:=least(charge,r.hold_cents);
 cost:=greatest(0,ceil(charge-r.rounding_credit));
 difference:=r.hold_cents-cost-requested_hold;
 insert into "comfyTR_wallets"(owner_id) values(r.owner_id) on conflict do nothing;
 select balance_cents into available from "comfyTR_wallets" where owner_id=r.owner_id for update;
 if available+difference<0 then raise exception 'INSUFFICIENT_FUNDS:%',-(available+difference); end if;
 update "comfyTR_wallets" set balance_cents=balance_cents+difference,reserved_cents=reserved_cents+requested_hold-r.hold_cents,updated_at=now()
 where owner_id=r.owner_id;
 update "comfyTR_gpu_rentals" set hold_cents=requested_hold,rounding_credit=r.rounding_credit+cost-charge where id=r.id;
 if difference<>0 or cost>0 then
 insert into "comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,description)
 values(r.owner_id,case when requested_hold>r.hold_cents then 'render_reserve' else 'render_settlement' end,
 difference,requested_hold-r.hold_cents,'Dedicated GPU '||r.id||': '||cost||' cents charged');
 end if;
 return cost;
end $$;

create function public."comfyTR_attach_rental"(rental_uuid uuid,owner_uuid uuid,job_uuid uuid, apply_to_story boolean default false)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r "comfyTR_gpu_rentals"; j "comfyTR_render_jobs"; cost numeric:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('clipweave-shared-render-admission',0));
 select * into strict r from "comfyTR_gpu_rentals" where id=rental_uuid and owner_id=owner_uuid for update;
 select * into strict j from "comfyTR_render_jobs" where id=job_uuid and owner_id=owner_uuid for update;
 if r.current_job=j.id and j.gpu_rental_id=r.id then return; end if;
 if r.status not in ('active','quote') or r.release_requested or (r.status='quote' and r.created_at<now()-interval '3 minutes')
 then raise exception 'Rental quote expired. Refresh the offer.'; end if;
 if j.render_profile<>r.profile or (j.gpu_rental_id is not null and j.gpu_rental_id<>r.id) or
   (j.status<>'submitting' and (j.status<>'queued' or coalesce(j.runpod_job_id,'') !~ '^vast:(waiting|dispatching):'))
 then raise exception 'Clip has started or is unavailable for this rental.'; end if;
 if j.gpu_rental_id is null and j.runpod_job_id like 'vast:dispatching:%' then raise exception 'QUEUE_SETTLING'; end if;
 if apply_to_story then
  update "comfyTR_story_runs" set gpu_rental_id=r.id where owner_id=owner_uuid and project_id=j.project_id and active_clip_id=j.clip_id and status='running';
 end if;
 if r.current_job is not null or exists(select 1 from "comfyTR_render_jobs" other where other.gpu_rental_id=r.id
   and other.status in ('submitting','queued','running') and (other.created_at,other.id)<(j.created_at,j.id)) then
  update "comfyTR_render_jobs" set gpu_rental_id=r.id where id=j.id;
  return;
 end if;
 if r.idle_since is not null then
  if r.idle_since<=now()-interval '20 minutes' then raise exception 'Rental expired. Refresh the offer.'; end if;
  cost:=extract(epoch from (now()-r.idle_since))*r.hourly_cents/3600;
 end if;
 if exists(select 1 from "comfyTR_story_runs" where owner_id=owner_uuid and project_id=j.project_id and status='running'
   and gpu_rental_id=r.id and spend_limit_cents is not null and rental_spent_cents+ceil(r.hourly_cents)>spend_limit_cents)
 then raise exception 'Story spending limit reached.'; end if;
 perform "comfyTR_rental_wallet"(r.id,ceil(r.hourly_cents)::bigint,cost);
 update "comfyTR_gpu_rentals" set status='active',current_job=j.id,job_since=now(),idle_since=null where id=r.id;
 update "comfyTR_render_jobs" set gpu_rental_id=r.id,
 shared_admitted_at=case when j.status='queued' and r.status='quote' and j.gpu_rental_id is null then j.shared_admitted_at end,
 rental_story_run_id=(select id from "comfyTR_story_runs" where owner_id=owner_uuid and project_id=j.project_id and status='running' and gpu_rental_id=r.id),
 gpu_upgrade_pending=(j.status='queued' and r.status='quote' and j.gpu_rental_id is null) where id=j.id;
end $$;

create function public."comfyTR_tick_rental"(rental_uuid uuid)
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
   cost:=greatest(0,extract(epoch from(finished-greatest(r.job_since,r.instance_started_at)))*r.hourly_cents/3600);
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
revoke all on function public."comfyTR_rental_wallet"(uuid,bigint,numeric), public."comfyTR_attach_rental"(uuid,uuid,uuid,boolean),public."comfyTR_tick_rental"(uuid) from public,anon,authenticated;
grant execute on function public."comfyTR_attach_rental"(uuid,uuid,uuid,boolean),public."comfyTR_tick_rental"(uuid) to service_role;

create function public."comfyTR_unavailable_rental"(rental_uuid uuid,job_uuid uuid,provider_failure boolean default false)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r "comfyTR_gpu_rentals";
begin
 select * into strict r from "comfyTR_gpu_rentals" where id=rental_uuid for update;
 if r.current_job is distinct from job_uuid or (r.instance_started_at is not null and not provider_failure)
 or not exists(select 1 from "comfyTR_render_jobs" where id=job_uuid and status='queued' and runpod_job_id ~ '^vast:(waiting|dispatching):') then return; end if;
 perform "comfyTR_rental_wallet"(r.id,0,0);
 update "comfyTR_gpu_rentals" set status='releasing',current_job=null where id=r.id;
 update "comfyTR_render_jobs" set gpu_rental_id=null,gpu_upgrade_pending=false where gpu_rental_id=r.id and status in ('submitting','queued');
 update "comfyTR_story_runs" set gpu_rental_id=null where gpu_rental_id=r.id and status='running';
end $$;
revoke all on function public."comfyTR_unavailable_rental"(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public."comfyTR_unavailable_rental"(uuid,uuid,boolean) to service_role;


create function public."comfyTR_confirm_gpu_allocation"(rental_uuid uuid, rate_cents numeric)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r "comfyTR_gpu_rentals";
begin
 perform pg_advisory_xact_lock(hashtextextended('clipweave-shared-render-admission',0));
 select * into strict r from "comfyTR_gpu_rentals" where id=rental_uuid for update;
 if r.status<>'active' then return; end if;
 if rate_cents<=0 or rate_cents>r.hourly_cents then raise exception 'GPU rate exceeds the accepted quote'; end if;
 update "comfyTR_gpu_rentals" set instance_started_at=coalesce(instance_started_at,now()), hourly_cents=rate_cents where id=r.id;
 update "comfyTR_render_jobs" set gpu_upgrade_pending=false,shared_admitted_at=null where id=r.current_job;
end $$;
revoke all on function public."comfyTR_confirm_gpu_allocation"(uuid,numeric) from public,anon,authenticated;
grant execute on function public."comfyTR_confirm_gpu_allocation"(uuid,numeric) to service_role;

create function public."comfyTR_release_gpu_rental"(rental_uuid uuid,owner_uuid uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r "comfyTR_gpu_rentals";
begin
 select * into strict r from "comfyTR_gpu_rentals" where id=rental_uuid and owner_id=owner_uuid for update;
 update "comfyTR_gpu_rentals" set release_requested=true where id=r.id;
 update "comfyTR_story_runs" set gpu_rental_id=null where owner_id=owner_uuid and gpu_rental_id=r.id and status='running';
 update "comfyTR_render_jobs" set gpu_rental_id=null,gpu_upgrade_pending=false where owner_id=owner_uuid and gpu_rental_id=r.id
 and status in ('submitting','queued') and id is distinct from r.current_job;
end $$;
revoke all on function public."comfyTR_release_gpu_rental"(uuid,uuid) from public,anon,authenticated;
grant execute on function public."comfyTR_release_gpu_rental"(uuid,uuid) to service_role;
