-- Make both platform and private Qwen voice attempts visible to the owner-only
-- analytics RPC. Voice execution cost is not available from the current Vast
-- voice endpoint, so the application reports it as unknown rather than guessing.
begin;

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
          created_at, completed_at, runtime_ms, charged_cents, worker_metadata
        from public."comfyTR_render_jobs" where created_at >= since_at and created_at < until_at
        order by created_at, id limit 1000 offset page_offset) t;
    when 'usage' then
      select coalesce(jsonb_agg(t), '[]'::jsonb) into result from (
        select * from public."comfyTR_generation_usage" where created_at >= since_at and created_at < until_at
        order by created_at, id limit 1000 offset page_offset) t;
    when 'voices' then
      select coalesce(jsonb_agg(t), '[]'::jsonb) into result from (
        select id, owner_id, name, status, created_at, completed_at, 'private'::text as scope
        from public."comfyTR_user_voices"
        where created_at >= since_at and created_at < until_at
        union all
        select id, null::uuid as owner_id, name, status, created_at, completed_at, 'platform'::text as scope
        from public."comfyTR_platform_voices"
        where created_at >= since_at and created_at < until_at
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

revoke all on function public."comfyTR_admin_records"(text,timestamptz,timestamptz,integer) from public, anon;
grant execute on function public."comfyTR_admin_records"(text,timestamptz,timestamptz,integer) to authenticated;
commit;