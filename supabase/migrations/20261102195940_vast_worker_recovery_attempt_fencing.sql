begin;

-- Legacy workers retain NULL attempts. New workers negotiate attempt fencing.
alter table public."comfyTR_render_jobs" add column if not exists attempt_id uuid;

create table public."comfyTR_vast_worker_recovery" (
  instance_id bigint primary key check (instance_id > 0),
  profile text not null check (profile in ('standard','enhanced')),
  machine_id bigint,
  worker_label text,
  job_id uuid,
  attempt_id uuid,
  reason text not null,
  status text not null default 'quarantined' check (status in
    ('quarantined','cancelling','removing','recovered','protected','exhausted')),
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  lease_until timestamptz not null default 'epoch',
  lease_token uuid,
  cancel_requested_at timestamptz,
  removal_started_at timestamptz,
  removal_requested_at timestamptz,
  removal_attempts integer not null default 0 check (removal_attempts >= 0),
  first_unhealthy_at timestamptz,
  unhealthy_checks integer not null default 0 check (unhealthy_checks >= 0),
  unknown_active_seen boolean not null default false,
  last_authenticated_at timestamptz
);
create index on public."comfyTR_vast_worker_recovery" (profile,status);
alter table public."comfyTR_vast_worker_recovery" enable row level security;
revoke all on public."comfyTR_vast_worker_recovery" from public,anon,authenticated;
grant select,insert,update,delete on public."comfyTR_vast_worker_recovery" to service_role;

-- Job settlement and quarantine are committed together; losing the HTTP process
-- after settlement cannot leave recovery dependent on a browser or callback.
create function public."comfyTR_quarantine_terminal_vast_worker"()
returns trigger language plpgsql security invoker set search_path='' as $$
declare worker jsonb; instance bigint; machine bigint; worker_profile text;
begin
  if new.status not in ('failed','cancelled') or new.status is not distinct from old.status
     or coalesce(new.runpod_job_id,'') not like 'vast:%' then return new; end if;
  worker := new.worker_metadata->'vast_worker';
  if coalesce(worker->>'instance_id','') !~ '^[1-9][0-9]*$' then return new; end if;
  instance := (worker->>'instance_id')::bigint;
  if coalesce(worker->>'machine_id','') ~ '^[1-9][0-9]*$' then machine := (worker->>'machine_id')::bigint; end if;
  worker_profile := coalesce(new.worker_metadata->>'worker_profile',new.render_profile,'standard');
  if worker_profile not in ('standard','enhanced') then worker_profile := 'standard'; end if;
  insert into public."comfyTR_vast_worker_recovery" as recovery
    (instance_id,profile,machine_id,job_id,attempt_id,reason)
  values (instance,worker_profile,machine,new.id,new.attempt_id,
    coalesce(new.worker_metadata->'failure_evidence'->>'reason',new.status))
  on conflict (instance_id) do update set
    profile=excluded.profile,machine_id=excluded.machine_id,job_id=excluded.job_id,
    attempt_id=excluded.attempt_id,reason=excluded.reason,status='quarantined',
    requested_at=now(),updated_at=now(),lease_until='epoch',lease_token=null,
    cancel_requested_at=null,removal_started_at=null,removal_requested_at=null,
    removal_attempts=0,first_unhealthy_at=null,unhealthy_checks=0,
    unknown_active_seen=false,last_authenticated_at=null
  where recovery.status='recovered';
  return new;
end $$;
revoke all on function public."comfyTR_quarantine_terminal_vast_worker"() from public,anon,authenticated;
grant execute on function public."comfyTR_quarantine_terminal_vast_worker"() to service_role;
create trigger "comfyTR_quarantine_terminal_vast_worker"
after update of status on public."comfyTR_render_jobs"
for each row execute function public."comfyTR_quarantine_terminal_vast_worker"();

