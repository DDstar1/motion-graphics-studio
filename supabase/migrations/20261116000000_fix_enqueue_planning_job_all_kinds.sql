-- Allow planning jobs for all project kinds, not just narration.
-- The original function raised 'Narration project not found' for non-narration
-- projects, blocking clip plan creation for scene/idea projects.
create or replace function public."comfyTR_enqueue_planning_job"(owner_uuid uuid,project_uuid uuid,job_input jsonb)
returns public."comfyTR_planning_jobs" language plpgsql set search_path='' as $$
declare p public."comfyTR_projects"; j public."comfyTR_planning_jobs";
begin
 select * into p from public."comfyTR_projects" where id=project_uuid and owner_id=owner_uuid for update;
 if not found then raise exception 'Project not found'; end if;
 if btrim(p.story,E' \t\r\n') is distinct from (job_input->'project'->>'story') or
   p.default_narrator_voice is distinct from nullif(job_input->'voiceSnapshot','null'::jsonb) then raise exception 'The project changed. Refresh before planning.'; end if;
 select * into j from public."comfyTR_planning_jobs" where project_id=project_uuid and status in ('queued','running');
 if found then return j; end if;
 if exists(select 1 from public."comfyTR_render_jobs" where project_id=project_uuid and status in ('submitting','queued','running')) or
 exists(select 1 from public."comfyTR_director_jobs" where project_id=project_uuid and status in ('queued','running','needs_review')) then raise exception 'Wait for current project work to finish.'; end if;
 insert into public."comfyTR_planning_jobs"(owner_id,project_id,input,base_snapshot)
 values(owner_uuid,project_uuid,job_input,public."comfyTR_planning_snapshot"(project_uuid)) returning * into j;
 return j;
end $$;
