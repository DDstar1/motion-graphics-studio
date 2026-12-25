-- Render requests go through the API, which verifies the owner and selects
-- worker options. Keep the existing owner reads and legacy status updates.
revoke insert on public."comfyTR_render_jobs" from authenticated;
