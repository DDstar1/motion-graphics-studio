alter table public."comfyTR_render_jobs" add column if not exists heartbeat_at timestamptz;

create or replace function public."comfyTR_fail_vast_render_if_unchanged"(
 job_uuid uuid, expected_updated_at timestamptz, expected_heartbeat_at timestamptz,
 failure_message text, evidence jsonb
) returns boolean language plpgsql security invoker set search_path='' as $$
declare job public."comfyTR_render_jobs";
begin
 if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 select * into job from public."comfyTR_render_jobs" where id=job_uuid for update;
 if not found or job.status not in ('queued','running') or job.runpod_job_id not like 'vast:%' then return false; end if;
 if job.updated_at is distinct from expected_updated_at or job.heartbeat_at is distinct from expected_heartbeat_at then return false; end if;
 update public."comfyTR_render_jobs" set worker_metadata=coalesce(worker_metadata,'{}'::jsonb)||jsonb_build_object('failure_evidence',evidence) where id=job_uuid;
 perform public."comfyTR_fail_vast_render"(job_uuid,failure_message);
 return true;
end $$;
revoke all on function public."comfyTR_fail_vast_render_if_unchanged"(uuid,timestamptz,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public."comfyTR_fail_vast_render_if_unchanged"(uuid,timestamptz,timestamptz,text,jsonb) to service_role;
