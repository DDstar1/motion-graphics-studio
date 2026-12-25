-- Change or remove one suggested image on every clip of a project in a single
-- statement. The server used to read each clip's list and write it back, so two
-- images finishing together could restore a suggestion the other had cleared.
-- It then showed "Generating image" forever and blocked prompt updates.
-- A null patch removes the suggestion. Returns the clips that changed.
create or replace function public."comfyTR_update_suggested_reference"(
  owner_uuid uuid, project_uuid uuid, suggestion_name text, patch jsonb default null
)
returns setof uuid language sql security invoker set search_path = public as $$
  update public."comfyTR_clips" clip
  set suggested_references = (
    select coalesce(jsonb_agg(
      case when item->>'name' = suggestion_name
        then (item - 'autoStatus' - 'autoError' - 'autoStartedAt') || patch
        else item end
      order by place) filter (where patch is not null or item->>'name' is distinct from suggestion_name), '[]'::jsonb)
    from jsonb_array_elements(clip.suggested_references) with ordinality as saved(item, place)
  )
  where clip.project_id = project_uuid and clip.owner_id = owner_uuid
    and clip.suggested_references @> jsonb_build_array(jsonb_build_object('name', suggestion_name))
  returning clip.id;
$$;

revoke all on function public."comfyTR_update_suggested_reference"(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public."comfyTR_update_suggested_reference"(uuid, uuid, text, jsonb) to service_role;
