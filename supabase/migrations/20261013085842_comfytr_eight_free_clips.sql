begin;
create table public."comfyTR_free_clip_allowances" (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  clip_limit integer not null default 8 check (clip_limit=8),
  created_at timestamptz not null default now()
);
create table public."comfyTR_free_clip_claims" (
  -- Deliberately retain claims after a project/job is deleted: deleting a
  -- successful video must never refill the account's introductory allowance.
  render_job_id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  state text not null check (state in ('reserved','consumed','released')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index "comfyTR_free_clip_claims_owner_state" on public."comfyTR_free_clip_claims"(owner_id,state);
alter table public."comfyTR_free_clip_allowances" enable row level security;
alter table public."comfyTR_free_clip_claims" enable row level security;
create policy "comfyTR_free_allowance_owner_read" on public."comfyTR_free_clip_allowances" for select to authenticated using (owner_id=(select auth.uid()));
create policy "comfyTR_free_claim_owner_read" on public."comfyTR_free_clip_claims" for select to authenticated using (owner_id=(select auth.uid()));
revoke all on public."comfyTR_free_clip_allowances",public."comfyTR_free_clip_claims" from public,anon,authenticated;
grant select on public."comfyTR_free_clip_allowances",public."comfyTR_free_clip_claims" to authenticated;
grant all on public."comfyTR_free_clip_allowances",public."comfyTR_free_clip_claims" to service_role;
insert into public."comfyTR_free_clip_allowances"(owner_id) select id from auth.users on conflict do nothing;

create function public."comfyTR_reserve_generation_for_owner"(owner_uuid uuid,job_uuid uuid,reserve_amount bigint,allow_free boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job public."comfyTR_render_jobs"; allowance integer; used integer; existing text; eligible boolean;
begin
  if (select auth.jwt()->>'role') is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
  select * into job from public."comfyTR_render_jobs" where id=job_uuid and owner_id=owner_uuid for update;
  if not found or job.status<>'submitting' then raise exception 'Render job is not reservable'; end if;
  if reserve_amount<1 then raise exception 'Invalid render reservation'; end if;
  insert into public."comfyTR_free_clip_allowances"(owner_id) values(owner_uuid) on conflict do nothing;
  select clip_limit into allowance from public."comfyTR_free_clip_allowances" where owner_id=owner_uuid for update;
  select state into existing from public."comfyTR_free_clip_claims" where render_job_id=job_uuid;
  if existing='reserved' then return jsonb_build_object('free',true); end if;
  if existing is not null then raise exception 'Render allowance already settled'; end if;
  if job.reservation_cents>0 then return jsonb_build_object('free',false); end if;
  select count(*) into used from public."comfyTR_free_clip_claims" where owner_id=owner_uuid and state in ('reserved','consumed');
  select c.duration=10 and c.render_profile='standard' into eligible
    from public."comfyTR_clips" c
    where c.id=job.clip_id and c.owner_id=owner_uuid;
  if allow_free and eligible and used<allowance then
    if not exists(select 1 from auth.users where id=owner_uuid and email_confirmed_at is not null and not coalesce(is_anonymous,false)) then
      raise exception 'Verify your email before using free clip generations';
    end if;
    insert into public."comfyTR_wallets"(owner_id) values(owner_uuid) on conflict do nothing;
    insert into public."comfyTR_free_clip_claims"(render_job_id,owner_id,state) values(job_uuid,owner_uuid,'reserved');
    return jsonb_build_object('free',true,'remaining',allowance-used-1);
  end if;
  perform public."comfyTR_reserve_render_for_owner"(owner_uuid,job_uuid,reserve_amount);
  return jsonb_build_object('free',false);
end $$;
revoke all on function public."comfyTR_reserve_generation_for_owner"(uuid,uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public."comfyTR_reserve_generation_for_owner"(uuid,uuid,bigint,boolean) to service_role;

create function public."comfyTR_finish_free_clip_claim"()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status in ('completed','failed','cancelled') and old.status is distinct from new.status then
    if exists(select 1 from public."comfyTR_free_clip_claims" where render_job_id=new.id and state='reserved')
       and (select auth.jwt()->>'role') is distinct from 'service_role' then
      raise exception 'Free render status must be updated by the server' using errcode='42501';
    end if;
    update public."comfyTR_free_clip_claims" set state=case when new.status='completed' then 'consumed' else 'released' end,updated_at=now()
      where render_job_id=new.id and state='reserved';
  end if;
  return new;
end $$;
revoke all on function public."comfyTR_finish_free_clip_claim"() from public,anon,authenticated;
create trigger "comfyTR_finish_free_clip_claim" after update of status on public."comfyTR_render_jobs"
for each row execute function public."comfyTR_finish_free_clip_claim"();
commit;
