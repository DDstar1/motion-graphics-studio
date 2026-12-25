-- AI Edit generation reuses the render pipeline (job row, wallet hold, GPU
-- dispatch, watchdog, refunds). Each AI Edit video gets one hidden "edit
-- target" clip in its AI Edit project; a finished edit lands on that clip's
-- video_url until the owner accepts or discards it.
alter table public."comfyTR_ai_edit_videos"
  add column if not exists clip_id uuid references public."comfyTR_clips"(id) on delete set null,
  add column if not exists previous_storage_path text;

create unique index if not exists idx_ai_edit_videos_clip
  on public."comfyTR_ai_edit_videos"(clip_id) where clip_id is not null;
