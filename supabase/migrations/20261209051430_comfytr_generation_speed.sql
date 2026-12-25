alter table public."comfyTR_projects"
  add column generation_speed text not null default 'slow'
  check (generation_speed in ('slow', 'fast'));
alter table public."comfyTR_clips"
  add column generation_speed text
  check (generation_speed in ('slow', 'fast'));

grant insert (generation_speed), update (generation_speed) on public."comfyTR_projects" to authenticated;
grant insert (generation_speed), update (generation_speed) on public."comfyTR_clips" to authenticated;
