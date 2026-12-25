-- Permit permanent project deletion without deleting the account's immutable billing history.
begin;

alter table public."comfyTR_clip_video_assets"
  drop constraint if exists "comfyTR_clip_video_assets_render_job_id_fkey";
alter table public."comfyTR_clip_video_assets"
  add constraint "comfyTR_clip_video_assets_render_job_id_fkey"
  foreign key (render_job_id) references public."comfyTR_render_jobs" (id) on delete cascade;

alter table public."comfyTR_wallet_ledger"
  drop constraint if exists "comfyTR_wallet_ledger_render_job_id_fkey";
alter table public."comfyTR_wallet_ledger"
  add constraint "comfyTR_wallet_ledger_render_job_id_fkey"
  foreign key (render_job_id) references public."comfyTR_render_jobs" (id) on delete set null;

commit;