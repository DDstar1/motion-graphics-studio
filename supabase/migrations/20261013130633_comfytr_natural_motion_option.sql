begin;
alter table public."comfyTR_projects" add column motion_adapter text not null default 'none' check (motion_adapter in ('none','natural'));
alter table public."comfyTR_projects" add constraint "comfyTR_natural_motion_requires_turbo" check (motion_adapter<>'natural' or sampling_preset='ref2va-turbo-8step');
grant update(motion_adapter) on public."comfyTR_projects" to authenticated;
create function public."comfyTR_guard_motion_adapter"() returns trigger language plpgsql set search_path='' as $$
begin
  if new.motion_adapter is distinct from old.motion_adapter and (
    exists(select 1 from public."comfyTR_clips" where project_id=old.id and video_url is not null)
    or exists(select 1 from public."comfyTR_render_jobs" where project_id=old.id and status in ('submitting','queued','running'))
  ) then raise exception 'Duplicate this project without videos before changing its motion adapter'; end if;
  return new;
end $$;
revoke all on function public."comfyTR_guard_motion_adapter"() from public,anon,authenticated;
create trigger "comfyTR_guard_motion_adapter" before update of motion_adapter on public."comfyTR_projects" for each row execute function public."comfyTR_guard_motion_adapter"();
commit;
