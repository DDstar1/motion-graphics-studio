-- The admission timestamp is independent of worker_metadata, which dispatch polls replace.
alter table public."comfyTR_render_jobs" add column gpu_rental_id uuid, add column gpu_upgrade_pending boolean not null default false;
alter table public."comfyTR_render_jobs" add column if not exists shared_admitted_at timestamptz;
create index if not exists "comfyTR_shared_last_turn" on public."comfyTR_render_jobs"(owner_id, shared_admitted_at desc) where shared_admitted_at is not null;

create or replace function public."comfyTR_shared_gpu_turn"(job_uuid uuid)
returns table(admitted boolean, jobs_ahead integer, wait_seconds integer)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ahead integer;
  occupied integer;
  seconds_per_clip numeric;
  remaining_active numeric;
  starting boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('clipweave-shared-render-admission', 0));
  if exists(select 1 from "comfyTR_render_jobs" where id=job_uuid and status='queued' and shared_admitted_at is not null) then
    if exists(select 1 from "comfyTR_render_jobs" where id=job_uuid and gpu_upgrade_pending) then
      perform "comfyTR_unavailable_rental"((select gpu_rental_id from "comfyTR_render_jobs" where id=job_uuid),job_uuid);
    end if;
    return query select true, 0, 0;
    return;
  end if;
  select percentile_cont(0.5) within group(order by sample.seconds) into seconds_per_clip
  from (select runtime_ms / 1000.0 as seconds from "comfyTR_render_jobs"
        where status='completed' and runpod_job_id like 'vast:%' and runtime_ms > 0
        order by completed_at desc limit 20) sample;

  select count(*)::integer, sum(greatest(0, seconds_per_clip - extract(epoch from
    (now() - coalesce(shared_admitted_at, updated_at)))))
  , bool_or(runpod_job_id ~ '^vast:(waiting|dispatching):')
  into occupied, remaining_active, starting from "comfyTR_render_jobs"
  where (gpu_rental_id is null or gpu_upgrade_pending) and coalesce(worker_metadata->>'admin_fast','false')<>'true' and status in ('queued','running') and runpod_job_id like 'vast:%'
    and (shared_admitted_at is not null or runpod_job_id !~ '^vast:(waiting|dispatching):');

  with waiting as (
    select j.id,j.owner_id,j.created_at,row_number() over(partition by j.owner_id order by j.created_at,j.id) as round,
      min(j.created_at) over(partition by j.owner_id) as first_enqueued
    from "comfyTR_render_jobs" j where (j.gpu_rental_id is null or j.gpu_upgrade_pending) and coalesce(j.worker_metadata->>'admin_fast','false')<>'true' and j.status='queued' and j.shared_admitted_at is null
      and j.runpod_job_id ~ '^vast:(waiting|dispatching):'
  ), ordered as (
    select w.id,row_number() over(order by w.round,greatest(w.first_enqueued,
      (select max(h.shared_admitted_at) from "comfyTR_render_jobs" h where h.owner_id=w.owner_id)),w.first_enqueued,w.owner_id) as position
    from waiting w
  ) select position-1 into ahead from ordered where id=job_uuid;
  if ahead is null then return query select false, null::integer, null::integer; return; end if;
  if ahead=0 and occupied=0 then
    if exists(select 1 from "comfyTR_render_jobs" where id=job_uuid and gpu_upgrade_pending) then
      perform "comfyTR_unavailable_rental"((select gpu_rental_id from "comfyTR_render_jobs" where id=job_uuid),job_uuid);
    end if;
    update "comfyTR_render_jobs" set shared_admitted_at=clock_timestamp()
     where id=job_uuid and gpu_rental_id is null and status='queued' and runpod_job_id ~ '^vast:(waiting|dispatching):';
    return query select found, 0, 0;
  else
    return query select false, ahead+occupied,
      case when seconds_per_clip is not null and (occupied=0 or (not starting and remaining_active>0))
        then ceil(seconds_per_clip*ahead+coalesce(remaining_active,0))::integer end;
  end if;
end $$;
revoke all on function public."comfyTR_shared_gpu_turn"(uuid) from public,anon,authenticated;
grant execute on function public."comfyTR_shared_gpu_turn"(uuid) to service_role;
