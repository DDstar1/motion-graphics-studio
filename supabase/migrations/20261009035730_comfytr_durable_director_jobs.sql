create table public."comfyTR_director_jobs" (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 project_id uuid not null references public."comfyTR_projects"(id) on delete cascade,
 clip_id uuid not null references public."comfyTR_clips"(id) on delete cascade,
 status text not null default 'queued' check(status in ('queued','running','completed','failed','needs_review')),
 input jsonb not null, result jsonb, error text,
 base_revision integer not null, attempts integer not null default 0,
 lease_token uuid, lease_until timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index "comfyTR_one_director_job_per_project" on public."comfyTR_director_jobs"(project_id) where status in ('queued','running');
alter table public."comfyTR_director_jobs" enable row level security;
create policy "comfyTR_director_jobs_owner_read" on public."comfyTR_director_jobs" for select to authenticated using(owner_id=(select auth.uid()));
revoke all on public."comfyTR_director_jobs" from public,anon,authenticated;
grant select(id,owner_id,project_id,clip_id,status,result,error,created_at,updated_at) on public."comfyTR_director_jobs" to authenticated;
grant all on public."comfyTR_director_jobs" to service_role;

create function public."comfyTR_enqueue_director_job"(owner_uuid uuid, project_uuid uuid, clip_uuid uuid, job_input jsonb)
returns public."comfyTR_director_jobs" language plpgsql set search_path=public as $$
declare c public."comfyTR_clips"; j public."comfyTR_director_jobs"; target jsonb; refs text[];
begin
 perform 1 from public."comfyTR_projects" where id=project_uuid and owner_id=owner_uuid for update;
 if not found then raise exception 'Project not found'; end if;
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
 requested_change=target->>'requestedChange',reference_ids=refs,continuity_stale=true where id=clip_uuid;
 insert into public."comfyTR_director_jobs"(owner_id,project_id,clip_id,input,base_revision)
 values(owner_uuid,project_uuid,clip_uuid,job_input,c.revision) returning * into j;
 return j;
end $$;

create function public."comfyTR_claim_director_job"(job_uuid uuid)
returns setof public."comfyTR_director_jobs" language plpgsql set search_path=public as $$
begin
 update public."comfyTR_director_jobs" set status='failed',error='Prompt update was interrupted repeatedly. Your saved brief is preserved; please retry.',updated_at=now()
 where id=job_uuid and attempts>=2 and (status='queued' or (status='running' and lease_until<now()));
 return query update public."comfyTR_director_jobs"
 set status='running',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '6 minutes',updated_at=now()
 where id=job_uuid and attempts<2 and (status='queued' or (status='running' and lease_until<now())) returning *;
end $$;

create function public."comfyTR_finish_director_job"(job_uuid uuid, token uuid, job_result jsonb, failure text default null)
returns boolean language plpgsql set search_path=public as $$
declare j public."comfyTR_director_jobs"; c public."comfyTR_clips"; compiled jsonb; refs text[]; expected jsonb; version_number integer;
begin
 select * into j from public."comfyTR_director_jobs" where id=job_uuid and status='running' and lease_token=token for update;
 if not found then return false; end if;
 if failure is not null then
  update public."comfyTR_director_jobs" set status='failed',error=failure,lease_until=null,updated_at=now() where id=j.id;
  return true;
 end if;
 select * into c from public."comfyTR_clips" where id=j.clip_id for update;
 select value into expected from jsonb_array_elements(j.input->'project'->'clips') where value->>'id'=j.clip_id::text;
 if c.revision<>j.base_revision or c.pending_description is distinct from (expected->>'pendingDescription') or c.requested_change is distinct from (expected->>'requestedChange') then
  update public."comfyTR_director_jobs" set status='failed',error='This clip changed while its prompt was updating. Your latest edits are preserved; please retry.',updated_at=now(),lease_until=null where id=j.id;
  return true;
 end if;
 if jsonb_array_length(job_result->'clips')>1 then
  update public."comfyTR_director_jobs" set status='needs_review',result=job_result,lease_until=null,updated_at=now() where id=j.id;
  return true;
 end if;
 compiled:=job_result->'clips'->0;
 if compiled->>'technicalPrompt' is null then raise exception 'No compiled prompt returned'; end if;
 select coalesce(array_agg(value),array[]::text[]) into refs from jsonb_array_elements_text(compiled->'referenceIds');
 if c.technical_prompt is not null then
  select coalesce(max(version),0)+1 into version_number from public."comfyTR_clip_prompt_versions" where clip_id=c.id;
  insert into public."comfyTR_clip_prompt_versions"(clip_id,owner_id,version,description,technical_prompt,reference_ids,duration,end_state,response_id)
  values(c.id,c.owner_id,version_number,c.description,c.technical_prompt,c.reference_ids,c.duration,c.end_state,c.response_id);
 end if;
 update public."comfyTR_clips" set title=compiled->>'title',description=compiled->>'description',
 technical_prompt=compiled->>'technicalPrompt',end_state=compiled->>'endState',mode=compiled->>'mode',
 reference_ids=refs,duration=(compiled->>'duration')::integer,
 suggested_references=coalesce(compiled->'suggestedReferences','[]'::jsonb),
 continues_previous=(compiled->>'continuesPrevious')::boolean,status='draft',
 revision=c.revision+1,response_id=job_result->>'responseId',pending_description=null,requested_change=null,continuity_stale=false
 where id=c.id;
 update public."comfyTR_clips" set continuity_stale=true where project_id=c.project_id and position>c.position;
 update public."comfyTR_projects" set updated_at=now() where id=j.project_id;
 update public."comfyTR_director_jobs" set status='completed',result=job_result,lease_until=null,updated_at=now() where id=j.id;
 return true;
end $$;
revoke all on function public."comfyTR_enqueue_director_job"(uuid,uuid,uuid,jsonb),public."comfyTR_claim_director_job"(uuid),public."comfyTR_finish_director_job"(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public."comfyTR_enqueue_director_job"(uuid,uuid,uuid,jsonb),public."comfyTR_claim_director_job"(uuid),public."comfyTR_finish_director_job"(uuid,uuid,jsonb,text) to service_role;
