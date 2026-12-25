-- A full-story render is a durable sequence. It records intent and progress
-- independently from any browser tab, while comfyTR_render_jobs remains the
-- authoritative record for the currently submitted GPU job.
create table if not exists public."comfyTR_story_runs" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public."comfyTR_projects"(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'stopped', 'completed', 'failed')),
  next_position integer not null default 0 check (next_position >= 0),
  active_clip_id uuid references public."comfyTR_clips"(id) on delete set null,
  stop_requested boolean not null default false,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create unique index if not exists "comfyTR_story_runs_one_active_project"
  on public."comfyTR_story_runs" (project_id)
  where status = 'running';
create index if not exists "comfyTR_story_runs_owner_project"
  on public."comfyTR_story_runs" (owner_id, project_id, updated_at desc);

alter table public."comfyTR_story_runs" enable row level security;

drop policy if exists "story runs owned read" on public."comfyTR_story_runs";
create policy "story runs owned read" on public."comfyTR_story_runs"
  for select to authenticated using (owner_id = auth.uid());
drop policy if exists "story runs owned insert" on public."comfyTR_story_runs";
create policy "story runs owned insert" on public."comfyTR_story_runs"
  for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists "story runs owned update" on public."comfyTR_story_runs";
create policy "story runs owned update" on public."comfyTR_story_runs"
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

grant select, insert, update on public."comfyTR_story_runs" to authenticated;

do $$
begin
  alter publication supabase_realtime add table public."comfyTR_story_runs";
exception
  when duplicate_object then null;
end $$;
