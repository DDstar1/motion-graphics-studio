-- Discard legacy Supabase video pointers. New renders use private R2 paths.
begin;

do $$
begin
  if exists (
    select 1 from public."comfyTR_render_jobs"
    where status in ('submitting', 'queued', 'running')
  ) then
    raise exception 'Cannot retire legacy videos while a render is active';
  end if;
  perform set_config('comfytr.allow_chain_regeneration', 'on', true);
end $$;

update public."comfyTR_clips"
set status = 'draft', video_url = null, revision = revision + 1
where video_url is not null and video_url not like 'r2:%';

delete from public."comfyTR_clip_video_assets"
where storage_path not like 'r2:%';

commit;
