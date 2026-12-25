-- Match the Director's validated plan size while preserving the existing publish transaction.
create or replace function public."comfyTR_finish_planning_job"(job_uuid uuid,token uuid,job_result jsonb,failure text default null)
returns boolean language plpgsql set search_path='' as $$
declare j public."comfyTR_planning_jobs"; c jsonb; position_number integer:=0; refs uuid[];
begin
 select * into j from public."comfyTR_planning_jobs" where id=job_uuid and status='running' and lease_token=token and lease_until>now() for update;
 if not found then return false; end if;
 perform 1 from public."comfyTR_projects" where id=j.project_id and owner_id=j.owner_id for update;
 if failure is null and (j.base_snapshot is distinct from public."comfyTR_planning_snapshot"(j.project_id) or
 exists(select 1 from public."comfyTR_render_jobs" where project_id=j.project_id and status in ('submitting','queued','running')) or
 exists(select 1 from public."comfyTR_director_jobs" where project_id=j.project_id and status in ('queued','running','needs_review'))) then
 failure:='The project changed while planning. Your latest edits and saved narration are safe; please try again.';
 end if;
 if failure is not null then
  update public."comfyTR_planning_jobs" set status='failed',error=failure,lease_until=null,updated_at=now() where id=j.id;return true;
 end if;
 if jsonb_typeof(job_result->'clips') is distinct from 'array' or jsonb_array_length(job_result->'clips') not between 1 and 60 then raise exception 'Invalid clip plan'; end if;
 -- Atomic replacement: a failed insert rolls back deletion and leaves recovery possible.
 delete from public."comfyTR_clips" where project_id=j.project_id and owner_id=j.owner_id;
 for c in select value from jsonb_array_elements(job_result->'clips') loop
  select coalesce(array_agg(value::uuid),'{}'::uuid[]) into refs from jsonb_array_elements_text(c->'referenceIds');
  if exists(select 1 from unnest(refs) r where not exists(select 1 from public."comfyTR_project_references" pr where pr.project_id=j.project_id and pr.owner_id=j.owner_id and pr.reference_image_id=r)) then raise exception 'Unowned clip references'; end if;
  insert into public."comfyTR_clips"(project_id,owner_id,position,title,description,duration,reference_ids,status,technical_prompt,mode,end_state,continues_previous,revision,response_id,narration_text,narrator_voice,suggested_references)
  values(j.project_id,j.owner_id,position_number,c->>'title',c->>'description',(c->>'duration')::integer,refs,'draft',c->>'technicalPrompt',c->>'mode',c->>'endState',coalesce((c->>'continuesPrevious')::boolean,false),1,job_result->>'responseId',c->>'narrationText',nullif(c->'narratorVoice','null'::jsonb),coalesce(c->'suggestedReferences','[]'::jsonb));
  position_number:=position_number+1;
 end loop;
 update public."comfyTR_projects" set updated_at=now() where id=j.project_id;
 update public."comfyTR_planning_jobs" set status='completed',error=null,lease_until=null,updated_at=now() where id=j.id;
 return true;
end $$;
