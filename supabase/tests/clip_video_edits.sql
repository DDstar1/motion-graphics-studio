-- No real project or stored video is changed by these rolled-back fixtures.
begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare u uuid:=gen_random_uuid(); other_owner uuid:=gen_random_uuid(); p uuid; c uuid; revision uuid:=gen_random_uuid(); source text; edited text; payload jsonb;
begin
 insert into auth.users(id,email) values(u,'edit-test-'||u||'@example.invalid'),(other_owner,'edit-other-'||other_owner||'@example.invalid');
 insert into public."comfyTR_projects"(owner_id,title) values(u,'Video edit test') returning id into p;
 source:='r2:videos/'||u||'/'||p||'/original.mp4';
 insert into public."comfyTR_clips"(project_id,owner_id,position,title,duration,video_url) values(p,u,0,'Test',10,source) returning id into c;
 edited:='r2:videos/'||u||'/'||p||'/edits/'||c||'/test.mp4';
 payload:=jsonb_build_object('revision',revision,'original_duration',10,'duration',8,'removed','[{"start":1,"end":2},{"start":4,"end":5}]'::jsonb,'storage_path',edited);
 if public."comfyTR_commit_video_edit"(other_owner,c,source,null,payload) then raise exception 'Cross-owner edit allowed'; end if;
 if not public."comfyTR_commit_video_edit"(u,c,source,null,payload) then raise exception 'Edit failed'; end if;
 if (select video_url from public."comfyTR_clips" where id=c)<>source then raise exception 'Original changed'; end if;
 if public."comfyTR_commit_video_edit"(u,c,source,null,payload) then raise exception 'Stale revision allowed'; end if;
 if public."comfyTR_commit_video_edit"(u,c,'wrong-source',revision,null) then raise exception 'Stale original allowed'; end if;
 if not public."comfyTR_commit_video_edit"(u,c,source,revision,null) then raise exception 'Reset failed'; end if;
 if exists(select 1 from public."comfyTR_clip_video_edits" where clip_id=c) then raise exception 'Reset retained cuts'; end if;
 if (select video_url from public."comfyTR_clips" where id=c)<>source then raise exception 'Reset modified original'; end if;
 if not public."comfyTR_commit_video_edit"(u,c,source,null,payload) then raise exception 'Second edit failed'; end if;
 update public."comfyTR_clips" set video_url=source||'-new' where id=c;
 if exists(select 1 from public."comfyTR_clip_video_edits" where clip_id=c) then raise exception 'Regeneration retained stale edits'; end if;
 if has_function_privilege('authenticated','public."comfyTR_commit_video_edit"(uuid,uuid,text,uuid,jsonb)','execute') then raise exception 'Client can commit files'; end if;
 if has_table_privilege('authenticated','public."comfyTR_clip_video_edits"','insert,update,delete') then raise exception 'Client can modify edits'; end if;
 -- Repeat a save so the RLS assertions below test an existing edit row.
 perform public."comfyTR_commit_video_edit"(u,c,source||'-new',null,payload);
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',other_owner)::text,true);
 execute 'set local role authenticated';
 if exists(select 1 from public."comfyTR_clip_video_edits") then raise exception 'Foreign edit visible'; end if;
 execute 'reset role';
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',u)::text,true);
 execute 'set local role authenticated';
 if (select count(*) from public."comfyTR_clip_video_edits")<>1 then raise exception 'Own edit not readable'; end if;
 execute 'reset role';
end $$;
select 'edit/reset, original retention, stale saves, regeneration and owner-only permissions passed' as result;
rollback;
