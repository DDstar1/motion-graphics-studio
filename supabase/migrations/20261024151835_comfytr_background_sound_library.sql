begin;

create table public."comfyTR_background_sounds" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  status text not null default 'pending' check (status in ('pending','processing','ready')),
  upload_path text not null unique,
  storage_path text unique,
  duration double precision check (duration >= 0.1 and duration <= 600),
  byte_size integer not null check (byte_size > 0 and byte_size <= 26214400),
  content_type text not null,
  created_at timestamptz not null default now(),
  processing_started_at timestamptz,
  check (upload_path = 'r2:audio/background-uploads/'||owner_id::text||'/'||id::text||'/source'),
  check (storage_path is null or storage_path like 'r2:audio/background-sounds/'||owner_id::text||'/'||id::text||'/%'),
  check (status <> 'ready' or (storage_path is not null and duration is not null and content_type = 'audio/mp4'))
);
create index "comfyTR_background_sounds_owner_created" on public."comfyTR_background_sounds"(owner_id,created_at desc);
alter table public."comfyTR_background_sounds" enable row level security;
create policy "Owners read their background sounds" on public."comfyTR_background_sounds"
  for select to authenticated using (owner_id = (select auth.uid()));
revoke all on public."comfyTR_background_sounds" from anon,authenticated;
grant select on public."comfyTR_background_sounds" to authenticated;
grant all on public."comfyTR_background_sounds" to service_role;

-- Account-scoped serialization makes concurrent upload requests obey both quotas.
create function public."comfyTR_reserve_background_sound"(p_owner uuid,p_id uuid,p_name text,p_byte_size integer,p_content_type text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare total_count integer; pending_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('comfyTR_background_sounds:'||p_owner::text));
  select count(*),count(*) filter(where status <> 'ready') into total_count,pending_count
    from public."comfyTR_background_sounds" where owner_id=p_owner;
  if total_count >= 100 or pending_count >= 5 then return false; end if;
  insert into public."comfyTR_background_sounds"(id,owner_id,name,upload_path,byte_size,content_type)
    values(p_id,p_owner,btrim(p_name),'r2:audio/background-uploads/'||p_owner::text||'/'||p_id::text||'/source',p_byte_size,p_content_type);
  return true;
end $$;
revoke all on function public."comfyTR_reserve_background_sound"(uuid,uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public."comfyTR_reserve_background_sound"(uuid,uuid,text,integer,text) to service_role;

-- The edit-commit transaction locks these same sound rows before saving references.
-- Its companion migration adds background_sounds to comfyTR_clip_video_edits.
create function public."comfyTR_delete_background_sound"(p_owner uuid,p_sound uuid)
returns table(storage_path text,upload_path text) language plpgsql security invoker set search_path='' as $$
declare sound public."comfyTR_background_sounds";
begin
  select * into sound from public."comfyTR_background_sounds" where id=p_sound and owner_id=p_owner for update;
  if not found then return; end if;
  if sound.status='processing' and sound.processing_started_at > now()-interval '5 minutes' then
    raise exception 'SOUND_PROCESSING';
  end if;
  if exists(select 1 from public."comfyTR_clip_video_edits" e where e.owner_id=p_owner
    and e.background_sounds @> jsonb_build_array(jsonb_build_object('soundId',p_sound::text))) then
    raise exception 'SOUND_IN_USE';
  end if;
  delete from public."comfyTR_background_sounds" where id=p_sound and owner_id=p_owner;
  return query select sound.storage_path,sound.upload_path;
end $$;
revoke all on function public."comfyTR_delete_background_sound"(uuid,uuid) from public,anon,authenticated;
grant execute on function public."comfyTR_delete_background_sound"(uuid,uuid) to service_role;

commit;
