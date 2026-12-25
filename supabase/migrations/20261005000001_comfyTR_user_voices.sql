begin;

create table if not exists public."comfyTR_user_voices" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  voice_description text not null check (char_length(voice_description) between 1 and 1000),
  sample_text text not null check (char_length(sample_text) between 1 and 2000),
  language text not null default 'English',
  seed bigint not null,
  tags text[] not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'ready', 'failed', 'archived')),
  runpod_job_id text unique,
  storage_path text,
  error_message text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint "comfyTR_user_voices_storage_path" check (storage_path is null or storage_path like id::text || '/%')
);

create index if not exists "comfyTR_user_voices_owner_created" on public."comfyTR_user_voices" (owner_id, created_at desc);

revoke all on public."comfyTR_user_voices" from public, anon, authenticated;
grant select, insert, update, delete on public."comfyTR_user_voices" to service_role;

alter table public."comfyTR_reference_images"
  add column if not exists user_voice_id uuid references public."comfyTR_user_voices"(id) on delete set null,
  add column if not exists user_voice_name text;

alter table public."comfyTR_reference_images"
  drop constraint if exists "comfyTR_reference_images_user_voice_only_for_characters";
alter table public."comfyTR_reference_images"
  add constraint "comfyTR_reference_images_user_voice_only_for_characters"
  check (category = 'Character' or user_voice_id is null);

revoke all on public."comfyTR_reference_images" from authenticated;
grant select, insert on public."comfyTR_reference_images" to authenticated;
grant update (name, description, archived_at, category, voice_storage_path, platform_voice_id, platform_voice_name, user_voice_id, user_voice_name)
  on public."comfyTR_reference_images" to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comfytr-user-voices', 'comfytr-user-voices', false, 12582912, array['audio/wav'])
on conflict (id) do nothing;

commit;