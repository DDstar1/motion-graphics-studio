-- One-time NGN starter grant, stored as spendable USD cents at the quoted rate.
create table public."comfyTR_starter_credit_grants" (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  amount_ngn numeric not null check (amount_ngn=3000),
  ngn_per_usd numeric not null check (ngn_per_usd>0 and ngn_per_usd<=1000000),
  amount_cents bigint not null check (amount_cents>0),
  account_created_at timestamptz not null,
  email_confirmed_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public."comfyTR_starter_credit_grants" enable row level security;
revoke all on public."comfyTR_starter_credit_grants" from public,anon,authenticated;
grant all on public."comfyTR_starter_credit_grants" to service_role;

alter table public."comfyTR_wallet_ledger"
  drop constraint "comfyTR_wallet_ledger_kind_check",
  add constraint "comfyTR_wallet_ledger_kind_check" check (kind in (
    'topup','render_reserve','render_settlement','render_refund',
    'tool_reserve','tool_settlement','tool_refund','starter_credit'));
create unique index "comfyTR_one_starter_credit_ledger_per_owner"
  on public."comfyTR_wallet_ledger"(owner_id) where kind='starter_credit';

-- Auth eligibility is read with auth.admin.getUserById by the trusted server.
-- The service role deliberately has no direct SELECT access to auth.users.
create function public."comfyTR_grant_starter_credit"(
  owner_uuid uuid, rate_ngn_per_usd numeric, account_created_at timestamptz,
  account_email_confirmed_at timestamptz, account_is_anonymous boolean
)
returns bigint language plpgsql security invoker set search_path=public,pg_temp as $$
declare credits bigint; inserted_owner uuid;
begin
  -- Eligibility begins with the account-GPU marketing rollout. Do not backfill
  -- older customers, anonymous users, or accounts that have not verified email.
  if account_created_at is null or account_created_at<'2026-12-17 00:00:00+00'::timestamptz
    or account_created_at>now() or account_email_confirmed_at is null
    or account_is_anonymous is distinct from false
  then return 0; end if;
  if exists(select 1 from "comfyTR_starter_credit_grants" where owner_id=owner_uuid) then return 0; end if;
  if rate_ngn_per_usd is null or rate_ngn_per_usd<=0 or rate_ngn_per_usd>1000000 then
    raise exception 'A valid starter-credit exchange rate is required.';
  end if;
  credits:=floor(3000::numeric*100/rate_ngn_per_usd);
  if credits<1 then raise exception 'Starter-credit exchange rate cannot fund one cent.'; end if;
  -- The unique owner claim and credit/ledger writes commit or roll back together.
  insert into "comfyTR_starter_credit_grants"(owner_id,amount_ngn,ngn_per_usd,amount_cents,account_created_at,email_confirmed_at)
    values(owner_uuid,3000,rate_ngn_per_usd,credits,account_created_at,account_email_confirmed_at)
    on conflict(owner_id) do nothing returning owner_id into inserted_owner;
  if inserted_owner is null then return 0; end if;
  insert into "comfyTR_wallets"(owner_id,balance_cents) values(owner_uuid,credits)
    on conflict(owner_id) do update set balance_cents="comfyTR_wallets".balance_cents+excluded.balance_cents,
      updated_at=now();
  insert into "comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,description)
    values(owner_uuid,'starter_credit',credits,0,
      'One-time NGN 3000 starter credit at NGN '||rate_ngn_per_usd||' per USD');
  return credits;
end $$;
revoke all on function public."comfyTR_grant_starter_credit"(uuid,numeric,timestamptz,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public."comfyTR_grant_starter_credit"(uuid,numeric,timestamptz,timestamptz,boolean) to service_role;
