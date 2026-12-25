begin;
alter table public."comfyTR_payment_transactions"
  add column customer_email text,
  add column product text not null default 'wallet_credit' check (product='wallet_credit'),
  add column verification_version smallint not null default 0;

create table public."comfyTR_flutterwave_test_orders" (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 provider text not null default 'flutterwave' check(provider='flutterwave'), provider_reference text not null unique,
 provider_transaction_id text unique, amount_cents bigint not null check(amount_cents>0), currency text not null default 'USD' check(currency='USD'),
 status text not null default 'pending' check(status in ('pending','successful','failed')), paid_amount numeric not null check(paid_amount>0),
 paid_currency text not null, payment_mode text not null default 'test' check(payment_mode='test'),
 customer_email text, product text not null default 'wallet_credit' check(product='wallet_credit'), verification_version smallint not null default 1,
 created_at timestamptz not null default now(), completed_at timestamptz
);
create table public."comfyTR_flutterwave_test_balances" (
 owner_id uuid primary key references auth.users(id) on delete cascade, balance_cents bigint not null default 0 check(balance_cents>=0)
);
create table public."comfyTR_flutterwave_test_ledger" (
 order_id uuid primary key references public."comfyTR_flutterwave_test_orders"(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade, amount_cents bigint not null check(amount_cents>0), created_at timestamptz not null default now()
);
create table public."comfyTR_flutterwave_receipts" (
 environment text not null check(environment in ('test','live')), transaction_id text not null,
 order_id uuid not null, owner_id uuid not null,
 primary key(environment,transaction_id), unique(environment,order_id), created_at timestamptz not null default now()
);
alter table public."comfyTR_flutterwave_test_orders" enable row level security;
alter table public."comfyTR_flutterwave_test_balances" enable row level security;
alter table public."comfyTR_flutterwave_test_ledger" enable row level security;
alter table public."comfyTR_flutterwave_receipts" enable row level security;
revoke all on public."comfyTR_flutterwave_test_orders", public."comfyTR_flutterwave_test_balances", public."comfyTR_flutterwave_test_ledger", public."comfyTR_flutterwave_receipts" from public,anon,authenticated;
grant all on public."comfyTR_flutterwave_test_orders", public."comfyTR_flutterwave_test_balances", public."comfyTR_flutterwave_test_ledger", public."comfyTR_flutterwave_receipts" to service_role;
-- Preserve pending historical test checkouts, but isolate all future fulfillment.
insert into public."comfyTR_flutterwave_test_orders"(id,owner_id,provider_reference,amount_cents,paid_amount,paid_currency,customer_email,verification_version,created_at)
 select p.id,p.owner_id,p.provider_reference,p.amount_cents,p.paid_amount,p.paid_currency,u.email,0,p.created_at
 from public."comfyTR_payment_transactions" p join auth.users u on u.id=p.owner_id
 where p.provider='flutterwave' and p.payment_mode='test' and p.status='pending' and p.paid_amount>0 and p.paid_currency is not null;
-- Preserve prior entitlements and prevent old successful transactions being reused.
insert into public."comfyTR_flutterwave_receipts"(environment,transaction_id,order_id,owner_id)
 select payment_mode,provider_transaction_id,id,owner_id from public."comfyTR_payment_transactions"
 where provider='flutterwave' and payment_mode in ('test','live') and status='successful' and provider_transaction_id is not null;

-- Guard the old RPC, including callers from a previous website version.
create or replace function public."comfyTR_credit_payment"(payment_uuid uuid, transaction_id text)
returns void language plpgsql security definer set search_path=public as $$
declare payment public."comfyTR_payment_transactions";
begin
 select * into payment from public."comfyTR_payment_transactions" where id=payment_uuid for update;
 if not found then raise exception 'Payment not found'; end if;
 if payment.status='successful' then return; end if;
 if payment.provider='flutterwave' and payment.payment_mode is distinct from 'live' then raise exception 'SANDBOX_ONLY'; end if;
 update public."comfyTR_payment_transactions" set status='successful',provider_transaction_id=transaction_id,completed_at=now() where id=payment_uuid;
 insert into public."comfyTR_wallets"(owner_id,balance_cents) values(payment.owner_id,payment.amount_cents)
 on conflict(owner_id) do update set balance_cents="comfyTR_wallets".balance_cents+excluded.balance_cents,updated_at=now();
 insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,payment_id,description)
 values(payment.owner_id,'topup',payment.amount_cents,payment.id,payment.provider || ' wallet top-up');
