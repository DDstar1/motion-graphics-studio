-- New reference names are unique for each account, ignoring case and outer whitespace.
-- Existing duplicates remain untouched so older libraries continue to work.
create or replace function public."comfyTR_reject_duplicate_reference_name"()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  normalized_name text := lower(btrim(new.name));
begin
  if new.archived_at is null then
    perform pg_advisory_xact_lock(hashtext(new.owner_id::text || ':' || normalized_name));
    if exists (
      select 1
      from public."comfyTR_reference_images" existing
      where existing.owner_id = new.owner_id
        and existing.archived_at is null
        and lower(btrim(existing.name)) = normalized_name
        and existing.id is distinct from new.id
    ) then
      raise exception using
        errcode = '23505',
        constraint = 'comfyTR_reference_images_owner_name_unique',
        message = format('A reference named "%s" already exists in this account.', new.name);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists "comfyTR_reference_images_reject_duplicate_name" on public."comfyTR_reference_images";
create trigger "comfyTR_reference_images_reject_duplicate_name"
  before insert or update of owner_id, name, archived_at
  on public."comfyTR_reference_images"
  for each row execute function public."comfyTR_reject_duplicate_reference_name"();