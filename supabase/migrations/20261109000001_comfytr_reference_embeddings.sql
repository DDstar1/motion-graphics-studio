-- Auto-generate reference images using DALL-E 3 and find similar ones via pgvector.
begin;

create extension if not exists vector;

alter table public."comfyTR_reference_images"
  add column if not exists generation_prompt text,
  add column if not exists embedding vector(1536);

-- IVF index for fast approximate cosine similarity search.
-- lists=10 is appropriate for tables with up to ~10 000 rows per owner.
create index if not exists "comfyTR_reference_images_embedding_idx"
  on public."comfyTR_reference_images"
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 10);

-- Find the closest reference image owned by a user, by cosine distance.
create or replace function "comfyTR_find_similar_reference"(
  owner_uuid uuid,
  query_embedding vector(1536),
  match_threshold float8 default 0.25
)
returns table (id uuid, name text, storage_path text)
language sql stable security definer
set search_path = public
as $$
  select r.id, r.name, r.storage_path
  from public."comfyTR_reference_images" r
  where r.owner_id = owner_uuid
    and r.archived_at is null
    and r.embedding is not null
    and (r.embedding <=> query_embedding) <= match_threshold
  order by r.embedding <=> query_embedding
  limit 1;
$$;

-- Insert a generated reference image row together with its embedding in one call.
-- float8[] is used so the JS client can pass a plain number array.
create or replace function "comfyTR_insert_generated_reference"(
  ref_uuid uuid,
  owner_uuid uuid,
  ref_name text,
  ref_description text,
  ref_category text,
  ref_storage_path text,
  ref_generation_prompt text,
  ref_embedding float8[]
)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public."comfyTR_reference_images"
    (id, owner_id, name, description, category, storage_path, generation_prompt, embedding)
  values
    (ref_uuid, owner_uuid, ref_name, ref_description, ref_category::text,
     ref_storage_path, ref_generation_prompt, ref_embedding::vector);
end;
$$;

grant execute on function "comfyTR_find_similar_reference"(uuid, vector, float8) to service_role;
grant execute on function "comfyTR_insert_generated_reference"(uuid, uuid, text, text, text, text, text, float8[]) to service_role;

commit;
