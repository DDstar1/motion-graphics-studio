-- Enable Realtime for comfyTR_project_references so INSERT events stream to the
-- client while reference images are being generated.  REPLICA IDENTITY FULL is
-- required for column-filter subscriptions (project_id=eq.{id}) to work.
alter table public."comfyTR_project_references" replica identity full;
alter publication supabase_realtime add table public."comfyTR_project_references";
