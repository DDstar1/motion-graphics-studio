begin;
do $$
declare
 owner_uuid uuid; project_uuid uuid := gen_random_uuid();
 first_uuid uuid := gen_random_uuid(); cut_uuid uuid := gen_random_uuid();
 child_uuid uuid := gen_random_uuid(); later_uuid uuid := gen_random_uuid();
 next_cut_uuid uuid := gen_random_uuid(); next_child_uuid uuid := gen_random_uuid();
begin
 select id into owner_uuid from auth.users order by created_at limit 1;
 if owner_uuid is null then raise exception 'A test account is required'; end if;
 insert into public."comfyTR_projects"(id,owner_id,title)
 values(project_uuid,owner_uuid,'Validation take boundary transaction test');
 insert into public."comfyTR_clips"(id,project_id,owner_id,position,title,description,duration,continues_previous,video_url)
 values
 (first_uuid,project_uuid,owner_uuid,0,'Earlier draft','Test',10,false,'r2:videos/test/test/test/test.mp4'),
 (cut_uuid,project_uuid,owner_uuid,1,'New cut','Test',10,false,'r2:videos/test/test/test/test.mp4'),
 (child_uuid,project_uuid,owner_uuid,2,'Continuation','Test',10,true,'r2:videos/test/test/test/test.mp4'),
 (later_uuid,project_uuid,owner_uuid,3,'Later continuation','Test',10,true,'r2:videos/test/test/test/test.mp4'),
 (next_cut_uuid,project_uuid,owner_uuid,4,'Next cut','Test',10,false,'r2:videos/test/test/test/test.mp4'),
 (next_child_uuid,project_uuid,owner_uuid,5,'Next continuation','Test',10,true,'r2:videos/test/test/test/test.mp4');
 begin
  update public."comfyTR_clips" set status='validated' where id=child_uuid;
  raise exception 'TEST FAILED: unvalidated take start accepted';
 exception when others then
  if sqlerrm <> 'Earlier clips in this take must be validated first' then raise; end if;
 end;
 update public."comfyTR_clips" set status='validated' where id=cut_uuid;
 -- A continuation ignores drafts before its take but still checks every clip inside it.
 begin
  update public."comfyTR_clips" set status='validated' where id=later_uuid;
  raise exception 'TEST FAILED: intermediate draft accepted';
 exception when others then
  if sqlerrm <> 'Earlier clips in this take must be validated first' then raise; end if;
 end;
 update public."comfyTR_clips" set status='validated' where id=child_uuid;
 update public."comfyTR_clips" set status='validated' where id=later_uuid;
 update public."comfyTR_clips" set status='draft' where id=child_uuid;
 update public."comfyTR_clips" set status='validated' where id=next_cut_uuid;
 update public."comfyTR_clips" set status='validated' where id=next_child_uuid;
 -- Starting a new take does not bypass video/readiness requirements.
 update public."comfyTR_clips" set continuity_stale=true where id=first_uuid;
 begin
  update public."comfyTR_clips" set status='validated' where id=first_uuid;
  raise exception 'TEST FAILED: stale clip accepted';
 exception when others then
  if sqlerrm <> 'Clip is not ready for validation' then raise; end if;
 end;
 update public."comfyTR_clips" set continuity_stale=false,video_url=null where id=first_uuid;
 begin
  update public."comfyTR_clips" set status='validated' where id=first_uuid;
  raise exception 'TEST FAILED: missing video accepted';
 exception when others then
  if sqlerrm <> 'Clip is not ready for validation' then raise; end if;
 end;
 update public."comfyTR_clips" set video_url='r2:videos/test/test/test/test.mp4',pending_description='Pending edit' where id=first_uuid;
 begin
  update public."comfyTR_clips" set status='validated' where id=first_uuid;
  raise exception 'TEST FAILED: pending edit accepted';
 exception when others then
  if sqlerrm <> 'Clip is not ready for validation' then raise; end if;
 end;
end $$;
select 'PASS: independent cuts, continuation dependencies, stale/missing video and pending-edit guards' as result;
rollback;
