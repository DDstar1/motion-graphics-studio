alter table public."comfyTR_video_enhance_videos"
  add column if not exists start_seconds double precision not null default 0
    check (start_seconds >= 0 and start_seconds < 'Infinity'::double precision);
