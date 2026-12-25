create table public."comfyTR_planning_jobs" (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 project_id uuid not null references public."comfyTR_projects"(id) on delete cascade,
 status text not null default 'queued' check(status in ('queued','running','completed','failed')),
 input jsonb not null, base_snapshot jsonb not null, error text,
 attempts integer not null default 0, lease_token uuid, lease_until timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index "comfyTR_one_planning_job" on public."comfyTR_planning_jobs"(project_id) where status in ('queued','running');
create index "comfyTR_planning_owner_history" on public."comfyTR_planning_jobs"(owner_id,project_id,created_at desc);
create index "comfyTR_planning_recovery" on public."comfyTR_planning_jobs"(status,lease_until,created_at);
alter table public."comfyTR_planning_jobs" enable row level security;
create policy owner_read on public."comfyTR_planning_jobs" for select to authenticated using(owner_id=(select auth.uid()));
revoke all on public."comfyTR_planning_jobs" from public,anon,authenticated;
grant select(id,owner_id,project_id,status,error,created_at,updated_at) on public."comfyTR_planning_jobs" to authenticated;
grant all on public."comfyTR_planning_jobs" to service_role;

create function public."comfyTR_planning_snapshot"(project_uuid uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('project',to_jsonb(p)-'updated_at','clips',
  (select coalesce(jsonb_agg(to_jsonb(c)-'updated_at' order by c.position),'[]'::jsonb) from public."comfyTR_clips" c where c.project_id=p.id),
  'references',(select coalesce(jsonb_agg(r.reference_image_id order by r.reference_image_id),'[]'::jsonb) from public."comfyTR_project_references" r where r.project_id=p.id))
 from public."comfyTR_projects" p where p.id=project_uuid
$$;
create function public."comfyTR_enqueue_planning_job"(owner_uuid uuid,project_uuid uuid,job_input jsonb)
returns public."comfyTR_planning_jobs" language plpgsql set search_path='' as $$
declare p public."comfyTR_projects"; j public."comfyTR_planning_jobs";
begin
 select * into p from public."comfyTR_projects" where id=project_uuid and owner_id=owner_uuid for update;
 if not found or p.project_kind<>'narration' then raise exception 'Narration project not found'; end if;
 if btrim(p.story,E' \t\r\n') is distinct from (job_input->'project'->>'story') or
   p.default_narrator_voice is distinct from (job_input->'voiceSnapshot') then raise exception 'The project changed. Refresh before planning.'; end if;
 select * into j from public."comfyTR_planning_jobs" where project_id=project_uuid and status in ('queued','running');
 if found then return j; end if;
 if exists(select 1 from public."comfyTR_render_jobs" where project_id=project_uuid and status in ('submitting','queued','running')) or
 exists(select 1 from public."comfyTR_director_jobs" where project_id=project_uuid and status in ('queued','running','needs_review')) then raise exception 'Wait for current project work to finish.'; end if;
 insert into public."comfyTR_planning_jobs"(owner_id,project_id,input,base_snapshot)
 values(owner_uuid,project_uuid,job_input,public."comfyTR_planning_snapshot"(project_uuid)) returning * into j;
 return j;
end $$;
create function public."comfyTR_claim_planning_job"(job_uuid uuid) returns setof public."comfyTR_planning_jobs"
language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtext('comfyTR_planning_jobs'));
 update public."comfyTR_planning_jobs" set status='failed',error='Planning was interrupted repeatedly. Your saved narration is safe; please retry.',lease_until=null,updated_at=now()
 where id=job_uuid and attempts>=2 and (status='queued' or (status='running' and lease_until<now()));
 if (select count(*) from public."comfyTR_planning_jobs" where status='running' and lease_until>now())>=3 then return; end if;
 return query update public."comfyTR_planning_jobs" set status='running',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '7 minutes',updated_at=now()
 where id=job_uuid and attempts<2 and (status='queued' or (status='running' and lease_until<now())) returning *;
end $$;
create function public."comfyTR_finish_planning_job"(job_uuid uuid,token uuid,job_result jsonb,failure text default null)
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
 if jsonb_typeof(job_result->'clips') is distinct from 'array' or jsonb_array_length(job_result->'clips') not between 1 and 24 then raise exception 'Invalid clip plan'; end if;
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
revoke all on function public."comfyTR_planning_snapshot"(uuid),public."comfyTR_enqueue_planning_job"(uuid,uuid,jsonb),public."comfyTR_claim_planning_job"(uuid),public."comfyTR_finish_planning_job"(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public."comfyTR_planning_snapshot"(uuid),public."comfyTR_enqueue_planning_job"(uuid,uuid,jsonb),public."comfyTR_claim_planning_job"(uuid),public."comfyTR_finish_planning_job"(uuid,uuid,jsonb,text) to service_role;
