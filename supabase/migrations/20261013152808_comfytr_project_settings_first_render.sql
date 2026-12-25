begin;
alter table public."comfyTR_projects" add column first_render_started_at timestamptz;
update public."comfyTR_projects" p set first_render_started_at=r.started
from (select project_id,min(created_at) as started from public."comfyTR_render_jobs" where runpod_job_id is not null or status in ('running','completed') group by project_id) r where p.id=r.project_id;
create function public."comfyTR_mark_first_render"() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status in ('queued','running','completed') then
    update public."comfyTR_projects" set first_render_started_at=coalesce(first_render_started_at,now())
      where id=new.project_id and owner_id=new.owner_id and first_render_started_at is null;
  end if;
  return new;
end $$;
revoke all on function public."comfyTR_mark_first_render"() from public,anon,authenticated;
create trigger "comfyTR_mark_first_render" after insert or update of status on public."comfyTR_render_jobs" for each row execute function public."comfyTR_mark_first_render"();
create or replace function public."comfyTR_guard_output_settings"() returns trigger language plpgsql set search_path='' as $$
begin
  if row(new.ratio,new.quality,new.style,new.motion_adapter) is distinct from row(old.ratio,old.quality,old.style,old.motion_adapter)
    and (old.first_render_started_at is not null
      or exists(select 1 from public."comfyTR_clips" where project_id=old.id and video_url is not null)
      or exists(select 1 from public."comfyTR_render_jobs" where project_id=old.id and status in ('submitting','queued','running'))) then
    raise exception 'Project output settings are locked after its first render. Create a new project version to change them.';
  end if;
  return new;
end $$;
commit;
