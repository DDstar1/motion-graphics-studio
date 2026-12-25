-- Owner decision 2026-12-18: Standard account GPUs may cost up to $1.00/hour
-- (was 70 cents). Fast keeps its $1.25/hour limit.
alter table public."comfyTR_gpu_rentals"
  drop constraint "comfyTR_gpu_rentals_check",
  add constraint "comfyTR_gpu_rentals_check"
    check (hourly_cents > 0 and hourly_cents <= 125 and (fast or hourly_cents <= 100));

create or replace function public."comfyTR_ensure_account_gpu"(
  owner_uuid uuid, job_uuid uuid, requested_profile text, requested_fast boolean,
  rental_choice jsonb default null
) returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  r "comfyTR_gpu_rentals";
  j "comfyTR_render_jobs";
  rate numeric;
  original_marker text;
begin
  -- Same short admission lock as attach_rental; no provider calls run in this transaction.
  perform pg_advisory_xact_lock(hashtextextended('clipweave-shared-render-admission',0));
  select * into strict j from "comfyTR_render_jobs"
    where id=job_uuid and owner_id=owner_uuid for update;
  if j.render_profile<>requested_profile then raise exception 'GPU profile does not match this clip.'; end if;
  select * into r from "comfyTR_gpu_rentals"
    where owner_id=owner_uuid and status in ('active','releasing') for update;
  if found then
    if r.status='releasing' or r.release_requested then
      raise exception 'Your previous GPU is shutting down. Please retry shortly.';
    end if;
    if r.profile<>requested_profile or r.fast<>requested_fast then
      raise exception 'Finish or release your existing GPU before changing generation settings.';
    end if;
  else
    if rental_choice is null then raise exception 'Refresh the available GPU offer and retry.'; end if;
    rate:=(rental_choice->'offer'->>'dph_total')::numeric*100;
    if rate is null or rate<=0 or rate>(case when requested_fast then 125 else 100 end) then
      raise exception 'GPU offer exceeds the generation price limit.';
    end if;
    insert into "comfyTR_gpu_rentals"(owner_id,profile,fast,hourly_cents,choice)
      values(owner_uuid,requested_profile,requested_fast,rate,rental_choice) returning * into r;
  end if;
  -- Already-claimed legacy jobs can change routing before any provider submission.
  -- Keep the dispatch claim intact after the atomic attachment.
  original_marker:=j.runpod_job_id;
  if j.status='queued' and original_marker like 'vast:dispatching:%' then
    update "comfyTR_render_jobs" set runpod_job_id='vast:waiting:'||j.id where id=j.id;
  end if;
  perform "comfyTR_attach_rental"(r.id,owner_uuid,j.id,true);
  update "comfyTR_render_jobs" set shared_admitted_at=null,gpu_upgrade_pending=false,
    runpod_job_id=original_marker where id=j.id;
  return r.id;
end $$;
revoke all on function public."comfyTR_ensure_account_gpu"(uuid,uuid,text,boolean,jsonb) from public,anon,authenticated;
grant execute on function public."comfyTR_ensure_account_gpu"(uuid,uuid,text,boolean,jsonb) to service_role;