end $$;
revoke all on function public."comfyTR_credit_payment"(uuid,text) from public,anon,authenticated;
grant execute on function public."comfyTR_credit_payment"(uuid,text) to service_role;

create function public."comfyTR_fulfill_flutterwave"(environment text, order_uuid uuid, verified jsonb)
returns text language plpgsql security definer set search_path=public set statement_timeout='5s' as $$
declare p record; transaction_id text:=verified->>'id'; existing record; expected_email text; v_environment text:=environment; v_transaction_id text:=verified->>'id';
begin
 if environment='test' then
  select * into p from public."comfyTR_flutterwave_test_orders" where id=order_uuid for update;
 elsif environment='live' then
  select * into p from public."comfyTR_payment_transactions" where id=order_uuid for update;
 else raise exception 'PAYMENT_MISMATCH'; end if;
 if not found then raise exception 'PAYMENT_MISMATCH'; end if;
 if p.provider<>'flutterwave' or p.payment_mode is distinct from environment or p.product<>'wallet_credit'
 or p.provider_reference not like 'clipweave-%' or transaction_id !~ '^[0-9]{1,20}$' or transaction_id is null
 or verified->>'status' is distinct from 'successful' or verified->>'tx_ref' is distinct from p.provider_reference
 or verified->>'currency' is distinct from p.paid_currency or (verified->>'amount')::numeric is distinct from p.paid_amount then
 raise exception 'PAYMENT_MISMATCH'; end if;
 expected_email:=p.customer_email;
 if expected_email is null then select email into expected_email from auth.users where id=p.owner_id; end if;
 if expected_email is null or lower(verified#>>'{customer,email}') is distinct from lower(expected_email) then raise exception 'PAYMENT_MISMATCH'; end if;
 if p.verification_version>=1 and (verified#>>'{meta,clipweave_order_id}' is distinct from p.id::text
 or verified#>>'{meta,clipweave_owner_id}' is distinct from p.owner_id::text
 or verified#>>'{meta,clipweave_product}' is distinct from p.product) then raise exception 'PAYMENT_MISMATCH'; end if;
 if p.status='successful' then
  if p.provider_transaction_id is distinct from transaction_id then raise exception 'TRANSACTION_REUSE'; end if;
  return 'duplicate';
 end if;
 if p.status<>'pending' then raise exception 'PAYMENT_MISMATCH'; end if;
 -- The primary key serializes concurrent attempts to pay different orders with one transaction.
 insert into public."comfyTR_flutterwave_receipts"(environment,transaction_id,order_id,owner_id)
 values(environment,transaction_id,p.id,p.owner_id) on conflict do nothing;
 select * into existing from public."comfyTR_flutterwave_receipts" r where r.environment=v_environment and r.transaction_id=v_transaction_id;
 if not found or existing.order_id<>p.id then raise exception 'TRANSACTION_REUSE'; end if;
 if environment='test' then
  update public."comfyTR_flutterwave_test_orders" set status='successful',provider_transaction_id=transaction_id,completed_at=now() where id=p.id;
  insert into public."comfyTR_flutterwave_test_ledger"(order_id,owner_id,amount_cents) values(p.id,p.owner_id,p.amount_cents);
  insert into public."comfyTR_flutterwave_test_balances"(owner_id,balance_cents) values(p.owner_id,p.amount_cents)
   on conflict(owner_id) do update set balance_cents="comfyTR_flutterwave_test_balances".balance_cents+excluded.balance_cents;
 else perform public."comfyTR_credit_payment"(p.id,transaction_id); end if;
 return 'fulfilled';
end $$;
revoke all on function public."comfyTR_fulfill_flutterwave"(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public."comfyTR_fulfill_flutterwave"(text,uuid,jsonb) to service_role;
commit;
