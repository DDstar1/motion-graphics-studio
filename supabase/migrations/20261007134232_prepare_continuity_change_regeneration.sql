-- A validated clip cannot be edited directly. Apply a requested cut/continuation
-- change inside the same transaction that archives and resets its affected chain.
begin;

drop function if exists public."comfyTR_prepare_chain_regeneration"(uuid, uuid);

create function public."comfyTR_prepare_chain_regeneration"(
  project_uuid uuid,
  clip_uuid uuid,
  continues_previous_value boolean default null
)
returns table(cache_namespace text, retain_segments integer, reset_clip_ids uuid[], storage_paths text[])
language plpgsql security definer set search_path = public as $$
declare
  target public."comfyTR_clips";
  chain_start integer;
  chain_end integer;
  chain_number integer;
begin
  select * into target from public."comfyTR_clips"
    where id = clip_uuid and project_id = project_uuid and owner_id = auth.uid() for update;
  if not found then return; end if;
  if exists (
    select 1 from public."comfyTR_render_jobs"
    where project_id = project_uuid and owner_id = auth.uid()
      and status in ('submitting', 'queued', 'running')
  ) then
    raise exception 'ACTIVE_RENDER';
  end if;

  if continues_previous_value is not null
     and target.position > 0
     and target.continues_previous is distinct from continues_previous_value then
    perform set_config('comfytr.allow_chain_regeneration', 'on', true);
    update public."comfyTR_clips"
      set continues_previous = continues_previous_value
      where id = target.id and owner_id = auth.uid();
    select * into target from public."comfyTR_clips" where id = target.id for update;
  end if;

  -- The closest clip that starts a chain is the motion-context root. Include the
  -- target itself because a changed continuation can become a new cut.
  select coalesce(max(position), 0) into chain_start
    from public."comfyTR_clips"
    where project_id = project_uuid and owner_id = auth.uid()
      and position <= target.position
      and (position = 0 or continues_previous = false);
  select coalesce(min(position) - 1, 2147483647) into chain_end
    from public."comfyTR_clips"
    where project_id = project_uuid and owner_id = auth.uid()
      and position > target.position and continues_previous = false;
  select count(*) - 1 into chain_number
    from public."comfyTR_clips"
    where project_id = project_uuid and owner_id = auth.uid()
      and (position = 0 or continues_previous = false) and position <= target.position;
  select coalesce(array_agg(id order by position), '{}') into reset_clip_ids
    from public."comfyTR_clips"
    where project_id = project_uuid and owner_id = auth.uid()
      and position >= target.position and position <= chain_end;
  select coalesce(array_agg(storage_path), '{}') into storage_paths
    from public."comfyTR_clip_video_assets"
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

grant execute on function public."comfyTR_prepare_chain_regeneration"(uuid, uuid, boolean) to authenticated;
commit;