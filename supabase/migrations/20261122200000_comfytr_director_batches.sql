-- Server-driven "Update all prompts": one batch row per run, one active batch per
-- project. The batch runs the existing single-clip Director jobs one at a time
-- (the one-active-job-per-project index already guarantees that), so this adds
-- no new Director behaviour. It only remembers progress, a stop request and a
-- lease so an interrupted run can be resumed by recovery.
create table public."comfyTR_director_batches" (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 project_id uuid not null references public."comfyTR_projects"(id) on delete cascade,
 status text not null default 'running' check(status in ('running','completed','failed','stopped','needs_review')),
 total integer not null check(total >= 0),
 done integer not null default 0 check(done >= 0),
 current_clip_id uuid references public."comfyTR_clips"(id) on delete set null,
 stop_requested boolean not null default false,
 error text,
 lease_token uuid, lease_until timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 completed_at timestamptz
);
create unique index "comfyTR_one_active_director_batch_per_project"
 on public."comfyTR_director_batches"(project_id) where status = 'running';
create index "comfyTR_director_batches_owner_project_idx"
 on public."comfyTR_director_batches"(owner_id, project_id, created_at desc);
alter table public."comfyTR_director_batches" enable row level security;
create policy "comfyTR_director_batches_owner_read" on public."comfyTR_director_batches"
 for select to authenticated using(owner_id = (select auth.uid()));
revoke all on public."comfyTR_director_batches" from public, anon, authenticated;
grant select(id,owner_id,project_id,status,total,done,current_clip_id,stop_requested,error,created_at,updated_at,completed_at)
 on public."comfyTR_director_batches" to authenticated;
grant all on public."comfyTR_director_batches" to service_role;

-- Starts a batch. Locks the project row so two requests cannot both start one.
create function public."comfyTR_start_director_batch"(owner_uuid uuid, project_uuid uuid, total_count integer)
returns public."comfyTR_director_batches" language plpgsql set search_path=public as $$
declare b public."comfyTR_director_batches";
begin
 perform 1 from public."comfyTR_projects" where id=project_uuid and owner_id=owner_uuid for update;
 if not found then raise exception 'Project not found'; end if;
 if total_count < 1 then raise exception 'All prompts are up to date.'; end if;
 if exists(select 1 from public."comfyTR_director_jobs" where project_id=project_uuid and status in ('queued','running')) then
  raise exception 'A prompt update is already running for this project.';
 end if;
 if exists(select 1 from public."comfyTR_director_batches" where project_id=project_uuid and status='running') then
  raise exception 'A bulk prompt update is already running for this project.';
 end if;
 if exists(select 1 from public."comfyTR_render_jobs" where project_id=project_uuid and status in ('submitting','queued','running'))
  or exists(select 1 from public."comfyTR_story_runs" where project_id=project_uuid and status='running') then
  raise exception 'Wait for running generations to finish before updating prompts.';
 end if;
 insert into public."comfyTR_director_batches"(owner_id,project_id,total,lease_until)
 values(owner_uuid,project_uuid,total_count,now()) returning * into b;
 return b;
end $$;

-- Takes the batch lease. Fresh batches (lease_until = now) and batches whose
-- worker stopped heartbeating can be claimed; a live worker's lease cannot.
create function public."comfyTR_claim_director_batch"(batch_uuid uuid)
returns setof public."comfyTR_director_batches" language sql set search_path=public as $$
 update public."comfyTR_director_batches"
 set lease_token=gen_random_uuid(), lease_until=now()+interval '10 minutes', updated_at=now()
 where id=batch_uuid and status='running' and (lease_until is null or lease_until<=now())
 returning *;
$$;

-- Heartbeat and progress. Returns no row when the lease was lost or the batch ended.
create function public."comfyTR_step_director_batch"(batch_uuid uuid, token uuid, done_count integer, total_count integer, clip_uuid uuid)
returns setof public."comfyTR_director_batches" language sql set search_path=public as $$
 update public."comfyTR_director_batches"
 set done=done_count, total=greatest(total_count, done_count), current_clip_id=clip_uuid,
     lease_until=now()+interval '10 minutes', updated_at=now()
 where id=batch_uuid and status='running' and lease_token=token
 returning *;
$$;

create function public."comfyTR_finish_director_batch"(batch_uuid uuid, token uuid, final_status text, failure text default null)
returns boolean language plpgsql set search_path=public as $$
begin
 if final_status not in ('completed','failed','stopped','needs_review') then raise exception 'Invalid batch status'; end if;
 update public."comfyTR_director_batches"
 set status=final_status, error=failure, current_clip_id=null, lease_until=null,
     updated_at=now(), completed_at=now()
 where id=batch_uuid and status='running' and lease_token=token;
 return found;
end $$;

revoke all on function public."comfyTR_start_director_batch"(uuid,uuid,integer),
 public."comfyTR_claim_director_batch"(uuid),
 public."comfyTR_step_director_batch"(uuid,uuid,integer,integer,uuid),
 public."comfyTR_finish_director_batch"(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public."comfyTR_start_director_batch"(uuid,uuid,integer),
 public."comfyTR_claim_director_batch"(uuid),
 public."comfyTR_step_director_batch"(uuid,uuid,integer,integer,uuid),
 public."comfyTR_finish_director_batch"(uuid,uuid,text,text) to service_role;
