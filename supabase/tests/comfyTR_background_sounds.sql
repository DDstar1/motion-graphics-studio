-- Run against the linked database; every fixture and change rolls back.
begin;
do $$
declare
  owner uuid;
  foreign_owner uuid;
  project uuid := gen_random_uuid();
  clip uuid := gen_random_uuid();
  sound uuid := gen_random_uuid();
  revision uuid := gen_random_uuid();
  source text;
  edit jsonb;
  deleted record;
begin
  select owner_id into owner from public."comfyTR_projects" order by created_at limit 1;
  if owner is null then raise exception 'A real account is needed for rollback-only fixtures'; end if;
  select id into foreign_owner from auth.users where id <> owner limit 1;
  source := 'r2:videos/'||owner||'/'||project||'/verification.mp4';
  insert into public."comfyTR_projects"(id,owner_id,title) values(project,owner,'Background sound SQL verification');
  insert into public."comfyTR_clips"(id,owner_id,project_id,position,title,duration,status,video_url)
    values(clip,owner,project,0,'Verification',10,'ready',source);
  if not public."comfyTR_reserve_background_sound"(owner,sound,'Verification sound',4096,'audio/wav') then
    raise exception 'Could not reserve sound fixture';
  end if;
  update public."comfyTR_background_sounds" set status='ready',duration=10,content_type='audio/mp4',
    storage_path='r2:audio/background-sounds/'||owner||'/'||sound||'/normalized.m4a' where id=sound;
  edit := jsonb_build_object('revision',revision,'original_duration',10,'duration',10,'removed','[]'::jsonb,
    'background_sounds',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'soundId',sound,
      'start',1,'sourceOffset',0,'duration',5,'volume',0.25,'fadeIn',1,'fadeOut',1)),
    'storage_path','r2:videos/'||owner||'/'||project||'/edits/'||clip||'/verification.mp4');
  if not public."comfyTR_commit_video_edit"(owner,clip,source,null,edit) then raise exception 'Sound-only save failed'; end if;
  if not exists(select 1 from public."comfyTR_clip_video_edits" where clip_id=clip and removed='[]'::jsonb
    and jsonb_array_length(background_sounds)=1) then raise exception 'Sound settings were not saved'; end if;
  if public."comfyTR_commit_video_edit"(owner,clip,source,null,edit) then raise exception 'Stale revision was accepted'; end if;
  if public."comfyTR_commit_video_edit"(owner,clip,source||'-changed',revision,edit) then raise exception 'Changed original was accepted'; end if;
  begin
    perform * from public."comfyTR_delete_background_sound"(owner,sound);
    raise exception 'Referenced sound deletion was accepted';
  exception when raise_exception then
    if sqlerrm <> 'SOUND_IN_USE' then raise; end if;
  end;
  if foreign_owner is not null then
    if public."comfyTR_commit_video_edit"(foreign_owner,clip,source,revision,null) then raise exception 'Foreign clip edit was accepted'; end if;
    if exists(select 1 from public."comfyTR_delete_background_sound"(foreign_owner,sound)) then raise exception 'Foreign sound deletion was accepted'; end if;
    update public."comfyTR_background_sounds" set owner_id=foreign_owner,
      upload_path='r2:audio/background-uploads/'||foreign_owner||'/'||sound||'/source',
      storage_path='r2:audio/background-sounds/'||foreign_owner||'/'||sound||'/normalized.m4a' where id=sound;
    if public."comfyTR_commit_video_edit"(owner,clip,source,revision,edit) then raise exception 'Foreign sound reference was accepted'; end if;
    update public."comfyTR_background_sounds" set owner_id=owner,
      upload_path='r2:audio/background-uploads/'||owner||'/'||sound||'/source',
      storage_path='r2:audio/background-sounds/'||owner||'/'||sound||'/normalized.m4a' where id=sound;
  end if;
  if not public."comfyTR_commit_video_edit"(owner,clip,source,revision,null) then raise exception 'Reset failed'; end if;
  if exists(select 1 from public."comfyTR_clip_video_edits" where clip_id=clip) then raise exception 'Reset retained edits'; end if;
  select * into deleted from public."comfyTR_delete_background_sound"(owner,sound);
  if deleted.storage_path is null or exists(select 1 from public."comfyTR_background_sounds" where id=sound) then
    raise exception 'Unused sound deletion failed';
  end if;
  if has_table_privilege('authenticated','public."comfyTR_background_sounds"','INSERT')
    or has_table_privilege('authenticated','public."comfyTR_background_sounds"','UPDATE')
    or has_table_privilege('authenticated','public."comfyTR_background_sounds"','DELETE')
    or has_table_privilege('anon','public."comfyTR_background_sounds"','SELECT') then raise exception 'Unsafe table privileges'; end if;
  if has_function_privilege('authenticated','public."comfyTR_reserve_background_sound"(uuid,uuid,text,integer,text)','EXECUTE')
    or has_function_privilege('authenticated','public."comfyTR_delete_background_sound"(uuid,uuid)','EXECUTE')
    or has_function_privilege('anon','public."comfyTR_commit_video_edit"(uuid,uuid,text,uuid,jsonb)','EXECUTE') then raise exception 'Unsafe RPC privileges'; end if;
  if not (select relrowsecurity from pg_class where oid='public."comfyTR_background_sounds"'::regclass) then raise exception 'RLS is disabled'; end if;
  -- Exercise actual authenticated reads, not only policy metadata or service-role queries.
  if not public."comfyTR_reserve_background_sound"(owner,sound,'Owner visibility',4096,'audio/wav') then
    raise exception 'Could not reserve visibility fixture';
  end if;
  perform set_config('request.jwt.claim.sub',owner::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  if not exists(select 1 from public."comfyTR_background_sounds" where id=sound) then raise exception 'Owner cannot read own sound'; end if;
  if exists(select 1 from public."comfyTR_background_sounds" where owner_id <> owner) then raise exception 'Foreign sounds are visible'; end if;
  execute 'reset role';
  if foreign_owner is not null then
    perform set_config('request.jwt.claim.sub',foreign_owner::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',foreign_owner,'role','authenticated')::text,true);
    execute 'set local role authenticated';
    if exists(select 1 from public."comfyTR_background_sounds" where id=sound) then raise exception 'Another account can read the sound'; end if;
    execute 'reset role';
  end if;
end $$;
select 'background sound save/reset/ownership/delete/privileges verified; fixtures rolled back' as result;
rollback;
