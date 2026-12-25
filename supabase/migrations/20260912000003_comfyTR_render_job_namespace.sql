-- Recovering a render whose own Runpod job has expired.
--
-- A generation job's own /status result is only queryable for a limited window
-- after it completes (observed ~30 minutes for an async job). The video itself
-- survives on the Network Volume indefinitely, because the Extender's disk
-- cache writes an assembled preview there as ordinary operation. The worker's
-- new "fetch" job type reads that back, but it needs the exact cache_namespace
-- the original render used. That value is derived server-side from stored clip
-- order at submission time, and clip order can change afterwards (a clip could
-- be removed, or its chain reassigned), so it has to be captured on the job
-- row rather than recomputed when recovery is needed.

-- authenticated already holds table-level select/insert on this table, which
-- covers the new column too; only update is granted per-column here, and
-- cache_namespace is written once at insert and never updated.
alter table public."comfyTR_render_jobs"
  add column if not exists cache_namespace text;
