create function public."comfyTR_keep_clip_reference_links"() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from public."comfyTR_projects" where id=old.project_id)
    and exists(select 1 from public."comfyTR_clips" where project_id=old.project_id and reference_ids @> array[old.reference_image_id]) then
    raise exception 'This reference is used by a clip. Reload the project before saving or remove it from the clips first.';
  end if;
  return old;
end $$;
revoke all on function public."comfyTR_keep_clip_reference_links"() from public,anon,authenticated;
create trigger "comfyTR_keep_clip_reference_links" before delete on public."comfyTR_project_references" for each row execute function public."comfyTR_keep_clip_reference_links"();
