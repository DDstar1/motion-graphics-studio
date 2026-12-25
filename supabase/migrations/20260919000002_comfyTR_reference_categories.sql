-- Each reference has one semantic role. Only character references may retain
-- a MiniMax voice sample; locations and objects always clear that field.
begin;

alter table public."comfyTR_reference_images"
  add column if not exists category text not null default 'Character'
    check (category in ('Character', 'Location', 'Object'));

alter table public."comfyTR_reference_images"
  add constraint "comfyTR_reference_images_voice_only_for_characters"
    check (category = 'Character' or voice_storage_path is null);

revoke all on public."comfyTR_reference_images" from authenticated;
grant select, insert on public."comfyTR_reference_images" to authenticated;
grant update (name, description, archived_at, category, voice_storage_path)
  on public."comfyTR_reference_images" to authenticated;

commit;
