-- Project setting: draw "Clip N" in the top-right corner of merged videos so a
-- played-back story can be matched to its clips. On by default (owner decision
-- 2026-12-14). Applies to every clip in the project's merged video.
alter table public."comfyTR_projects"
  add column if not exists merge_clip_numbers boolean not null default true;
