-- Add progress tracking columns to tool jobs so the UI can show granular
-- loading states (download %, processing steps) like render jobs.
alter table public."comfyTR_tool_jobs"
  add column if not exists progress double precision,
  add column if not exists stage text;

-- Allow service_role (callback) to write these columns; RLS already lets
-- owners read their own rows.
grant update (progress, stage) on public."comfyTR_tool_jobs" to service_role;
