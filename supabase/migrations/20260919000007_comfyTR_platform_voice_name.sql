begin;

alter table public."comfyTR_reference_images"
  add column if not exists platform_voice_name text;

grant update (name, description, archived_at, category, voice_storage_path, platform_voice_id, platform_voice_name)
  on public."comfyTR_reference_images" to authenticated;

commit;
