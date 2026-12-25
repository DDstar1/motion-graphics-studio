ALTER TABLE "comfyTR_motion_graphics_projects"
  ADD COLUMN IF NOT EXISTS render_cache jsonb;

COMMENT ON COLUMN "comfyTR_motion_graphics_projects".render_cache IS
  'Cached results from the last successful image+source generation so render retries skip regeneration.';
