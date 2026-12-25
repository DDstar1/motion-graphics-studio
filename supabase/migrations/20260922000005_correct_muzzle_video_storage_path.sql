begin;
select set_config('comfytr.allow_chain_regeneration', 'on', true);

update public."comfyTR_clip_video_assets"
set storage_path = '341bf0c2-37dc-4899-a40e-7eee6b18105c/8c7a288b-bb62-4b9b-9f5e-d060a7c33626/b9b90184-d4f9-414d-9f0e-3128031ce207/c7388e8b-f666-4c6d-87e4-55de2b5b46ce.mp4'
where id = '327ecd60-7153-4ebe-a7c1-db44ce29dcb6'
  and state = 'active'
  and byte_size >= 100000;

update public."comfyTR_clips"
set video_url = '341bf0c2-37dc-4899-a40e-7eee6b18105c/8c7a288b-bb62-4b9b-9f5e-d060a7c33626/b9b90184-d4f9-414d-9f0e-3128031ce207/c7388e8b-f666-4c6d-87e4-55de2b5b46ce.mp4',
    updated_at = now()
where id = 'b9b90184-d4f9-414d-9f0e-3128031ce207';
commit;