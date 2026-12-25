-- Keep approved motion context before the selected clip; archive and reset the
-- selected clip and its later continued clips. The API deletes private video
-- objects and truncates the matching final-video entries on the Network Volume.
begin;

create or replace function public."comfyTR_guard_validated_clip"()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'validated' and new is distinct from old
     and current_setting('comfytr.allow_chain_regeneration', true) is distinct from 'on' then
    raise exception 'Validated clips are immutable';
  end if;
  if new.status = 'validated' and old.status <> 'validated' then
    if new.video_url is null or new.continuity_stale or new.pending_description is not null or new.requested_change is not null then
      raise exception 'Clip is not ready for validation';
    end if;
    if exists (
      select 1 from public."comfyTR_clips" prior
      where prior.project_id = new.project_id
        and prior.position < new.position
        and prior.status <> 'validated'
    ) then
      raise exception 'Earlier clips must be validated first';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create or replace function public."comfyTR_prepare_chain_regeneration"(project_uuid uuid, clip_uuid uuid)
returns table(cache_namespace text, retain_segments integer, reset_clip_ids uuid[], storage_paths text[])
language plpgsql security definer set search_path = public as $$
declare target public."comfyTR_clips"; chain_start integer; chain_end integer; chain_number integer;
begin
  select * into target from public."comfyTR_clips"
    where id = clip_uuid and project_id = project_uuid and owner_id = auth.uid() for update;
  if not found then return; end if;
  if exists (select 1 from public."comfyTR_render_jobs" where project_id = project_uuid and owner_id = auth.uid()
      and status in ('submitting', 'queued', 'running')) then raise exception 'ACTIVE_RENDER'; end if;
  select coalesce(max(position) + 1, 0) into chain_start from public."comfyTR_clips"
    where project_id = project_uuid and owner_id = auth.uid() and position < target.position and continues_previous = false;
  select coalesce(min(position) - 1, 2147483647) into chain_end from public."comfyTR_clips"
    where project_id = project_uuid and owner_id = auth.uid() and position > target.position and continues_previous = false;
  select count(*) - 1 into chain_number from public."comfyTR_clips"
    where project_id = project_uuid and owner_id = auth.uid() and (position = 0 or continues_previous = false) and position <= target.position;
  select coalesce(array_agg(id order by position), '{}') into reset_clip_ids from public."comfyTR_clips"
    where project_id = project_uuid and owner_id = auth.uid() and position >= target.position and position <= chain_end;
  select coalesce(array_agg(storage_path), '{}') into storage_paths from public."comfyTR_clip_video_assets"
    where owner_id = auth.uid() and state = 'active' and clip_id = any(reset_clip_ids);
  perform set_config('comfytr.allow_chain_regeneration', 'on', true);
  update public."comfyTR_clip_video_assets" set state = 'archived', archived_at = now()
    where owner_id = auth.uid() and state = 'active' and clip_id = any(reset_clip_ids);
  update public."comfyTR_clips" set status = 'draft', video_url = null, revision = revision + 1
    where owner_id = auth.uid() and id = any(reset_clip_ids);
  cache_namespace := auth.uid()::text || ':' || project_uuid::text || ':' || chain_number::text;
  retain_segments := target.position - chain_start;
  return next;
end $$;
grant execute on function public."comfyTR_prepare_chain_regeneration"(uuid, uuid) to authenticated;
commit;
