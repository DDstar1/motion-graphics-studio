-- Vast workers finish outside the browser request. Settle or refund their
-- reserved wallet balance in the same transaction as the terminal job update.
begin;

alter table public."comfyTR_generation_usage"
  drop constraint if exists "comfyTR_generation_usage_provider_check";
alter table public."comfyTR_generation_usage"
  add constraint "comfyTR_generation_usage_provider_check"
  check (provider in ('openai', 'runpod', 'vast'));

create or replace function public."comfyTR_complete_vast_render"(
  job_uuid uuid, object_path text, original_filename text,
  content_bytes bigint, execution_ms bigint, charge_amount bigint
) returns void language plpgsql security definer set search_path = '' as $$
declare
  job public."comfyTR_render_jobs";
  final_charge bigint;
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  select * into job from public."comfyTR_render_jobs" where id = job_uuid for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.status = 'completed' then return; end if;
  if job.status not in ('submitting', 'queued', 'running') or job.runpod_job_id not like 'vast:%' then
    raise exception 'Vast render is not active';
  end if;
  if content_bytes <= 0 or execution_ms < 0 or charge_amount < 0 or
     object_path not like 'r2:videos/' || job.owner_id || '/' || job.project_id || '/' || job.clip_id || '/%' then
    raise exception 'Invalid Vast video';
  end if;

  perform 1 from public."comfyTR_clips"
    where id = job.clip_id and owner_id = job.owner_id and project_id = job.project_id for update;
  if not found then raise exception 'Render clip not found'; end if;
  update public."comfyTR_clip_video_assets" set state = 'archived', archived_at = now()
    where clip_id = job.clip_id and owner_id = job.owner_id and state = 'active';
  insert into public."comfyTR_clip_video_assets" (
    project_id, clip_id, render_job_id, owner_id, storage_path, filename,
    mime_type, byte_size
  ) values (
    job.project_id, job.clip_id, job.id, job.owner_id, object_path,
    original_filename, 'video/mp4', content_bytes
  );
  update public."comfyTR_clips" set video_url = object_path, status = 'validated', updated_at = now()
    where id = job.clip_id;

  final_charge := greatest(0, least(charge_amount, job.reservation_cents));
  if job.reservation_cents > 0 and job.charged_cents is null then
    update public."comfyTR_wallets" set
      balance_cents = balance_cents + job.reservation_cents - final_charge,
      reserved_cents = reserved_cents - job.reservation_cents, updated_at = now()
      where owner_id = job.owner_id;
    if not found then raise exception 'Render wallet not found'; end if;
    insert into public."comfyTR_wallet_ledger" (
      owner_id, kind, available_delta_cents, reserved_delta_cents, render_job_id, description
    ) values (
      job.owner_id, 'render_settlement', job.reservation_cents - final_charge,
      -job.reservation_cents, job.id, 'Final video generation charge'
    ) on conflict do nothing;
  end if;
  update public."comfyTR_render_jobs" set
    status = 'completed', completed_at = now(), updated_at = now(),
    runtime_ms = execution_ms, charged_cents = final_charge, error_message = null
    where id = job.id;
end $$;

create or replace function public."comfyTR_fail_vast_render"(
  job_uuid uuid, failure_message text
) returns void language plpgsql security definer set search_path = '' as $$
declare job public."comfyTR_render_jobs";
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  select * into job from public."comfyTR_render_jobs" where id = job_uuid for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.status in ('completed', 'failed', 'cancelled') then return; end if;
  if job.runpod_job_id not like 'vast:%' then raise exception 'Not a Vast render'; end if;
  if job.reservation_cents > 0 and job.charged_cents is null then
    update public."comfyTR_wallets" set
      balance_cents = balance_cents + job.reservation_cents,
      reserved_cents = reserved_cents - job.reservation_cents, updated_at = now()
      where owner_id = job.owner_id;
    if not found then raise exception 'Render wallet not found'; end if;
    insert into public."comfyTR_wallet_ledger" (
      owner_id, kind, available_delta_cents, reserved_delta_cents, render_job_id, description
    ) values (
      job.owner_id, 'render_refund', job.reservation_cents,
      -job.reservation_cents, job.id, 'Released failed render reservation'
    ) on conflict do nothing;
  end if;
  update public."comfyTR_render_jobs" set status = 'failed',
    error_message = left(failure_message, 1000), charged_cents = 0,
    updated_at = now() where id = job.id;
end $$;

revoke all on function public."comfyTR_complete_vast_render"(uuid,text,text,bigint,bigint,bigint)
  from public, anon, authenticated;
revoke all on function public."comfyTR_fail_vast_render"(uuid,text)
  from public, anon, authenticated;
grant execute on function public."comfyTR_complete_vast_render"(uuid,text,text,bigint,bigint,bigint)
  to service_role;
grant execute on function public."comfyTR_fail_vast_render"(uuid,text)
  to service_role;

create or replace function public."comfyTR_admin_records"(
  dataset text, since_at timestamptz, until_at timestamptz, page_offset integer default 0
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if not exists (select 1 from auth.users where id = auth.uid()
    and lower(email) = 'abhuluimendestiny@gmail.com' and email_confirmed_at is not null)
    then raise exception 'ADMIN_REQUIRED' using errcode = '42501'; end if;
  if page_offset < 0 or since_at >= until_at then raise exception 'Invalid range'; end if;
  case dataset
    when 'users' then
      select coalesce(jsonb_agg(t), '[]'::jsonb) into result from (
        select id, email, full_name, created_at from public."comfyTR_custom_users"
        order by id limit 1000 offset page_offset) t;
    when 'renders' then
      select coalesce(jsonb_agg(t), '[]'::jsonb) into result from (
        select id, owner_id, project_id, clip_id, status, runpod_job_id,
          created_at, completed_at, runtime_ms, charged_cents
        from public."comfyTR_render_jobs" where created_at >= since_at and created_at < until_at
        order by created_at, id limit 1000 offset page_offset) t;
    when 'usage' then
      select coalesce(jsonb_agg(t), '[]'::jsonb) into result from (
        select * from public."comfyTR_generation_usage" where created_at >= since_at and created_at < until_at
        order by created_at, id limit 1000 offset page_offset) t;
    when 'payments' then
      select coalesce(jsonb_agg(t), '[]'::jsonb) into result from (
        select id, owner_id, amount_cents, status, completed_at from public."comfyTR_payment_transactions"
        where completed_at >= since_at and completed_at < until_at and status = 'successful'
        order by completed_at, id limit 1000 offset page_offset) t;
    when 'wallets' then
      select coalesce(jsonb_agg(t), '[]'::jsonb) into result from (
        select owner_id, balance_cents, reserved_cents from public."comfyTR_wallets"
        order by owner_id limit 1000 offset page_offset) t;
    else raise exception 'Unknown dataset';
  end case;
  return result;
end $$;

commit;
