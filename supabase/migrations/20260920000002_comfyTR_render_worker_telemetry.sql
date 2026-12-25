-- Preserve the GPU identity and final worker memory snapshot returned by the
-- Serverless worker. This is operational metadata only: it contains no prompt,
-- reference, account, or video data.
alter table public."comfyTR_render_jobs"
  add column if not exists worker_metadata jsonb;

comment on column public."comfyTR_render_jobs".worker_metadata is
  'Final RunPod worker GPU and memory snapshot captured with a completed render.';
