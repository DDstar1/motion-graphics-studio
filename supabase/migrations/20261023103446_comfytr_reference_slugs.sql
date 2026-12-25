-- Stable account-scoped mention handles; names remain editable display labels.
alter table public."comfyTR_reference_images" add column slug text;
create unique index "comfyTR_reference_images_owner_slug_key"
  on public."comfyTR_reference_images" (owner_id, slug);

create function public."comfyTR_assign_reference_slug"()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  base text;
  candidate text;
  suffix integer := 1;
begin
  if tg_op = 'UPDATE' and old.slug is not null then
    new.slug := old.slug;
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.owner_id::text, 731));
  base := trim(both '_' from pg_catalog.regexp_replace(pg_catalog.lower(new.name), '[^a-z0-9]+', '_', 'g'));
  base := pg_catalog.rtrim(pg_catalog.left(coalesce(nullif(base, ''), 'reference'), 140), '_');
  candidate := base;
  while exists (select 1 from public."comfyTR_reference_images" r
    where r.owner_id = new.owner_id and r.slug = candidate and r.id <> new.id) loop
    suffix := suffix + 1;
    candidate := base || '_' || suffix::text;
  end loop;
  -- Ignore client-supplied slugs, including on direct API inserts.
  new.slug := candidate;
  return new;
end;
$$;
create trigger "comfyTR_reference_images_assign_slug"
  before insert or update on public."comfyTR_reference_images"
  for each row execute function public."comfyTR_assign_reference_slug"();

do $$
declare ref record;
begin
  for ref in select id from public."comfyTR_reference_images" order by created_at, id loop
    update public."comfyTR_reference_images" set slug = null where id = ref.id;
  end loop;
end $$;
alter table public."comfyTR_reference_images" alter column slug set not null;
alter table public."comfyTR_reference_images" add constraint "comfyTR_reference_images_slug_format"
  check (slug ~ '^[a-z0-9]+(_[a-z0-9]+)*$' and length(slug) <= 160);
