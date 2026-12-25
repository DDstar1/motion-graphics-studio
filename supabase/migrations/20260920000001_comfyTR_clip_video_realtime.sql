-- A worker delivery updates the clip row directly. Publish that change so the
-- open editor can replace its pending state with the newly stored video.
do $$
begin
  alter publication supabase_realtime add table public."comfyTR_clips";
exception
  when duplicate_object then null;
end $$;
