create table if not exists public."comfyTR_motion_graphics_projects" (
  project_id uuid primary key references public."comfyTR_projects"(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  narration_text text not null check (char_length(narration_text) between 1 and 5000),
  voice_id text not null,
  narration_sound_id uuid not null references public."comfyTR_background_sounds"(id),
  narration_manifest jsonb not null,
  creative_plan jsonb not null,
  current_revision integer not null default 0 check (current_revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public."comfyTR_motion_graphics_versions" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public."comfyTR_motion_graphics_projects"(project_id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  instruction text not null default '',
  source_files jsonb not null,
  source_path text not null,
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  worker_job_id text,
  status text not null default 'queued' check (status in ('queued','rendering','completed','failed')),
  progress integer not null default 0 check (progress between 0 and 100),
  repair_attempt integer not null default 0 check (repair_attempt between 0 and 2),
  repair_started_at timestamptz,
  error text,
  output_path text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(project_id, revision)
);

create index if not exists "comfyTR_motion_versions_project_idx"
  on public."comfyTR_motion_graphics_versions"(project_id, revision desc);

alter table public."comfyTR_motion_graphics_projects" enable row level security;
alter table public."comfyTR_motion_graphics_versions" enable row level security;
create policy "motion graphics project owner reads" on public."comfyTR_motion_graphics_projects"
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "motion graphics version owner reads" on public."comfyTR_motion_graphics_versions"
  for select to authenticated using (owner_id = (select auth.uid()));
revoke insert, update, delete on public."comfyTR_motion_graphics_projects" from authenticated, anon;
revoke insert, update, delete on public."comfyTR_motion_graphics_versions" from authenticated, anon;
grant select on public."comfyTR_motion_graphics_projects" to authenticated;
grant select on public."comfyTR_motion_graphics_versions" to authenticated;
grant all on public."comfyTR_motion_graphics_projects" to service_role;
grant all on public."comfyTR_motion_graphics_versions" to service_role;
