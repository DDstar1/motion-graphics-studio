begin;
create table public."comfyTR_processing_jobs" (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public."comfyTR_projects"(id) on delete cascade,
  clip_id uuid references public."comfyTR_clips"(id) on delete cascade,
  kind text not null check(kind in ('edit','merge')),
  request_key text not null,
  payload jsonb not null,
  context jsonb not null,
  backend_id uuid unique,
  status text not null default 'submitting' check(status in ('submitting','queued','running','completed','failed','cancelled','stale')),
  cancel_pending boolean not null default false,
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id,request_key)
);
create index processing_jobs_pending on public."comfyTR_processing_jobs"(updated_at) where status in ('submitting','queued','running');
create index processing_jobs_project on public."comfyTR_processing_jobs"(project_id,kind,(context->>'storage_path'),created_at desc);
create index processing_jobs_clip on public."comfyTR_processing_jobs"(clip_id,created_at desc);
alter table public."comfyTR_processing_jobs" enable row level security;
revoke all on public."comfyTR_processing_jobs" from public,anon,authenticated;
grant select,insert,update,delete on public."comfyTR_processing_jobs" to service_role;

-- Apply the edit and its receipt in one transaction, including the existing clip/source/revision guard.
create function public."comfyTR_finish_processing"(p_id uuid,p_result jsonb)
returns text language plpgsql security invoker set search_path='' as $$
declare j public."comfyTR_processing_jobs"; accepted boolean; edit jsonb; final_status text;
begin
  select * into j from public."comfyTR_processing_jobs" where id=p_id for update;
  if not found then raise exception 'Processing job missing'; end if;
  if j.status not in ('submitting','queued','running') then return j.status; end if;
  if j.backend_id is null or p_result->>'key' not like
    'videos/'||j.owner_id::text||'/'||j.project_id::text||'/processing/'||j.backend_id::text||'/%'
    then raise exception 'Invalid processing result'; end if;
  if j.kind='edit' then
    edit := jsonb_strip_nulls(jsonb_build_object('revision',j.context->>'revision',
      'source_path',j.context->>'source_path','storage_path',j.context->>'storage_path',
      'original_duration',p_result->'original_duration','duration',p_result->'duration',
      'removed',p_result->'removed','background_sounds',j.context->'background_sounds','subtitles',j.context->'subtitles'));
    accepted := public."comfyTR_commit_video_edit"(j.owner_id,j.clip_id,j.context->>'source_path',
      (j.context->>'expected_revision')::uuid,edit);
    final_status := case when accepted then 'completed' else 'stale' end;
  else
    final_status := 'completed';
  end if;
  update public."comfyTR_processing_jobs" set status=final_status,result=p_result,updated_at=now() where id=p_id;
  return final_status;
end $$;
revoke all on function public."comfyTR_finish_processing"(uuid,jsonb) from public,anon,authenticated;
grant execute on function public."comfyTR_finish_processing"(uuid,jsonb) to service_role;
commit;
