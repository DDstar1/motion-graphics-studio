-- Cuts idle traffic: the Director/planning/batch recovery job used to call the
-- website every minute (about five database requests and two log lines per call)
-- even when nothing was queued. Recovery only acts on queued jobs and running jobs
-- whose lease expired, so the call is now made every three minutes and only when
-- such work exists. Old finished records are pruned inside the database daily.
select cron.alter_job(
 job_id := jobid,
 schedule := '*/3 * * * *',
 command := $cmd$
select net.http_get(
 url := 'https://www.clipweave.xyz/api/cron/director-jobs',
 headers := '{"Content-Type":"application/json"}'::jsonb,
 timeout_milliseconds := 60000
)
where exists (select 1 from public."comfyTR_director_jobs" where status in ('queued','running'))
   or exists (select 1 from public."comfyTR_planning_jobs" where status in ('queued','running'))
   or exists (select 1 from public."comfyTR_director_batches" where status = 'running');
$cmd$)
from cron.job where command ilike '%/api/cron/director-jobs%';

select cron.schedule('comfytr-prune-director-records', '17 3 * * *', $cmd$
delete from public."comfyTR_director_jobs" where status in ('completed','failed') and updated_at < now() - interval '7 days';
delete from public."comfyTR_director_batches" where status <> 'running' and updated_at < now() - interval '7 days';
$cmd$);
