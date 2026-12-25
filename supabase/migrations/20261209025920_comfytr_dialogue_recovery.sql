select cron.alter_job(
  job_id := jobid,
  command := replace(command, 'where exists (select 1 from public."comfyTR_director_jobs"',
    'where exists (
      select 1 from public."comfyTR_dialogue_jobs"
      where status in (''pending'', ''extracting_audio'', ''transcribing'', ''mapping_characters'', ''converting_dialogue'')
        and attempts < 3 and (lease_until is null or lease_until < now())
    ) or exists (select 1 from public."comfyTR_director_jobs"')
)
from cron.job
where jobname = 'clipweave-director-recovery'
  and command like '%where exists (select 1 from public."comfyTR_director_jobs"%';
