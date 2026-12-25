create index "comfyTR_director_jobs_project_latest" on public."comfyTR_director_jobs"(project_id,created_at desc);
create index "comfyTR_director_jobs_pending" on public."comfyTR_director_jobs"(created_at) where status in ('queued','running');
create function public."comfyTR_compact_director_job"() returns trigger language plpgsql set search_path=public as $$
begin
 if new.status in ('completed','failed','needs_review') then
  new.input:='{}'::jsonb;
  if new.status<>'needs_review' then new.result:=null; end if;
 end if;
 return new;
end $$;
create trigger "comfyTR_compact_director_job_trigger" before update on public."comfyTR_director_jobs"
 for each row execute function public."comfyTR_compact_director_job"();
revoke all on function public."comfyTR_compact_director_job"() from public,anon,authenticated;
