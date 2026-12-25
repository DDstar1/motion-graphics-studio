-- This database is shared. Preserve the exact comfyTR_ prefix with quoted names.
begin;

create table public."comfyTR_projects" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  title text not null check (length(trim(title)) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (id, owner_id)
);

create table public."comfyTR_reference_images" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  name text not null check (length(trim(name)) between 1 and 200),
  description text not null default '',
  bucket_id text not null default 'comfytr-reference-images'
    check (bucket_id = 'comfytr-reference-images'),
  storage_path text not null unique,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (id, owner_id),
  check (storage_path like owner_id::text || '/' || id::text || '/%')
);

create table public."comfyTR_project_references" (
  project_id uuid not null,
  reference_image_id uuid not null,
  owner_id uuid not null default auth.uid() references auth.users(id),
  mention_name text not null check (length(trim(mention_name)) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (project_id, reference_image_id),
  unique (project_id, mention_name),
  foreign key (project_id, owner_id)
    references public."comfyTR_projects" (id, owner_id) on delete cascade,
  foreign key (reference_image_id, owner_id)
    references public."comfyTR_reference_images" (id, owner_id)
);

create index "comfyTR_projects_owner_idx" on public."comfyTR_projects" (owner_id);
create index "comfyTR_reference_images_owner_idx" on public."comfyTR_reference_images" (owner_id);
create index "comfyTR_project_references_owner_idx" on public."comfyTR_project_references" (owner_id);
create index "comfyTR_project_references_image_idx" on public."comfyTR_project_references" (reference_image_id, owner_id);

alter table public."comfyTR_projects" enable row level security;
alter table public."comfyTR_reference_images" enable row level security;
alter table public."comfyTR_project_references" enable row level security;

create policy "comfyTR_projects_owner" on public."comfyTR_projects"
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy "comfyTR_reference_images_owner" on public."comfyTR_reference_images"
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy "comfyTR_project_references_owner" on public."comfyTR_project_references"
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- Explicit grants override any permissive default privileges on the shared DB.
revoke all on public."comfyTR_projects", public."comfyTR_reference_images",
  public."comfyTR_project_references" from public, anon, authenticated;
grant select, insert, delete on public."comfyTR_projects" to authenticated;
grant update (title) on public."comfyTR_projects" to authenticated;
grant select, insert on public."comfyTR_reference_images" to authenticated;
grant update (name, description, archived_at) on public."comfyTR_reference_images" to authenticated;
grant select, insert, delete on public."comfyTR_project_references" to authenticated;
grant update (mention_name) on public."comfyTR_project_references" to authenticated;
grant all on public."comfyTR_projects", public."comfyTR_reference_images",
  public."comfyTR_project_references" to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comfytr-reference-images', 'comfytr-reference-images', true, 20971520,
  array['image/jpeg', 'image/png', 'image/webp']);

-- Public URL downloads need no SELECT policy. Listing stays account-owned.
create policy "comfyTR_images_owner_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'comfytr-reference-images'
    and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy "comfyTR_images_owner_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'comfytr-reference-images'
    and (storage.foldername(name))[1] = (select auth.uid()::text));

-- No client UPDATE/DELETE: replace images using new IDs/paths and archive old
-- library records. Existing projects retain the original image bytes.
commit;
