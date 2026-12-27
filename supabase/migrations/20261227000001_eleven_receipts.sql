begin;

create table public."comfyTR_eleven_receipts" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  sound_id uuid references public."comfyTR_background_sounds"(id) on delete set null,
  project_id uuid,
  clip_id uuid,
  job_id uuid,
  operation text not null check (operation in ('tts','dialogue','transcription','music','sfx')),
  idempotency_id text not null,
  provider text not null default 'elevenlabs',
  provider_request_id text,
  provider_history_id text,
  model_id text,
  voice_id text,
  prompt text,
  r2_paths text[] not null default '{}',
  character_cost integer,
  provider_deleted boolean not null default false,
  provider_delete_attempts integer not null default 0,
  provider_delete_error text,
  created_at timestamptz not null default now()
);
create index "comfyTR_eleven_receipts_owner_created" on public."comfyTR_eleven_receipts"(owner_id, created_at desc);
create unique index "comfyTR_eleven_receipts_idempotency" on public."comfyTR_eleven_receipts"(idempotency_id) where not provider_deleted;

alter table public."comfyTR_eleven_receipts" enable row level security;
revoke all on public."comfyTR_eleven_receipts" from public, anon, authenticated;
grant select on public."comfyTR_eleven_receipts" to authenticated;
grant all on public."comfyTR_eleven_receipts" to service_role;

create policy "receipt owner reads" on public."comfyTR_eleven_receipts"
  for select to authenticated using (owner_id = (select auth.uid()));

commit;
