-- Motion graphics render repair service schema

alter table public."comfyTR_motion_graphics_versions"
  add column if not exists render_context jsonb,
  add column if not exists repair_parent_id uuid unique references public."comfyTR_motion_graphics_versions"(id) on delete cascade,
  add column if not exists repair_state text check(repair_state in ('queued','running','submitted','failed','superseded')),
  add column if not exists repair_token uuid,
  add column if not exists repair_lease_until timestamptz,
  add column if not exists repair_failures integer not null default 0,
  add column if not exists repair_files jsonb,
  add column if not exists repair_started_at timestamptz;

-- Enqueue repair when render fails (unless it's a worker unavailability issue)
create or replace function public."comfyTR_enqueue_motion_repair"() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
 if new.status='failed' and new.worker_job_id is not null and new.repair_attempt<2
    and coalesce(new.error,'') not like 'Motion worker unavailable:%'
    and new.repair_state is null then
   new.repair_state := 'queued';
 end if;
 return new;
end $$;

drop trigger if exists motion_repair_enqueue on public."comfyTR_motion_graphics_versions";
create trigger motion_repair_enqueue before insert or update on public."comfyTR_motion_graphics_versions"
for each row execute function public."comfyTR_enqueue_motion_repair"();

-- Claim a repair job and lock it with a lease
create or replace function public."comfyTR_claim_motion_repair"(token uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare r public."comfyTR_motion_graphics_versions";
begin
 select * into r from public."comfyTR_motion_graphics_versions"
 where status='failed' and repair_attempt<2 and repair_failures<3 and
 (repair_state='queued' or (repair_state='running' and repair_lease_until<now()))
 order by created_at for update skip locked limit 1;
 if not found then return null; end if;
 if exists(select 1 from public."comfyTR_motion_graphics_versions" v where v.project_id=r.project_id and v.revision>r.revision and v.repair_parent_id is distinct from r.id) then
  update public."comfyTR_motion_graphics_versions" set repair_state='superseded' where id=r.id; return null;
 end if;
 update public."comfyTR_motion_graphics_versions" set repair_state='running',repair_token=token,
 repair_started_at=now(),repair_lease_until=now()+interval '10 minutes',repair_failures=repair_failures+1
 where id=r.id returning * into r; return to_jsonb(r);
end $$;

-- Reserve and create a child version for repair submission
create or replace function public."comfyTR_reserve_motion_repair"(parent uuid, token uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare r public."comfyTR_motion_graphics_versions"; child public."comfyTR_motion_graphics_versions"; next_revision int;
begin
 select * into strict r from public."comfyTR_motion_graphics_versions" where id=parent;
 perform 1 from public."comfyTR_motion_graphics_projects" where project_id=r.project_id for update;
 select * into strict r from public."comfyTR_motion_graphics_versions" where id=parent and repair_token=token and repair_lease_until>now() and repair_state='running' for update;
 select * into child from public."comfyTR_motion_graphics_versions" where repair_parent_id=parent;
 if found then return to_jsonb(child); end if;
 if r.repair_files is null then raise exception 'Corrected source must be saved first'; end if;
 if exists(select 1 from public."comfyTR_motion_graphics_versions" where project_id=r.project_id and revision>r.revision) then raise exception 'A newer version superseded this repair'; end if;
 select coalesce(max(revision),0)+1 into next_revision from public."comfyTR_motion_graphics_versions" where project_id=r.project_id;
 insert into public."comfyTR_motion_graphics_versions"(project_id,owner_id,revision,instruction,source_files,source_path,source_sha256,repair_attempt,repair_parent_id,render_context)
 values(r.project_id,r.owner_id,next_revision,'Automatic source repair',r.repair_files,r.source_path,r.source_sha256,r.repair_attempt+1,r.id,r.render_context) returning * into child;
 return to_jsonb(child);
end $$;

revoke all on function public."comfyTR_claim_motion_repair"(uuid) from public,anon,authenticated;
revoke all on function public."comfyTR_reserve_motion_repair"(uuid,uuid) from public,anon,authenticated;
grant execute on function public."comfyTR_claim_motion_repair"(uuid) to service_role;
grant execute on function public."comfyTR_reserve_motion_repair"(uuid,uuid) to service_role;

-- Backfill failures that need repair
update public."comfyTR_motion_graphics_versions" set repair_state='queued'
where status='failed' and worker_job_id is not null and repair_attempt<2 and repair_state is null
and coalesce(error,'') not like 'Motion worker unavailable:%';
