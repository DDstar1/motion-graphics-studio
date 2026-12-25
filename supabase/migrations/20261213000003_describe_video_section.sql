alter table public."comfyTR_describe_videos"
  add column start_seconds double precision not null default 0
  check (start_seconds >= 0 and start_seconds < 'Infinity'::double precision);
