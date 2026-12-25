drop function public."comfyTR_claim_director_job"(uuid);
create function public."comfyTR_claim_director_job"(job_uuid uuid,max_parallel integer default 3)
returns setof public."comfyTR_director_jobs" language plpgsql set search_path=public as $$
begin
 -- Serialize claims across Vercel instances, not just inside one process.
 perform pg_advisory_xact_lock(7382914401);
 update public."comfyTR_director_jobs" set status='failed',error='Prompt update was interrupted repeatedly. Your saved brief is preserved; please retry.',updated_at=now()
 where id=job_uuid and attempts>=2 and (status='queued' or (status='running' and lease_until<now()));
 if (select count(*) from public."comfyTR_director_jobs" where status='running' and lease_until>now()) >= greatest(1,least(max_parallel,10)) then return; end if;
 return query update public."comfyTR_director_jobs"
 set status='running',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '6 minutes',updated_at=now()
 where id=job_uuid and attempts<2 and (status='queued' or (status='running' and lease_until<now())) returning *;
end $$;
revoke all on function public."comfyTR_claim_director_job"(uuid,integer) from public,anon,authenticated;
grant execute on function public."comfyTR_claim_director_job"(uuid,integer) to service_role;
