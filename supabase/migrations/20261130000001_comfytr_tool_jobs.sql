-- Tool jobs (Enhance & Describe) — separate from render_jobs because these
-- run on standalone FastAPI containers, not ComfyUI, and have no clip FK.
begin;

-- 1. Widen project_kind to accept the two new tool types
alter table public."comfyTR_projects"
  drop constraint if exists "comfyTR_projects_project_kind_check";
alter table public."comfyTR_projects"
  add constraint "comfyTR_projects_project_kind_check"
    check (project_kind in ('scene','idea','narration','ai_edit','video_enhance','describe'));

-- 2. Tool jobs table
create table public."comfyTR_tool_jobs" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('video_enhance','describe')),
  status text not null default 'submitting'
    check (status in ('submitting','queued','downloading','processing','uploading','completed','failed','cancelled')),
  vast_request_id text,
  worker_id text,
  error_message text,
  reservation_cents bigint not null default 0 check (reservation_cents >= 0),
  charged_cents bigint check (charged_cents >= 0),
  runtime_ms bigint check (runtime_ms >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (project_id, owner_id)
    references public."comfyTR_projects" (id, owner_id) on delete cascade
);

create unique index "comfyTR_one_active_tool_job_per_project"
  on public."comfyTR_tool_jobs" (project_id)
  where status in ('submitting','queued','downloading','processing','uploading');
create index "comfyTR_tool_jobs_owner_idx"
  on public."comfyTR_tool_jobs" (owner_id, created_at desc);

alter table public."comfyTR_tool_jobs" enable row level security;
create policy "owner_select" on public."comfyTR_tool_jobs"
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "owner_insert" on public."comfyTR_tool_jobs"
  for insert to authenticated with check (owner_id = (select auth.uid()));

revoke all on public."comfyTR_tool_jobs" from public, anon, authenticated;
grant select, insert on public."comfyTR_tool_jobs" to authenticated;
grant update (status, error_message, updated_at, completed_at, vast_request_id, worker_id)
  on public."comfyTR_tool_jobs" to authenticated;
grant all on public."comfyTR_tool_jobs" to service_role;

