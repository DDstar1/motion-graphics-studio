begin;
select set_config('comfytr.allow_chain_regeneration', 'on', true);

update public."comfyTR_clip_video_assets"
set state = 'archived', archived_at = now()
where id = '4455b0d7-ed2d-49a3-9bac-4b763687dc40'
  and clip_id = 'b9b90184-d4f9-414d-9f0e-3128031ce207'
  and byte_size < 100000;

update public."comfyTR_clip_video_assets"
set state = 'active', archived_at = null
where id = '327ecd60-7153-4ebe-a7c1-db44ce29dcb6'
  and clip_id = 'b9b90184-d4f9-414d-9f0e-3128031ce207'
  and byte_size >= 100000;

update public."comfyTR_clips" c
set video_url = a.storage_path,
    status = 'validated',
    updated_at = now()
from public."comfyTR_clip_video_assets" a
where c.id = 'b9b90184-d4f9-414d-9f0e-3128031ce207'
  and a.id = '327ecd60-7153-4ebe-a7c1-db44ce29dcb6'
  and a.state = 'active';
commit;