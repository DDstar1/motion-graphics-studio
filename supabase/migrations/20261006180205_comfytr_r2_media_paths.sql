begin;

alter table public."comfyTR_reference_images" drop constraint if exists "comfyTR_reference_images_storage_path_check";
alter table public."comfyTR_reference_images" add constraint "comfyTR_reference_images_storage_path_check"
  check (storage_path like owner_id::text || '/' || id::text || '/%' or storage_path like 'r2:references/' || owner_id::text || '/' || id::text || '/%');

alter table public."comfyTR_reference_images" drop constraint if exists "comfyTR_reference_images_voice_storage_path_owner";
alter table public."comfyTR_reference_images" add constraint "comfyTR_reference_images_voice_storage_path_owner"
  check (voice_storage_path is null or voice_storage_path like owner_id::text || '/' || id::text || '/%' or voice_storage_path like 'r2:voice-references/' || owner_id::text || '/' || id::text || '/%');

alter table public."comfyTR_platform_voices" drop constraint if exists "comfyTR_platform_voices_storage_path";
alter table public."comfyTR_platform_voices" add constraint "comfyTR_platform_voices_storage_path"
  check (storage_path is null or storage_path like id::text || '/%' or storage_path like 'r2:voices/platform/' || id::text || '/%');

alter table public."comfyTR_user_voices" drop constraint if exists "comfyTR_user_voices_storage_path";
alter table public."comfyTR_user_voices" add constraint "comfyTR_user_voices_storage_path"
  check (storage_path is null or storage_path like id::text || '/%' or storage_path like 'r2:voices/user/' || id::text || '/%');

commit;