-- 3. Video-enhance source/result metadata
create table public."comfyTR_video_enhance_videos" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references "comfyTR_projects"(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  storage_path text not null,
  duration double precision not null,
  width integer not null,
  height integer not null,
  fps double precision not null default 30,
  total_frames integer not null,
  -- result metadata (null until job completes)
  result_storage_path text,
  result_width integer,
  result_height integer,
  result_duration double precision,
  tool_job_id uuid references "comfyTR_tool_jobs"(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table "comfyTR_video_enhance_videos" enable row level security;
create policy "owner_select" on "comfyTR_video_enhance_videos" for select using (auth.uid() = owner_id);
create policy "owner_insert" on "comfyTR_video_enhance_videos" for insert with check (auth.uid() = owner_id);
create policy "owner_delete" on "comfyTR_video_enhance_videos" for delete using (auth.uid() = owner_id);
create index idx_enhance_videos_project on "comfyTR_video_enhance_videos"(project_id);

-- 4. Describe source + text results
create table public."comfyTR_describe_videos" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references "comfyTR_projects"(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  storage_path text not null,
  duration double precision not null,
  width integer not null,
  height integer not null,
  fps double precision not null default 30,
  total_frames integer not null,
  -- results (null until job completes)
  transcript text,
  description text,
  tool_job_id uuid references "comfyTR_tool_jobs"(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table "comfyTR_describe_videos" enable row level security;
create policy "owner_select" on "comfyTR_describe_videos" for select using (auth.uid() = owner_id);
create policy "owner_insert" on "comfyTR_describe_videos" for insert with check (auth.uid() = owner_id);
create policy "owner_delete" on "comfyTR_describe_videos" for delete using (auth.uid() = owner_id);
create index idx_describe_videos_project on "comfyTR_describe_videos"(project_id);

-- 5. Extend wallet ledger kinds to include tool-job entries
alter table public."comfyTR_wallet_ledger"
  drop constraint if exists "comfyTR_wallet_ledger_kind_check";
alter table public."comfyTR_wallet_ledger"
  add constraint "comfyTR_wallet_ledger_kind_check"
    check (kind in ('topup','render_reserve','render_settlement','render_refund',
                     'tool_reserve','tool_settlement','tool_refund'));

alter table public."comfyTR_wallet_ledger"
  add column if not exists tool_job_id uuid references public."comfyTR_tool_jobs"(id) on delete restrict;

create unique index "comfyTR_one_reserve_ledger_per_tool_job"
  on public."comfyTR_wallet_ledger"(tool_job_id) where kind='tool_reserve';
create unique index "comfyTR_one_settlement_ledger_per_tool_job"
  on public."comfyTR_wallet_ledger"(tool_job_id) where kind='tool_settlement';
create unique index "comfyTR_one_refund_ledger_per_tool_job"
  on public."comfyTR_wallet_ledger"(tool_job_id) where kind='tool_refund';

-- 6. Wallet RPCs for tool jobs (service-role only, same pattern as render)
create or replace function public."comfyTR_reserve_tool_job"(owner_uuid uuid, job_uuid uuid, reserve_amount bigint)
returns public."comfyTR_wallets" language plpgsql security definer set search_path=public as $$
declare wallet public."comfyTR_wallets"; job public."comfyTR_tool_jobs";
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  if reserve_amount < 1 then raise exception 'Invalid tool job reservation'; end if;
  select * into job from public."comfyTR_tool_jobs" where id=job_uuid and owner_id=owner_uuid for update;
  if not found or job.status <> 'submitting' then raise exception 'Tool job is not reservable'; end if;
  insert into public."comfyTR_wallets"(owner_id) values(owner_uuid) on conflict do nothing;
  select * into wallet from public."comfyTR_wallets" where owner_id=owner_uuid for update;
  if wallet.balance_cents < reserve_amount then raise exception 'INSUFFICIENT_FUNDS'; end if;
  update public."comfyTR_wallets" set balance_cents=balance_cents-reserve_amount,
    reserved_cents=reserved_cents+reserve_amount, updated_at=now() where owner_id=owner_uuid returning * into wallet;
  update public."comfyTR_tool_jobs" set reservation_cents=reserve_amount where id=job_uuid;
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,tool_job_id,description)
    values(owner_uuid,'tool_reserve',-reserve_amount,reserve_amount,job_uuid,'Reserved for tool job');
  return wallet;
end $$;

create or replace function public."comfyTR_settle_tool_job"(owner_uuid uuid, job_uuid uuid, charge_amount bigint, execution_ms bigint)
returns public."comfyTR_wallets" language plpgsql security definer set search_path=public as $$
declare wallet public."comfyTR_wallets"; job public."comfyTR_tool_jobs"; final_charge bigint;
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  select * into job from public."comfyTR_tool_jobs" where id=job_uuid and owner_id=owner_uuid for update;
  if not found then raise exception 'Tool job not found'; end if;
  if job.charged_cents is not null then select * into wallet from public."comfyTR_wallets" where owner_id=owner_uuid; return wallet; end if;
  final_charge := greatest(0, least(charge_amount, job.reservation_cents));
  update public."comfyTR_wallets" set balance_cents=balance_cents+(job.reservation_cents-final_charge),
    reserved_cents=reserved_cents-job.reservation_cents, updated_at=now() where owner_id=owner_uuid returning * into wallet;
  update public."comfyTR_tool_jobs" set charged_cents=final_charge, runtime_ms=greatest(0,execution_ms),
    status='completed', completed_at=now(), updated_at=now() where id=job_uuid;
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,tool_job_id,description)
    values(owner_uuid,'tool_settlement',job.reservation_cents-final_charge,-job.reservation_cents,job_uuid,'Final tool job charge') on conflict do nothing;
  return wallet;
end $$;

create or replace function public."comfyTR_release_tool_job"(owner_uuid uuid, job_uuid uuid)
returns public."comfyTR_wallets" language plpgsql security definer set search_path=public as $$
declare wallet public."comfyTR_wallets"; job public."comfyTR_tool_jobs";
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  select * into job from public."comfyTR_tool_jobs" where id=job_uuid and owner_id=owner_uuid for update;
  if not found then raise exception 'Tool job not found'; end if;
  if job.reservation_cents=0 or job.charged_cents is not null then
    select * into wallet from public."comfyTR_wallets" where owner_id=owner_uuid; return wallet;
  end if;
  update public."comfyTR_wallets" set balance_cents=balance_cents+job.reservation_cents,
    reserved_cents=reserved_cents-job.reservation_cents, updated_at=now() where owner_id=owner_uuid returning * into wallet;
  update public."comfyTR_tool_jobs" set charged_cents=0, status='failed', updated_at=now() where id=job_uuid;
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,tool_job_id,description)
    values(owner_uuid,'tool_refund',job.reservation_cents,-job.reservation_cents,job_uuid,'Released failed tool job reservation') on conflict do nothing;
  return wallet;
end $$;

revoke all on function public."comfyTR_reserve_tool_job"(uuid,uuid,bigint) from public, anon, authenticated;
revoke all on function public."comfyTR_settle_tool_job"(uuid,uuid,bigint,bigint) from public, anon, authenticated;
revoke all on function public."comfyTR_release_tool_job"(uuid,uuid) from public, anon, authenticated;
grant execute on function public."comfyTR_reserve_tool_job"(uuid,uuid,bigint) to service_role;
grant execute on function public."comfyTR_settle_tool_job"(uuid,uuid,bigint,bigint) to service_role;
grant execute on function public."comfyTR_release_tool_job"(uuid,uuid) to service_role;

-- 7. Auto-delete function: expire video_enhance and describe projects after 4 days
create or replace function public."comfyTR_expire_tool_projects"()
returns void language plpgsql security definer set search_path=public as $$
begin
  delete from public."comfyTR_projects"
  where project_kind in ('video_enhance','describe')
    and created_at < now() - interval '4 days';
end $$;

revoke all on function public."comfyTR_expire_tool_projects"() from public, anon, authenticated;
grant execute on function public."comfyTR_expire_tool_projects"() to service_role;

-- pg_cron: run daily at 03:00 UTC
select cron.schedule(
  'comfyTR_expire_tool_projects',
  '0 3 * * *',
  $$select public."comfyTR_expire_tool_projects"()$$
);

commit;
