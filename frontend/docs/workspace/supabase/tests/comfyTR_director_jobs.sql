begin;
do $$
declare c public."comfyTR_clips"; j public."comfyTR_director_jobs"; claimed public."comfyTR_director_jobs"; again public."comfyTR_director_jobs"; payload jsonb; result jsonb; ok boolean; owner_uuid uuid; project_uuid uuid:=gen_random_uuid(); clip_uuid uuid:=gen_random_uuid();
begin
 select id into owner_uuid from auth.users order by created_at limit 1;
 if owner_uuid is null then raise exception 'A test account is required'; end if;
 insert into public."comfyTR_projects"(id,owner_id,title) values(project_uuid,owner_uuid,'Director job transaction test');
 insert into public."comfyTR_clips"(id,project_id,owner_id,position,title,description,duration,technical_prompt,revision)
 values(clip_uuid,project_uuid,owner_uuid,0,'Test clip','Original brief',10,'Original compiled prompt',2);
 select * into c from public."comfyTR_clips" where id=clip_uuid;
 payload:=jsonb_build_object('action','revise','clipId',c.id,'project',jsonb_build_object('clips',jsonb_build_array(jsonb_build_object('id',c.id,'pendingDescription','durability test','referenceIds',to_jsonb(c.reference_ids)))));
 select * into j from public."comfyTR_enqueue_director_job"(c.owner_id,c.project_id,c.id,payload);
 begin
  perform public."comfyTR_enqueue_director_job"(c.owner_id,c.project_id,c.id,payload);
  raise exception 'TEST FAILED: duplicate accepted';
 exception when others then
  if sqlerrm not like '%already running%' then raise; end if;
 end;
 begin
  update public."comfyTR_clips" set description='Concurrent prompt edit' where id=c.id;
  raise exception 'TEST FAILED: concurrent edit accepted';
 exception when others then
  if sqlerrm not like '%already running%' then raise; end if;
 end;
 select * into claimed from public."comfyTR_claim_director_job"(j.id);
 select * into again from public."comfyTR_claim_director_job"(j.id);
 if again.id is not null then raise exception 'TEST FAILED: duplicate claim'; end if;
 result:=jsonb_build_object('responseId','test-response','clips',jsonb_build_array(jsonb_build_object('title',c.title,'description','durability test','duration',10,'mode','Ref2VA','technicalPrompt','test compiled prompt','endState','test','referenceIds',to_jsonb(c.reference_ids),'continuesPrevious',true,'suggestedReferences','[]'::jsonb)));
 select public."comfyTR_finish_director_job"(j.id,gen_random_uuid(),result) into ok;
 if ok then raise exception 'TEST FAILED: wrong lease accepted'; end if;
 update public."comfyTR_director_jobs" set lease_until=now()-interval '1 second' where id=j.id;
 select * into again from public."comfyTR_claim_director_job"(j.id);
 if again.attempts<>2 then raise exception 'TEST FAILED: recovery claim'; end if;
 select public."comfyTR_finish_director_job"(j.id,claimed.lease_token,result) into ok;
 if ok then raise exception 'TEST FAILED: stale lease accepted'; end if;
 select public."comfyTR_finish_director_job"(j.id,again.lease_token,result) into ok;
 if not ok then raise exception 'TEST FAILED: completion failed'; end if;
 if not exists(select 1 from public."comfyTR_clips" where id=c.id and revision=c.revision+1 and pending_description is null and description='durability test') then raise exception 'TEST FAILED: result not saved'; end if;
 if not exists(select 1 from public."comfyTR_director_jobs" where id=j.id and status='completed') then raise exception 'TEST FAILED: completion not saved'; end if;
 select * into j from public."comfyTR_enqueue_director_job"(c.owner_id,c.project_id,c.id,payload);
 select * into claimed from public."comfyTR_claim_director_job"(j.id);
 perform public."comfyTR_finish_director_job"(j.id,claimed.lease_token,null,'Simulated provider failure');
 if not exists(select 1 from public."comfyTR_clips" where id=c.id and pending_description='durability test' and revision=c.revision+1) then raise exception 'TEST FAILED: provider failure erased brief'; end if;
 select * into j from public."comfyTR_enqueue_director_job"(c.owner_id,c.project_id,c.id,payload);
 select * into claimed from public."comfyTR_claim_director_job"(j.id);
 update public."comfyTR_clips" set revision=revision+1 where id=c.id;
 perform public."comfyTR_finish_director_job"(j.id,claimed.lease_token,result);
 if not exists(select 1 from public."comfyTR_director_jobs" where id=j.id and status='failed' and error like '%changed while%') then raise exception 'TEST FAILED: stale revision overwrite'; end if;
 if has_function_privilege('authenticated','public."comfyTR_enqueue_director_job"(uuid,uuid,uuid,jsonb)','EXECUTE') then raise exception 'TEST FAILED: client can forge owner'; end if;
 if has_table_privilege('anon','public."comfyTR_director_jobs"','SELECT') then raise exception 'TEST FAILED: anonymous job access'; end if;
end $$;
select 'PASS: atomic submission, duplicate lock, single lease, restart recovery, stale-worker rejection, server result persistence' as result;
rollback;
