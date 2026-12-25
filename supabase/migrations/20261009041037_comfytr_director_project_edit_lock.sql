create or replace function public."comfyTR_guard_validated_clip"()
returns trigger language plpgsql set search_path=public as $$
begin
 if current_setting('comfytr.applying_director_job',true) is distinct from 'on'
 and row(new.description,new.pending_description,new.requested_change,new.reference_ids,new.technical_prompt,new.continues_previous,new.duration)
 is distinct from row(old.description,old.pending_description,old.requested_change,old.reference_ids,old.technical_prompt,old.continues_previous,old.duration)
 and exists(select 1 from public."comfyTR_director_jobs" where project_id=new.project_id and status in ('queued','running')) then
  raise exception 'A prompt update is already running for this project.';
 end if;
 if new.status='validated' and old.status<>'validated' then
  if new.video_url is null or new.continuity_stale or new.pending_description is not null or new.requested_change is not null then raise exception 'Clip is not ready for validation'; end if;
  if exists(select 1 from public."comfyTR_clips" prior where prior.project_id=new.project_id and prior.position<new.position and prior.status<>'validated') then raise exception 'Earlier clips must be validated first'; end if;
 end if;
 new.updated_at:=now();
 return new;
end $$;
create or replace function public."comfyTR_finish_director_job"(job_uuid uuid, token uuid, job_result jsonb, failure text default null)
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
 perform set_config('comfytr.applying_director_job','on',true);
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
 reference_ids=refs::uuid[],duration=(compiled->>'duration')::integer,
 suggested_references=coalesce(compiled->'suggestedReferences','[]'::jsonb),
 continues_previous=(compiled->>'continuesPrevious')::boolean,status='draft',
 revision=c.revision+1,response_id=job_result->>'responseId',pending_description=null,requested_change=null,continuity_stale=false
 where id=c.id;
 update public."comfyTR_clips" set continuity_stale=true where project_id=c.project_id and position>c.position;
 update public."comfyTR_projects" set updated_at=now() where id=j.project_id;
 update public."comfyTR_director_jobs" set status='completed',result=job_result,lease_until=null,updated_at=now() where id=j.id;
 return true;
end $$;
