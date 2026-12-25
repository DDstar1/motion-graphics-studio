create or replace function public."comfyTR_claim_planning_job"(job_uuid uuid) returns setof public."comfyTR_planning_jobs"
language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(7382914401);
 update public."comfyTR_planning_jobs" set status='failed',error='Planning was interrupted repeatedly. Your saved narration is safe; please retry.',lease_until=null,updated_at=now()
 where id=job_uuid and attempts>=2 and (status='queued' or (status='running' and lease_until<now()));
 if ((select count(*) from public."comfyTR_planning_jobs" where status='running' and lease_until>now()) + (select count(*) from public."comfyTR_director_jobs" where status='running' and lease_until>now()))>=3 then return; end if;
 return query update public."comfyTR_planning_jobs" set status='running',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '7 minutes',updated_at=now()
 where id=job_uuid and attempts<2 and (status='queued' or (status='running' and lease_until<now())) returning *;
end $$;

create or replace function public."comfyTR_claim_director_job"(job_uuid uuid,max_parallel integer default 3)
returns setof public."comfyTR_director_jobs" language plpgsql set search_path=public as $$
begin
 -- Serialize claims across Vercel instances, not just inside one process.
 perform pg_advisory_xact_lock(7382914401);
 update public."comfyTR_director_jobs" set status='failed',error='Prompt update was interrupted repeatedly. Your saved brief is preserved; please retry.',updated_at=now()
 where id=job_uuid and attempts>=2 and (status='queued' or (status='running' and lease_until<now()));
 if ((select count(*) from public."comfyTR_director_jobs" where status='running' and lease_until>now()) + (select count(*) from public."comfyTR_planning_jobs" where status='running' and lease_until>now())) >= greatest(1,least(max_parallel,10)) then return; end if;
 return query update public."comfyTR_director_jobs"
 set status='running',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '6 minutes',updated_at=now()
 where id=job_uuid and attempts<2 and (status='queued' or (status='running' and lease_until<now())) returning *;
end $$;

create or replace function public."comfyTR_enqueue_director_job"(owner_uuid uuid, project_uuid uuid, clip_uuid uuid, job_input jsonb)
returns public."comfyTR_director_jobs" language plpgsql set search_path=public as $$
declare c public."comfyTR_clips"; j public."comfyTR_director_jobs"; target jsonb; refs text[];
begin
 perform 1 from public."comfyTR_projects" where id=project_uuid and owner_id=owner_uuid for update;
 if not found then raise exception 'Project not found'; end if;
 if exists(select 1 from public."comfyTR_planning_jobs" where project_id=project_uuid and status in ('queued','running')) then raise exception 'A clip plan is already running for this project.'; end if;
 if exists(select 1 from public."comfyTR_director_jobs" where project_id=project_uuid and status in ('queued','running')) then
   raise exception 'A prompt update is already running for this project.';
 end if;
 select * into c from public."comfyTR_clips" where id=clip_uuid and project_id=project_uuid and owner_id=owner_uuid for update;
 if not found then raise exception 'Clip not found'; end if;
 select value into target from jsonb_array_elements(job_input->'project'->'clips') where value->>'id'=clip_uuid::text;
 if target is null then raise exception 'Clip not found in request'; end if;
 select coalesce(array_agg(value),array[]::text[]) into refs from jsonb_array_elements_text(target->'referenceIds');
 if exists(select 1 from unnest(refs) r where not exists(
  select 1 from public."comfyTR_project_references" pr where pr.project_id=project_uuid and pr.owner_id=owner_uuid and pr.reference_image_id::text=r
 )) then raise exception 'References must be attached to this project'; end if;
 update public."comfyTR_clips" set pending_description=target->>'pendingDescription',
 requested_change=target->>'requestedChange',reference_ids=refs::uuid[],continuity_stale=true where id=clip_uuid;
 insert into public."comfyTR_director_jobs"(owner_id,project_id,clip_id,input,base_revision)
 values(owner_uuid,project_uuid,clip_uuid,job_input,c.revision) returning * into j;
 return j;
end $$;

