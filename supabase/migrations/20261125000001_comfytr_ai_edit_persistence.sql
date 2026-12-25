-- AI Edit video metadata (the actual file lives in R2)
create table "comfyTR_ai_edit_videos" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references "comfyTR_projects"(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  storage_path text not null,
  duration double precision not null,
  width integer not null,
  height integer not null,
  fps double precision not null default 30,
  total_frames integer not null,
  created_at timestamptz not null default now()
);

alter table "comfyTR_ai_edit_videos" enable row level security;
create policy "owner_select" on "comfyTR_ai_edit_videos" for select using (auth.uid() = owner_id);
create policy "owner_insert" on "comfyTR_ai_edit_videos" for insert with check (auth.uid() = owner_id);
create policy "owner_delete" on "comfyTR_ai_edit_videos" for delete using (auth.uid() = owner_id);

create index idx_ai_edit_videos_project on "comfyTR_ai_edit_videos"(project_id);

-- AI Edit sections (frame ranges + prompt text)
create table "comfyTR_ai_edit_sections" (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references "comfyTR_ai_edit_videos"(id) on delete cascade,
  project_id uuid not null references "comfyTR_projects"(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  start_frame integer not null,
  end_frame integer not null,
  text text not null default '',
  expanded_prompt text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table "comfyTR_ai_edit_sections" enable row level security;
create policy "owner_select" on "comfyTR_ai_edit_sections" for select using (auth.uid() = owner_id);
create policy "owner_insert" on "comfyTR_ai_edit_sections" for insert with check (auth.uid() = owner_id);
create policy "owner_update" on "comfyTR_ai_edit_sections" for update using (auth.uid() = owner_id);
create policy "owner_delete" on "comfyTR_ai_edit_sections" for delete using (auth.uid() = owner_id);

create index idx_ai_edit_sections_project on "comfyTR_ai_edit_sections"(project_id);
create index idx_ai_edit_sections_video on "comfyTR_ai_edit_sections"(video_id);
