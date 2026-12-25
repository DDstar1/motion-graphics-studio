-- Voice samples stay private. A sample is attached to one library reference
-- (normally a character) and is sent only to a render requested by its owner.
begin;

alter table public."comfyTR_reference_images"
  add column if not exists voice_storage_path text,
  add constraint "comfyTR_reference_images_voice_storage_path_owner"
    check (
      voice_storage_path is null
      or voice_storage_path like owner_id::text || '/' || id::text || '/%'
    );

revoke all on public."comfyTR_reference_images" from authenticated;
grant select, insert on public."comfyTR_reference_images" to authenticated;
grant update (name, description, archived_at, voice_storage_path)
  on public."comfyTR_reference_images" to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'comfytr-voice-references',
  'comfytr-voice-references',
  false,
  12582912,
  array['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/flac']
)
on conflict (id) do nothing;

create policy "comfyTR_voice_references_owner_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'comfytr-voice-references'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
create policy "comfyTR_voice_references_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'comfytr-voice-references'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

commit;
