-- Scene cuts. The Extender chains clips into one continuous take and has no cut
-- primitive, so a cut is produced by rendering a new chain under its own
-- cache_namespace. A clip that does not continue the previous one starts a new
-- chain; the first clip of a project always starts one.
--
-- Defaulting to true keeps every existing project behaving exactly as before:
-- one chain from clip 1.

alter table public."comfyTR_clips"
  add column if not exists continues_previous boolean not null default true;

-- UPDATE is granted per column on this table, so the new column needs its own
-- grant or the client's saves silently stop writing it.
grant update (continues_previous) on public."comfyTR_clips" to authenticated;
