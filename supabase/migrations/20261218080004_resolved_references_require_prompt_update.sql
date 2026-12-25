-- An image resolving must not make its old text-only prompt look renderable.
-- Keep compiled slots and saved videos until the Director replaces the prompt.
create or replace function public."comfyTR_update_suggested_reference"(
 owner_uuid uuid, project_uuid uuid, suggestion_name text, patch jsonb default null
) returns setof uuid language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 if patch is null and exists(select 1 from public."comfyTR_render_jobs"
   where owner_id=owner_uuid and project_id=project_uuid and status in ('submitting','queued','running')) then
  raise exception 'Wait for the current render before updating reference bindings.';
 end if;
 return query
 with changed as (
  update public."comfyTR_clips" clip set
   suggested_references=(
    select coalesce(jsonb_agg(case when item->>'name'=suggestion_name
      then (item-'autoStatus'-'autoError'-'autoStartedAt')||patch else item end order by place)
      filter(where patch is not null or item->>'name' is distinct from suggestion_name),'[]'::jsonb)
    from jsonb_array_elements(clip.suggested_references) with ordinality saved(item,place)),
   continuity_stale=case when patch is null then true else clip.continuity_stale end,
   pending_description=case when patch is null then coalesce(clip.pending_description,clip.description) else clip.pending_description end,
   requested_change=case when patch is null then coalesce(nullif(clip.requested_change,''),
    'Linked reference images are now available. Update the visual prompt and Picture tags to use them, preserving the exact speech and scene action.') else clip.requested_change end,
   status=case when patch is null then 'draft' else clip.status end
  where clip.project_id=project_uuid and clip.owner_id=owner_uuid
   and clip.suggested_references @> jsonb_build_array(jsonb_build_object('name',suggestion_name))
  returning clip.id,clip.position
 ), downstream as (
  update public."comfyTR_clips" clip set continuity_stale=true,status='draft'
  where patch is null and clip.project_id=project_uuid and clip.owner_id=owner_uuid
   and clip.id not in (select id from changed)
   and exists(select 1 from changed c where c.position<clip.position
    and not exists(select 1 from public."comfyTR_clips" boundary
     where boundary.project_id=project_uuid and boundary.owner_id=owner_uuid
      and boundary.position>c.position and boundary.position<=clip.position and boundary.continues_previous=false))
  returning clip.id
 ) select id from changed union select id from downstream;
end $$;
revoke all on function public."comfyTR_update_suggested_reference"(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public."comfyTR_update_suggested_reference"(uuid,uuid,text,jsonb) to service_role;
