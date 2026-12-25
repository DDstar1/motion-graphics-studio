begin;

alter table public."comfyTR_reference_images"
  add column if not exists platform_voice_id uuid references public."comfyTR_platform_voices"(id) on delete set null;

alter table public."comfyTR_reference_images"
  add constraint "comfyTR_reference_images_platform_voice_only_for_characters"
    check (category = 'Character' or platform_voice_id is null);

revoke all on public."comfyTR_reference_images" from authenticated;
grant select, insert on public."comfyTR_reference_images" to authenticated;
grant update (name, description, archived_at, category, voice_storage_path, platform_voice_id)
  on public."comfyTR_reference_images" to authenticated;

commit;
