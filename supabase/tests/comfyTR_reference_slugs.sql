begin;
-- Exercise creator RLS and database triggers without leaving test records.
select set_config('request.jwt.claim.sub', (select owner_id::text from public."comfyTR_reference_images" limit 1), true);
set local role authenticated;
do $$
declare
  owner uuid := auth.uid();
  first_id uuid := gen_random_uuid();
  second_id uuid := gen_random_uuid();
  third_id uuid := gen_random_uuid();
  prefix text := 'Slug Test ' || replace(gen_random_uuid()::text, '-', '');
  first_slug text;
  actual text;
begin
  insert into public."comfyTR_reference_images"(id,owner_id,name,storage_path,slug)
    values(first_id,owner,prefix || ' A B',owner || '/' || first_id || '/test.png','client_cannot_choose') returning slug into first_slug;
  if first_slug <> lower(replace(prefix || ' A B', ' ', '_')) then raise exception 'Wrong generated slug'; end if;
  insert into public."comfyTR_reference_images"(id,owner_id,name,storage_path)
    values(second_id,owner,prefix || ' A-B',owner || '/' || second_id || '/test.png') returning slug into actual;
  if actual <> first_slug || '_2' then raise exception 'Slug collision was not resolved'; end if;
  begin
    update public."comfyTR_reference_images" set slug='replace_slug' where id=first_id;
    raise exception 'Client unexpectedly has permission to edit slug';
  exception when insufficient_privilege then null;
  end;
  update public."comfyTR_reference_images" set name=prefix || ' renamed'
    where id=first_id returning slug into actual;
  if actual <> first_slug then raise exception 'Stable slug changed'; end if;
  update public."comfyTR_reference_images" set archived_at=now() where id=first_id;
  insert into public."comfyTR_reference_images"(id,owner_id,name,storage_path)
    values(third_id,owner,prefix || ' A B',owner || '/' || third_id || '/test.png') returning slug into actual;
  if actual <> first_slug || '_3' then raise exception 'Archived slug was reused'; end if;
end $$;
rollback;
