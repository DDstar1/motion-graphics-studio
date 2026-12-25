begin;
do $$
declare owner_uuid uuid; project_uuid uuid:=gen_random_uuid(); b public."comfyTR_director_batches"; claimed public."comfyTR_director_batches"; again public."comfyTR_director_batches"; stepped public."comfyTR_director_batches"; ok boolean;
begin
 select id into owner_uuid from auth.users order by created_at limit 1;
 if owner_uuid is null then raise exception 'A test account is required'; end if;
 insert into public."comfyTR_projects"(id,owner_id,title) values(project_uuid,owner_uuid,'Director batch test');

 -- Nothing to update is refused; one active batch per project.
 begin perform public."comfyTR_start_director_batch"(owner_uuid,project_uuid,0); raise exception 'TEST FAILED: empty batch accepted';
 exception when others then if sqlerrm not like '%up to date%' then raise; end if; end;
 select * into b from public."comfyTR_start_director_batch"(owner_uuid,project_uuid,5);
 begin perform public."comfyTR_start_director_batch"(owner_uuid,project_uuid,5); raise exception 'TEST FAILED: second active batch accepted';
 exception when others then if sqlerrm not like '%already running%' then raise; end if; end;
 -- Another owner cannot start one on this project.
 begin perform public."comfyTR_start_director_batch"(gen_random_uuid(),project_uuid,5); raise exception 'TEST FAILED: foreign owner accepted';
 exception when others then if sqlerrm not like '%Project not found%' then raise; end if; end;

 -- A single lease: the first claim wins, a live lease cannot be taken.
 select * into claimed from public."comfyTR_claim_director_batch"(b.id);
 if claimed.id is null or claimed.lease_token is null then raise exception 'TEST FAILED: claim'; end if;
 select * into again from public."comfyTR_claim_director_batch"(b.id);
 if again.id is not null then raise exception 'TEST FAILED: duplicate claim'; end if;

 -- Progress needs the right token; the total never falls below done.
 select * into stepped from public."comfyTR_step_director_batch"(b.id,gen_random_uuid(),1,5,null);
 if stepped.id is not null then raise exception 'TEST FAILED: wrong lease accepted'; end if;
 select * into stepped from public."comfyTR_step_director_batch"(b.id,claimed.lease_token,7,5,null);
 if stepped.done<>7 or stepped.total<>7 then raise exception 'TEST FAILED: progress'; end if;

 -- A worker that stopped renewing its lease can be replaced, and the old one is rejected.
 update public."comfyTR_director_batches" set lease_until=now()-interval '1 second' where id=b.id;
 select * into again from public."comfyTR_claim_director_batch"(b.id);
 if again.id is null or again.lease_token=claimed.lease_token then raise exception 'TEST FAILED: recovery claim'; end if;
 select public."comfyTR_finish_director_batch"(b.id,claimed.lease_token,'completed') into ok;
 if ok then raise exception 'TEST FAILED: stale worker finished the batch'; end if;
 select public."comfyTR_finish_director_batch"(b.id,again.lease_token,'failed','Stopped at Clip 2') into ok;
 if not ok then raise exception 'TEST FAILED: finish'; end if;
 if not exists(select 1 from public."comfyTR_director_batches" where id=b.id and status='failed' and error='Stopped at Clip 2' and lease_until is null and completed_at is not null) then raise exception 'TEST FAILED: finish not saved'; end if;
 select * into again from public."comfyTR_claim_director_batch"(b.id);
 if again.id is not null then raise exception 'TEST FAILED: finished batch claimed'; end if;

 -- Finished batches free the slot; running generations block a new one.
 select * into b from public."comfyTR_start_director_batch"(owner_uuid,project_uuid,2);
 update public."comfyTR_director_batches" set status='completed' where id=b.id;
 insert into public."comfyTR_render_jobs"(project_id,status) select project_uuid,'running' where to_regclass('public."comfyTR_render_jobs"') is not null;
 begin perform public."comfyTR_start_director_batch"(owner_uuid,project_uuid,2); raise exception 'TEST FAILED: batch started during a render';
 exception when others then if sqlerrm not like '%running generations%' then raise; end if; end;

 if has_function_privilege('authenticated','public."comfyTR_start_director_batch"(uuid,uuid,integer)','EXECUTE') then raise exception 'TEST FAILED: client can start batches directly'; end if;
 if has_table_privilege('anon','public."comfyTR_director_batches"','SELECT') then raise exception 'TEST FAILED: anonymous batch access'; end if;
end $$;
select 'PASS: one active batch, single lease, stale-worker rejection, recovery, progress, generation guard, no client access' as result;
rollback;
