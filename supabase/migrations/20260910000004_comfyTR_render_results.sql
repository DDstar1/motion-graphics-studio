-- Durable RunPod render jobs and generated clip videos.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'comfytr-generated-videos',
  'comfytr-generated-videos',
  false,
  1073741824,
  array['video/mp4', 'video/x-matroska', 'video/webm', 'video/quicktime']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create table public."comfyTR_render_jobs" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  clip_id uuid not null,
  owner_id uuid not null default auth.uid() references auth.users(id),
  runpod_job_id text unique,
  status text not null default 'submitting'
    check (status in ('submitting', 'queued', 'running', 'completed', 'failed', 'cancelled')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (project_id, owner_id)
    references public."comfyTR_projects" (id, owner_id) on delete cascade,
  foreign key (clip_id, owner_id)
    references public."comfyTR_clips" (id, owner_id) on delete cascade
);

create unique index "comfyTR_one_active_render_per_project"
  on public."comfyTR_render_jobs" (project_id)
  where status in ('submitting', 'queued', 'running');
create index "comfyTR_render_jobs_clip_idx"
  on public."comfyTR_render_jobs" (clip_id, created_at desc);

create table public."comfyTR_clip_video_assets" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  clip_id uuid not null,
  render_job_id uuid not null references public."comfyTR_render_jobs" (id) on delete restrict,
  owner_id uuid not null default auth.uid() references auth.users(id),
  storage_path text not null unique,
  filename text not null,
  mime_type text not null,
  byte_size bigint not null check (byte_size > 0),
  state text not null default 'active' check (state in ('active', 'archived')),
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (project_id, owner_id)
    references public."comfyTR_projects" (id, owner_id) on delete cascade,
  foreign key (clip_id, owner_id)
    references public."comfyTR_clips" (id, owner_id) on delete cascade
);

create unique index "comfyTR_one_active_video_per_clip"
  on public."comfyTR_clip_video_assets" (clip_id)
  where state = 'active';

create or replace function public."comfyTR_publish_render_result"(
  job_uuid uuid,
  object_path text,
  original_filename text,
  content_type text,
  content_bytes bigint
) returns public."comfyTR_clip_video_assets"
language plpgsql security definer set search_path = public as $$
declare
  render_job public."comfyTR_render_jobs";
  clip_row public."comfyTR_clips";
  asset public."comfyTR_clip_video_assets";
begin
  select * into render_job from public."comfyTR_render_jobs"
    where id = job_uuid and owner_id = auth.uid() for update;
  if not found then raise exception 'Render job not found'; end if;

  select * into clip_row from public."comfyTR_clips"
    where id = render_job.clip_id and owner_id = auth.uid() for update;
  if not found or clip_row.project_id <> render_job.project_id then
    raise exception 'Render clip does not belong to this project';
  end if;
  if clip_row.status = 'validated' then
    raise exception 'Validated clips cannot receive replacement renders';
  end if;

  update public."comfyTR_clip_video_assets"
    set state = 'archived', archived_at = now()
    where clip_id = render_job.clip_id and owner_id = auth.uid() and state = 'active';

  insert into public."comfyTR_clip_video_assets" (
    project_id, clip_id, render_job_id, owner_id, storage_path,
    filename, mime_type, byte_size
  ) values (
    render_job.project_id, render_job.clip_id, render_job.id, auth.uid(),
    object_path, original_filename, content_type, content_bytes
  ) returning * into asset;

  update public."comfyTR_clips"
    set video_url = object_path, status = 'ready', updated_at = now()
    where id = render_job.clip_id;
  update public."comfyTR_render_jobs"
    set status = 'completed', completed_at = now(), updated_at = now(), error_message = null
    where id = render_job.id;
  return asset;
end $$;

alter table public."comfyTR_render_jobs" enable row level security;
alter table public."comfyTR_clip_video_assets" enable row level security;

create policy "comfyTR_render_jobs_owner" on public."comfyTR_render_jobs"
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy "comfyTR_video_assets_owner" on public."comfyTR_clip_video_assets"
  for select to authenticated using (owner_id = (select auth.uid()));

create policy "comfyTR_generated_videos_owner_read" on storage.objects
  for select to authenticated using (
    bucket_id = 'comfytr-generated-videos' and
    (storage.foldername(name))[1] = (select auth.uid()::text)
  );
create policy "comfyTR_generated_videos_owner_insert" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'comfytr-generated-videos' and
    (storage.foldername(name))[1] = (select auth.uid()::text)
  );
create policy "comfyTR_generated_videos_owner_delete" on storage.objects
  for delete to authenticated using (
    bucket_id = 'comfytr-generated-videos' and
    owner_id = (select auth.uid()::text)
  );

revoke all on public."comfyTR_render_jobs", public."comfyTR_clip_video_assets"
  from public, anon, authenticated;
grant select, insert on public."comfyTR_render_jobs" to authenticated;
grant update (runpod_job_id, status, error_message, updated_at, completed_at)
  on public."comfyTR_render_jobs" to authenticated;
grant select on public."comfyTR_clip_video_assets" to authenticated;
grant execute on function public."comfyTR_publish_render_result"(
  uuid, text, text, text, bigint
) to authenticated;
grant all on public."comfyTR_render_jobs", public."comfyTR_clip_video_assets" to service_role;

commit;
