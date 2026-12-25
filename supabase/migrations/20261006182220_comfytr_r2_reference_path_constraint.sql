begin;

alter table public."comfyTR_reference_images"
  drop constraint if exists "comfyTR_reference_images_check";
alter table public."comfyTR_reference_images"
  drop constraint if exists "comfyTR_reference_images_storage_path_check";
alter table public."comfyTR_reference_images"
  add constraint "comfyTR_reference_images_storage_path_check"
  check (
    storage_path like owner_id::text || '/' || id::text || '/%'
    or storage_path like 'r2:references/' || owner_id::text || '/' || id::text || '/%'
  );

commit;