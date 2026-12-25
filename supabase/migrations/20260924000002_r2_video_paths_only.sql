-- All persistent video pointers now target the private R2 videos prefix.
begin;

alter table public."comfyTR_clips"
  add constraint "comfyTR_clips_video_url_r2_only"
  check (video_url is null or video_url like 'r2:videos/%');

alter table public."comfyTR_clip_video_assets"
  add constraint "comfyTR_clip_video_assets_r2_only"
  check (storage_path like 'r2:videos/%');

commit;
