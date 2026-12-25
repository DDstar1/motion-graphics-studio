begin;

create table public."comfyTR_generation_usage" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete set null,
  project_id text,
  provider text not null check (provider in ('openai', 'runpod')),
  external_id text,
  model text,
  action text not null,
  status text not null check (status in ('started', 'completed', 'failed')),
  input_tokens bigint,
  cached_tokens bigint,
  output_tokens bigint,
  runtime_ms bigint,
  estimated_cost_cents numeric check (estimated_cost_cents >= 0),
  rate_snapshot jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create unique index "comfyTR_usage_external_id" on public."comfyTR_generation_usage"(provider, external_id) where external_id is not null;
create index "comfyTR_usage_created" on public."comfyTR_generation_usage"(created_at, id);
alter table public."comfyTR_generation_usage" enable row level security;
revoke all on public."comfyTR_generation_usage" from public, anon, authenticated;
grant all on public."comfyTR_generation_usage" to service_role;

-- Only the verified operator can inspect cross-tenant records. No prompt or media payloads.
create function public."comfyTR_admin_records"(dataset text, since_at timestamptz, until_at timestamptz, page_offset integer default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
        select id, owner_id, project_id, clip_id, status, created_at, completed_at, runtime_ms, charged_cents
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
revoke all on function public."comfyTR_admin_records"(text,timestamptz,timestamptz,integer) from public, anon;
grant execute on function public."comfyTR_admin_records"(text,timestamptz,timestamptz,integer) to authenticated;
commit;
