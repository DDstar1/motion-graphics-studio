-- Per-clip render speed/detail setting. Existing clips retain the 8-step result.
begin;

alter table public."comfyTR_clips"
  add column if not exists render_preset text not null default 'cinematic'
  check (render_preset in ('quick', 'cinematic'));

grant update (render_preset) on public."comfyTR_clips" to authenticated;

commit;