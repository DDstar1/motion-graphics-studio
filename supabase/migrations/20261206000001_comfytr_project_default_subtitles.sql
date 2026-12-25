-- Add the default_subtitles column that the frontend already writes.
-- Without it every project update fails because PostgREST rejects the
-- unknown column, silently dropping story edits and other changes.
alter table public."comfyTR_projects"
  add column if not exists default_subtitles boolean not null default true;

grant update (default_subtitles) on public."comfyTR_projects" to authenticated;
