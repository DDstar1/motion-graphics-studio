-- Persist the user's chosen scope for a full-story run. This lets a resumed
-- run skip clips that were intentionally left out of a batch.
alter table public."comfyTR_story_runs"
  add column if not exists selected_clip_ids uuid[] not null default '{}';
