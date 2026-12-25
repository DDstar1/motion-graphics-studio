-- Describe/Enhance submit routes store the route request index and the
-- dispatch payload here while a worker boots, so status polls can resubmit.
-- The column was never created: every submit's "queued" update failed with
-- PGRST204, jobs stayed 'submitting', and polls never re-registered demand
-- with Vast, so no worker was ever started.
alter table public."comfyTR_tool_jobs"
  add column if not exists worker_metadata jsonb not null default '{}'::jsonb;

-- The payload holds signed storage URLs and the job's callback token, which
-- could be used to post a fake result. Owners keep reading every other
-- column; worker_metadata is server-only (service_role).
revoke select on public."comfyTR_tool_jobs" from authenticated;
grant select (id, project_id, owner_id, kind, status, vast_request_id, worker_id,
  error_message, reservation_cents, charged_cents, runtime_ms, created_at,
  updated_at, completed_at, progress, stage)
  on public."comfyTR_tool_jobs" to authenticated;