-- These wrappers check the current attempt under the same row lock as billing
-- and publication. An application-only check would race timeout/retry settlement.
create function public."comfyTR_complete_vast_attempt"(
  job_uuid uuid, expected_attempt uuid, object_path text, original_filename text,
  content_bytes bigint, execution_ms bigint, charge_amount bigint, subtitle_data jsonb default null
) returns void language plpgsql security invoker set search_path='' as $$
declare job public."comfyTR_render_jobs";
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
  select * into job from public."comfyTR_render_jobs" where id=job_uuid for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.attempt_id is distinct from expected_attempt then raise exception 'STALE_RENDER_ATTEMPT' using errcode='40001'; end if;
  if job.worker_metadata->>'vast_delivery_path' is not null and
     job.worker_metadata->>'vast_delivery_path' is distinct from object_path then
    raise exception 'STALE_RENDER_DELIVERY' using errcode='40001';
  end if;
  if job.status='completed' then return; end if;
  if job.status not in ('submitting','queued','running') then raise exception 'Render job is no longer active'; end if;
  if subtitle_data is not null then
    update public."comfyTR_render_jobs" set worker_metadata=coalesce(worker_metadata,'{}'::jsonb)
      || jsonb_build_object('subtitles',subtitle_data,'subtitle_source',object_path) where id=job_uuid;
  end if;
  perform public."comfyTR_complete_vast_render"(job_uuid,object_path,original_filename,content_bytes,execution_ms,charge_amount);
end $$;

create function public."comfyTR_fail_vast_attempt"(
  job_uuid uuid, expected_attempt uuid, failure_message text
) returns void language plpgsql security invoker set search_path='' as $$
declare job public."comfyTR_render_jobs";
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
  select * into job from public."comfyTR_render_jobs" where id=job_uuid for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.attempt_id is distinct from expected_attempt then raise exception 'STALE_RENDER_ATTEMPT' using errcode='40001'; end if;
  perform public."comfyTR_fail_vast_render"(job_uuid,failure_message);
end $$;

create function public."comfyTR_record_vast_attempt_progress"(
  job_uuid uuid, expected_attempt uuid, stage_name text, step_number integer,
  step_total integer, is_heartbeat boolean default false
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare job public."comfyTR_render_jobs"; stamp timestamptz := clock_timestamp(); next_progress jsonb;
  stages text[] := array['image','runtime','downloading','booting','handoff','starting','loading','sampling','finishing','saving'];
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
  select * into job from public."comfyTR_render_jobs" where id=job_uuid for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.attempt_id is distinct from expected_attempt then raise exception 'STALE_RENDER_ATTEMPT' using errcode='40001'; end if;
  if job.status not in ('submitting','queued','running') then return jsonb_build_object('status',job.status); end if;
  if job.runpod_job_id not like 'vast:%' then raise exception 'Not a Vast render'; end if;
  if is_heartbeat then
    update public."comfyTR_render_jobs" set heartbeat_at=stamp where id=job_uuid;
    return jsonb_build_object('status','heartbeat_recorded');
  end if;
  if array_position(stages,stage_name) is null or step_number < 0 or step_total <= 0
     or (step_number is not null and (step_total is null or step_number > step_total)) then
    raise exception 'Invalid progress';
  end if;
  if job.progress is not null and (
    array_position(stages,stage_name) < array_position(stages,job.progress->>'stage') or
    (stage_name=job.progress->>'stage' and (stage_name<>'sampling' or
      coalesce(step_number,0)<=coalesce((job.progress->>'step')::integer,0)))) then
    return jsonb_build_object('status','ignored');
  end if;
  next_progress := jsonb_build_object('stage',stage_name,'updated_at',stamp,
    'started_at',coalesce(job.progress->>'started_at',stamp::text));
  if step_number is not null and step_total is not null then
    next_progress := next_progress || jsonb_build_object('step',step_number,'total',step_total);
  end if;
  if job.progress->>'sampling_started_at' is not null or stage_name='sampling' then
    next_progress := next_progress || jsonb_build_object('sampling_started_at',coalesce(job.progress->>'sampling_started_at',stamp::text));
  end if;
  update public."comfyTR_render_jobs" set progress=next_progress,updated_at=stamp,
    status=case when status='queued' then 'running' else status end where id=job_uuid;
  return jsonb_build_object('status','recorded');
end $$;

revoke all on function public."comfyTR_complete_vast_attempt"(uuid,uuid,text,text,bigint,bigint,bigint,jsonb) from public,anon,authenticated;
revoke all on function public."comfyTR_fail_vast_attempt"(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public."comfyTR_record_vast_attempt_progress"(uuid,uuid,text,integer,integer,boolean) from public,anon,authenticated;
grant execute on function public."comfyTR_complete_vast_attempt"(uuid,uuid,text,text,bigint,bigint,bigint,jsonb) to service_role;
grant execute on function public."comfyTR_fail_vast_attempt"(uuid,uuid,text) to service_role;
grant execute on function public."comfyTR_record_vast_attempt_progress"(uuid,uuid,text,integer,integer,boolean) to service_role;

commit;
