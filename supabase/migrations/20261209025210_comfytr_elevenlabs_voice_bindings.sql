alter table public."comfyTR_platform_voices"
  add column elevenlabs_voice_id text,
  add column elevenlabs_sync_status text not null default 'pending'
    check (elevenlabs_sync_status in ('pending', 'processing', 'ready', 'failed')),
  add column elevenlabs_preview_storage_path text,
  add column elevenlabs_synced_at timestamptz,
  add column elevenlabs_error_message text,
  add column elevenlabs_migration_state jsonb;

alter table public."comfyTR_user_voices"
  add column elevenlabs_voice_id text,
  add column elevenlabs_sync_status text not null default 'pending'
    check (elevenlabs_sync_status in ('pending', 'processing', 'ready', 'failed')),
  add column elevenlabs_preview_storage_path text,
  add column elevenlabs_synced_at timestamptz,
  add column elevenlabs_error_message text,
  add column elevenlabs_migration_state jsonb;

create table public."comfyTR_character_voices" (
  project_id uuid not null references public."comfyTR_projects"(id) on delete cascade,
  character_key text not null check (length(character_key) between 1 and 160),
  character_name text not null,
  gender text check (gender in ('male', 'female')),
  voice_id text not null,
  internal_voice_id uuid,
  source text not null check (source in ('default', 'platform', 'user')),
  aliases text[] not null default '{}',
  primary key (project_id, character_key)
);
alter table public."comfyTR_character_voices" enable row level security;
revoke all on public."comfyTR_character_voices" from public, anon, authenticated;
grant select, insert, update, delete on public."comfyTR_character_voices" to service_role;

create table public."comfyTR_dialogue_jobs" (
  render_job_id uuid primary key references public."comfyTR_render_jobs"(id) on delete cascade,
  clip_id uuid not null references public."comfyTR_clips"(id) on delete cascade,
  source_path text not null,
  status text not null default 'pending' check (status in (
    'pending', 'extracting_audio', 'transcribing', 'mapping_characters', 'converting_dialogue',
    'completed', 'partially_completed', 'failed', 'skipped'
  )),
  transcript jsonb,
  turns jsonb not null default '[]',
  lease_until timestamptz,
  lease_token uuid,
  attempts integer not null default 0,
  updated_at timestamptz not null default now()
);
create index on public."comfyTR_dialogue_jobs"(status, updated_at);
alter table public."comfyTR_dialogue_jobs" enable row level security;
revoke all on public."comfyTR_dialogue_jobs" from public, anon, authenticated;
grant select, insert, update, delete on public."comfyTR_dialogue_jobs" to service_role;
