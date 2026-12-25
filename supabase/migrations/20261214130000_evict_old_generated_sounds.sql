-- A full sound library frees its oldest unused ElevenLabs narration and dialogue
-- recordings so new ElevenLabs audio can be saved. Uploaded sounds and music are
-- never removed automatically, and a sound still used by any clip, video edit or
-- recent dialogue job is kept.
begin;

create function public."comfyTR_evict_generated_sounds"(p_owner uuid, p_room integer default 1)
returns table(id uuid, storage_path text, upload_path text)
language plpgsql security invoker set search_path='' as $$
declare total_count integer; needed integer;
begin
  -- Same lock as comfyTR_reserve_background_sound, so counts cannot race.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('comfyTR_background_sounds:'||p_owner::text));
  select count(*) into total_count from public."comfyTR_background_sounds" s where s.owner_id=p_owner;
  needed := total_count - 100 + greatest(1, least(coalesce(p_room, 1), 20));
  if needed <= 0 then return; end if;
  return query
  with gone as (
  delete from public."comfyTR_background_sounds" d
  where d.id in (
    select s.id from public."comfyTR_background_sounds" s
    where s.owner_id=p_owner and s.status='ready'
      and s.storage_path ~ '/(elevenlabs-narration-|dialogue-)[^/]*$'
      -- Never touch audio made moments ago that a plan or dialogue job may still be attaching.
      and s.created_at < now() - interval '1 day'
      and not exists(select 1 from public."comfyTR_clip_video_edits" e where e.owner_id=p_owner
        and e.background_sounds @> jsonb_build_array(jsonb_build_object('soundId', s.id::text)))
      and not exists(select 1 from public."comfyTR_clips" c where c.owner_id=p_owner
        and c.narrator_voice->'audio'->>'soundId' = s.id::text)
      and not exists(select 1 from public."comfyTR_dialogue_jobs" j where j.updated_at > now() - interval '2 days'
        and j.turns @> jsonb_build_array(jsonb_build_object('soundId', s.id::text)))
    order by s.created_at
    limit needed
    for update skip locked)
  returning d.id, d.storage_path, d.upload_path)
  select gone.id, gone.storage_path, gone.upload_path from gone;
end $$;
revoke all on function public."comfyTR_evict_generated_sounds"(uuid,integer) from public,anon,authenticated;
grant execute on function public."comfyTR_evict_generated_sounds"(uuid,integer) to service_role;

commit;
