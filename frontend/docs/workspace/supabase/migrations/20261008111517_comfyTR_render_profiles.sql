-- Motion fidelity is independent from output resolution. It is inherited by
-- every continued clip and records which dedicated worker pool processed a job.
alter table public."comfyTR_clips"
  add column if not exists render_profile text not null default 'standard'
  check (render_profile in ('standard', 'enhanced'));

alter table public."comfyTR_render_jobs"
  add column if not exists render_profile text not null default 'standard'
  check (render_profile in ('standard', 'enhanced'));

grant update (render_profile) on public."comfyTR_clips" to authenticated;
