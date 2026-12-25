begin;
create table public."comfyTR_clip_video_edits" (
  clip_id uuid primary key references public."comfyTR_clips"(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public."comfyTR_projects"(id) on delete cascade,
  revision uuid not null,
  source_path text not null,
  original_duration double precision not null check(original_duration > 0 and original_duration <= 600),
  duration double precision not null check(duration >= 0.1 and duration <= original_duration),
  removed jsonb not null check(jsonb_typeof(removed) = 'array' and jsonb_array_length(removed) between 1 and 50),
  storage_path text not null,
  updated_at timestamptz not null default now()
);
create index "comfyTR_clip_video_edits_project" on public."comfyTR_clip_video_edits"(owner_id,project_id);
alter table public."comfyTR_clip_video_edits" enable row level security;
create policy "Owners read video edits" on public."comfyTR_clip_video_edits" for select to authenticated using(owner_id=(select auth.uid()));
revoke all on public."comfyTR_clip_video_edits" from anon,authenticated;
grant select on public."comfyTR_clip_video_edits" to authenticated;
grant all on public."comfyTR_clip_video_edits" to service_role;

-- Commit/reset only if neither the original nor the prior edit changed while processing.
create function public."comfyTR_commit_video_edit"(p_owner uuid,p_clip uuid,p_source text,p_expected uuid,p_edit jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public."comfyTR_clips"; previous uuid;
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
    insert into public."comfyTR_clip_video_edits"(clip_id,owner_id,project_id,revision,source_path,original_duration,duration,removed,storage_path)
      values(p_clip,p_owner,c.project_id,(p_edit->>'revision')::uuid,p_source,(p_edit->>'original_duration')::double precision,
        (p_edit->>'duration')::double precision,p_edit->'removed',p_edit->>'storage_path')
      on conflict(clip_id) do update set revision=excluded.revision,source_path=excluded.source_path,
        original_duration=excluded.original_duration,duration=excluded.duration,removed=excluded.removed,storage_path=excluded.storage_path,updated_at=now();
  end if;
  return true;
end $$;
revoke all on function public."comfyTR_commit_video_edit"(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public."comfyTR_commit_video_edit"(uuid,uuid,text,uuid,jsonb) to service_role;

create function public."comfyTR_invalidate_video_edits"() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.video_url is distinct from old.video_url then
    delete from public."comfyTR_clip_video_edits" where clip_id=new.id;
  end if;
  return new;
end $$;
revoke all on function public."comfyTR_invalidate_video_edits"() from public,anon,authenticated;
create trigger "comfyTR_invalidate_video_edits" after update of video_url on public."comfyTR_clips" for each row execute function public."comfyTR_invalidate_video_edits"();
commit;
