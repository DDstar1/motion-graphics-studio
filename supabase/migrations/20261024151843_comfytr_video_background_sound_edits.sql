begin;

alter table public."comfyTR_clip_video_edits"
  add column background_sounds jsonb not null default '[]'::jsonb
    check (jsonb_typeof(background_sounds) = 'array' and jsonb_array_length(background_sounds) <= 20);
alter table public."comfyTR_clip_video_edits" drop constraint "comfyTR_clip_video_edits_removed_check";
alter table public."comfyTR_clip_video_edits" add constraint "comfyTR_clip_video_edits_removed_check"
  check (jsonb_typeof(removed) = 'array' and jsonb_array_length(removed) between 0 and 50);
alter table public."comfyTR_clip_video_edits" add constraint "comfyTR_clip_video_edits_has_changes"
  check (jsonb_array_length(removed) > 0 or jsonb_array_length(background_sounds) > 0);
create index "comfyTR_clip_video_edits_sounds" on public."comfyTR_clip_video_edits" using gin(background_sounds jsonb_path_ops);

-- Keep the existing source/revision compare-and-swap. Sound row locks coordinate
-- with library deletion, so no saved edit can reference a concurrently deleted sound.
create or replace function public."comfyTR_commit_video_edit"(p_owner uuid,p_clip uuid,p_source text,p_expected uuid,p_edit jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public."comfyTR_clips"; previous uuid; sounds jsonb; wanted uuid; available uuid;
begin
  select * into c from public."comfyTR_clips" where id=p_clip and owner_id=p_owner for update;
  if not found or c.video_url is distinct from p_source then return false; end if;
  select revision into previous from public."comfyTR_clip_video_edits" where clip_id=p_clip;
  if previous is distinct from p_expected then return false; end if;
  if exists(select 1 from public."comfyTR_render_jobs" where clip_id=p_clip and status in ('submitting','queued','running')) then return false; end if;
  if p_edit is null then
    delete from public."comfyTR_clip_video_edits" where clip_id=p_clip;
  else
    if p_edit->>'storage_path' not like 'r2:videos/'||p_owner::text||'/'||c.project_id::text||'/edits/'||p_clip::text||'/%' then
      raise exception 'Invalid edited video path';
    end if;
    sounds := coalesce(p_edit->'background_sounds','[]'::jsonb);
    if jsonb_typeof(sounds) <> 'array' or jsonb_array_length(sounds) > 20 then
      raise exception 'Invalid background sounds';
    end if;
    for wanted in select distinct (value->>'soundId')::uuid from jsonb_array_elements(sounds) order by 1 loop
      select id into available from public."comfyTR_background_sounds"
        where id=wanted and owner_id=p_owner and status='ready' for share;
      if not found then return false; end if;
    end loop;
    insert into public."comfyTR_clip_video_edits"(clip_id,owner_id,project_id,revision,source_path,original_duration,duration,removed,background_sounds,storage_path)
      values(p_clip,p_owner,c.project_id,(p_edit->>'revision')::uuid,p_source,(p_edit->>'original_duration')::double precision,
        (p_edit->>'duration')::double precision,p_edit->'removed',sounds,p_edit->>'storage_path')
      on conflict(clip_id) do update set revision=excluded.revision,source_path=excluded.source_path,
        original_duration=excluded.original_duration,duration=excluded.duration,removed=excluded.removed,
        background_sounds=excluded.background_sounds,storage_path=excluded.storage_path,updated_at=now();
  end if;
  return true;
end $$;
revoke all on function public."comfyTR_commit_video_edit"(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public."comfyTR_commit_video_edit"(uuid,uuid,text,uuid,jsonb) to service_role;

commit;
