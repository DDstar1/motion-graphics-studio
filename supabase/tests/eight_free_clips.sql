-- Run against a migrated database. Fixtures and wallet changes are rolled back.
begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare owner_uuid uuid := gen_random_uuid(); p uuid; c uuid; j uuid; first_job uuid; failed_job uuid; paid_job uuid; result jsonb; n integer; completed_job record;
begin
  insert into auth.users(id,email,email_confirmed_at,is_anonymous) values(owner_uuid,'free-test-'||owner_uuid||'@example.invalid',now(),false);
  for n in 1..8 loop
    insert into public."comfyTR_projects"(owner_id,title) values(owner_uuid,'Free test') returning id into p;
    insert into public."comfyTR_clips"(project_id,owner_id,position,title,duration,render_profile) values(p,owner_uuid,0,'Test',10,'standard') returning id into c;
    insert into public."comfyTR_render_jobs"(project_id,clip_id,owner_id) values(p,c,owner_uuid) returning id into j;
    result:=public."comfyTR_reserve_generation_for_owner"(owner_uuid,j,50,true);
    if result->>'free'<>'true' then raise exception 'Expected free reservation %',n; end if;
    perform public."comfyTR_reserve_generation_for_owner"(owner_uuid,j,50,true);
    if n=1 then first_job:=j; end if;
    if n=8 then failed_job:=j; end if;
  end loop;
  if (select count(*) from public."comfyTR_free_clip_claims" where owner_id=owner_uuid)<>8 then raise exception 'Duplicate reserve spent twice'; end if;
  -- A ninth active render must not bypass the eight reserved slots.
  insert into public."comfyTR_projects"(owner_id,title) values(owner_uuid,'Ninth test') returning id into p;
  insert into public."comfyTR_clips"(project_id,owner_id,position,title,duration,render_profile) values(p,owner_uuid,0,'Test',10,'standard') returning id into c;
  insert into public."comfyTR_render_jobs"(project_id,clip_id,owner_id) values(p,c,owner_uuid) returning id into j;
  begin
    perform public."comfyTR_reserve_generation_for_owner"(owner_uuid,j,50,true);
    raise exception 'Ninth free render was admitted';
  exception when others then if sqlerrm<>'INSUFFICIENT_FUNDS' then raise; end if; end;
  -- Clients cannot fabricate a failure to refill an active allowance.
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  begin
    update public."comfyTR_render_jobs" set status='failed' where id=failed_job;
    raise exception 'Client released free reservation';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  update public."comfyTR_render_jobs" set status='failed' where id=failed_job;
  result:=public."comfyTR_reserve_generation_for_owner"(owner_uuid,j,50,true);
  if result->>'free'<>'true' then raise exception 'Failure did not return allowance'; end if;
  for completed_job in select * from public."comfyTR_render_jobs" where owner_id=owner_uuid and status='submitting' loop
    update public."comfyTR_render_jobs" set runpod_job_id='vast:free-test:'||id where id=completed_job.id;
    perform public."comfyTR_complete_vast_render"(completed_job.id,
      'r2:videos/'||owner_uuid||'/'||completed_job.project_id||'/'||completed_job.clip_id||'/test.mp4',
      'test.mp4',100,1000,50);
  end loop;
  update public."comfyTR_render_jobs" set status='completed' where id=first_job;
  if (select count(*) from public."comfyTR_free_clip_claims" where owner_id=owner_uuid and state='consumed')<>8 then raise exception 'Completion accounting incorrect'; end if;
  if (select balance_cents from public."comfyTR_wallets" where owner_id=owner_uuid)<>0 then raise exception 'Free clips charged wallet'; end if;
  delete from public."comfyTR_projects" where owner_id=owner_uuid;
  if (select count(*) from public."comfyTR_free_clip_claims" where owner_id=owner_uuid and state='consumed')<>8 then raise exception 'Deleting project refilled allowance'; end if;
  -- Exhausted users use the existing paid reservation/refund path.
  insert into public."comfyTR_projects"(owner_id,title) values(owner_uuid,'Paid test') returning id into p;
  insert into public."comfyTR_clips"(project_id,owner_id,position,title,duration,render_profile) values(p,owner_uuid,0,'Test',10,'standard') returning id into c;
  insert into public."comfyTR_render_jobs"(project_id,clip_id,owner_id) values(p,c,owner_uuid) returning id into paid_job;
  update public."comfyTR_wallets" set balance_cents=100 where owner_id=owner_uuid;
  result:=public."comfyTR_reserve_generation_for_owner"(owner_uuid,paid_job,50,true);
  if result->>'free'<>'false' or (select balance_cents from public."comfyTR_wallets" where owner_id=owner_uuid)<>50 then raise exception 'Paid fallback incorrect'; end if;
  perform public."comfyTR_release_render_for_owner"(owner_uuid,paid_job);
  perform public."comfyTR_release_render_for_owner"(owner_uuid,paid_job);
  if (select balance_cents from public."comfyTR_wallets" where owner_id=owner_uuid)<>100 then raise exception 'Paid refund incorrect'; end if;
end $$;
select 'free limits, idempotency, server-only settlement, refunds, deletion and paid fallback passed' as result;
rollback;
