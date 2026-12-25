-- Run with: supabase db query --linked --file supabase/tests/comfyTR_reference_library.sql
-- Uses one existing account without changing it. All fixture rows are rolled back.
begin;
do $$
declare
  actor uuid;
  project uuid := gen_random_uuid();
  reference uuid := gen_random_uuid();
  found_rows integer;
begin
  select id into actor from auth.users order by id limit 1;
  if actor is null then
    raise exception 'An existing auth account is required for this rollback-only test';
  end if;
  if not exists (select 1 from storage.buckets
    where id = 'comfytr-reference-images' and public
      and file_size_limit = 20971520
      and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']) then
    raise exception 'Public image bucket configuration is incorrect';
  end if;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  set local role authenticated;
  insert into public."comfyTR_projects" (id, title) values (project, 'Rollback test');
  insert into public."comfyTR_reference_images" (id, name, storage_path)
    values (reference, 'Rollback image', actor::text || '/' || reference::text || '/original.png');
  insert into public."comfyTR_project_references" (project_id, reference_image_id, mention_name)
    values (project, reference, 'TestCharacter');
  select count(*) into found_rows from public."comfyTR_reference_images" where id = reference;
  if found_rows <> 1 then raise exception 'Owner cannot read own image record'; end if;

  begin
    update public."comfyTR_reference_images" set storage_path = 'replaced.png' where id = reference;
    raise exception 'Image path replacement was incorrectly allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public."comfyTR_reference_images" where id = reference;
    raise exception 'Image deletion was incorrectly allowed';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  select count(*) into found_rows from public."comfyTR_projects" where id = project;
  if found_rows <> 0 then raise exception 'Cross-account project read allowed'; end if;
  select count(*) into found_rows from public."comfyTR_reference_images" where id = reference;
  if found_rows <> 0 then raise exception 'Cross-account image record read allowed'; end if;
  select count(*) into found_rows from public."comfyTR_project_references" where project_id = project;
  if found_rows <> 0 then raise exception 'Cross-account reference link read allowed'; end if;
  update public."comfyTR_projects" set title = 'Forbidden edit' where id = project;
  get diagnostics found_rows = row_count;
  if found_rows <> 0 then raise exception 'Cross-account project update allowed'; end if;
  begin
    insert into public."comfyTR_projects" (owner_id, title) values (actor, 'Forbidden owner');
    raise exception 'Cross-account insert allowed';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  update public."comfyTR_reference_images" set archived_at = now() where id = reference;
  delete from public."comfyTR_projects" where id = project;
  select count(*) into found_rows from public."comfyTR_reference_images" where id = reference;
  if found_rows <> 1 then raise exception 'Project deletion removed account image'; end if;
  select count(*) into found_rows from public."comfyTR_project_references" where project_id = project;
  if found_rows <> 0 then raise exception 'Project deletion did not remove its links'; end if;

  set local role anon;
  begin
    perform count(*) from public."comfyTR_reference_images";
    raise exception 'Anonymous access to account library records was allowed';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;
rollback;
select 'PASS: public bucket, owner access, account isolation, immutable image paths, archive, project deletion, anonymous metadata denial; fixtures rolled back' as result;
