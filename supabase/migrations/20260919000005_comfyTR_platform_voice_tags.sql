alter table public."comfyTR_platform_voices"
  add column if not exists tags text[] not null default '{}';
