-- Dedicated GPU rentals now stop billing and release the instance after ten
-- minutes without another job. This replaces the already-applied rental tick
-- function without editing its original migration.
create or replace function public."comfyTR_attach_rental"(rental_uuid uuid,owner_uuid uuid,job_uuid uuid, apply_to_story boolean default false)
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
  if r.idle_since<=now()-interval '10 minutes' then raise exception 'Rental expired. Refresh the offer.'; end if;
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
 if r.release_requested or r.idle_since<=now()-interval '10 minutes' then
  perform "comfyTR_rental_wallet"(r.id,0,greatest(0,extract(epoch from(least(now(),r.idle_since+interval '10 minutes')-r.idle_since))*r.hourly_cents/3600));
  update "comfyTR_gpu_rentals" set status='releasing' where id=r.id;
  return 'releasing';
 end if;
 return 'active';
end $$;

revoke all on function public."comfyTR_attach_rental"(uuid,uuid,uuid,boolean),public."comfyTR_tick_rental"(uuid) from public,anon,authenticated;
grant execute on function public."comfyTR_attach_rental"(uuid,uuid,uuid,boolean),public."comfyTR_tick_rental"(uuid) to service_role;
