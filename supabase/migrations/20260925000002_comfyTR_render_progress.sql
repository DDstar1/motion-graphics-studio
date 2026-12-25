-- Live render progress reported by the worker: stage, sampling step and the
-- server times the application needs for elapsed/remaining estimates. Only the
-- service role writes it; owners already read their jobs through RLS.
alter table public."comfyTR_render_jobs"
  add column if not exists progress jsonb;
