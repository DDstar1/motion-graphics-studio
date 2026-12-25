-- Recovering a stranded render.
--
-- comfyTR_one_active_render_per_project blocks a second render while one is
-- 'submitting', 'queued' or 'running'. Job status is only advanced by the
-- browser polling GET /api/renders, so a closed tab, a reload or a dropped
-- connection leaves the row active forever and the project can never render
-- again. Nothing could clear it: authenticated holds only select and insert on
-- comfyTR_render_jobs, and comfyTR_release_render returns the wallet
-- reservation without touching job status.
--
-- This lets an owner abandon their own stranded job. It refuses to touch a job
-- that already reached a terminal state, so it cannot rewrite history, and it
-- releases any wallet reservation the job still holds so abandoning does not
-- strand credit as well.

create or replace function public."comfyTR_abandon_render"(
  job_uuid uuid,
  reason text default 'Abandoned before a result was recorded'
) returns public."comfyTR_render_jobs"
language plpgsql security definer set search_path = public as $$
declare job public."comfyTR_render_jobs";
begin
  select * into job from public."comfyTR_render_jobs"
    where id = job_uuid and owner_id = auth.uid() for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.status not in ('submitting', 'queued', 'running') then
    return job;
  end if;

  update public."comfyTR_render_jobs"
    set status = 'failed',
        error_message = left(coalesce(nullif(trim(reason), ''), 'Abandoned'), 500),
        completed_at = now(),
        updated_at = now()
    where id = job_uuid
    returning * into job;

  -- Mirrors the failure path in the render route: a job that never produced a
  -- result must not keep credit reserved.
  perform public."comfyTR_release_render"(job_uuid);
  return job;
end $$;

revoke all on function public."comfyTR_abandon_render"(uuid, text) from public, anon;
grant execute on function public."comfyTR_abandon_render"(uuid, text) to authenticated;
