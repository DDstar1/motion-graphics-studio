-- Owner-managed Qwen voice catalogue. Samples are private and published only
-- after the owner accepts the generated result.
begin;

create table if not exists public."comfyTR_platform_voices" (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  voice_description text not null check (char_length(voice_description) between 1 and 1000),
  sample_text text not null check (char_length(sample_text) between 1 and 2000),
  language text not null default 'English',
  seed bigint not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'ready', 'failed', 'archived')),
  runpod_job_id text unique,
  storage_path text,
  error_message text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint "comfyTR_platform_voices_storage_path" check (storage_path is null or storage_path like id::text || '/%')
);

revoke all on public."comfyTR_platform_voices" from public, anon, authenticated;
grant select, insert, update, delete on public."comfyTR_platform_voices" to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comfytr-platform-voices', 'comfytr-platform-voices', false, 12582912, array['audio/wav'])
on conflict (id) do nothing;

commit;
