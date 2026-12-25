-- ClipWeave prepaid USD wallet, payment records, and atomic render accounting.
begin;

alter table public."comfyTR_render_jobs"
  add column reservation_cents bigint not null default 0 check (reservation_cents >= 0),
  add column charged_cents bigint check (charged_cents >= 0),
  add column runtime_ms bigint check (runtime_ms >= 0);

create table public."comfyTR_wallets" (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  balance_cents bigint not null default 0 check (balance_cents >= 0),
  reserved_cents bigint not null default 0 check (reserved_cents >= 0),
  updated_at timestamptz not null default now()
);

create table public."comfyTR_payment_transactions" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('flutterwave')),
  provider_reference text not null unique,
  provider_transaction_id text unique,
  amount_cents bigint not null check (amount_cents >= 500),
  currency text not null default 'USD' check (currency = 'USD'),
  status text not null default 'pending' check (status in ('pending','successful','failed')),
  checkout_url text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public."comfyTR_wallet_ledger" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('topup','render_reserve','render_settlement','render_refund')),
  available_delta_cents bigint not null,
  reserved_delta_cents bigint not null default 0,
  render_job_id uuid references public."comfyTR_render_jobs"(id) on delete restrict,
  payment_id uuid references public."comfyTR_payment_transactions"(id) on delete restrict,
  description text not null,
  created_at timestamptz not null default now()
);
create unique index "comfyTR_one_reserve_ledger_per_render" on public."comfyTR_wallet_ledger"(render_job_id) where kind='render_reserve';
create unique index "comfyTR_one_settlement_ledger_per_render" on public."comfyTR_wallet_ledger"(render_job_id) where kind='render_settlement';
create unique index "comfyTR_one_refund_ledger_per_render" on public."comfyTR_wallet_ledger"(render_job_id) where kind='render_refund';
create unique index "comfyTR_one_topup_ledger_per_payment" on public."comfyTR_wallet_ledger"(payment_id) where kind='topup';

create or replace function public."comfyTR_reserve_render"(job_uuid uuid, reserve_amount bigint)
returns public."comfyTR_wallets" language plpgsql security definer set search_path=public as $$
declare wallet public."comfyTR_wallets"; job public."comfyTR_render_jobs";
begin
  if reserve_amount < 1 then raise exception 'Invalid render reservation'; end if;
  select * into job from public."comfyTR_render_jobs" where id=job_uuid and owner_id=auth.uid() for update;
  if not found or job.status <> 'submitting' then raise exception 'Render job is not reservable'; end if;
  insert into public."comfyTR_wallets"(owner_id) values(auth.uid()) on conflict do nothing;
  select * into wallet from public."comfyTR_wallets" where owner_id=auth.uid() for update;
  if wallet.balance_cents < reserve_amount then raise exception 'INSUFFICIENT_FUNDS'; end if;
  update public."comfyTR_wallets" set balance_cents=balance_cents-reserve_amount,
    reserved_cents=reserved_cents+reserve_amount, updated_at=now() where owner_id=auth.uid() returning * into wallet;
  update public."comfyTR_render_jobs" set reservation_cents=reserve_amount where id=job_uuid;
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,render_job_id,description)
    values(auth.uid(),'render_reserve',-reserve_amount,reserve_amount,job_uuid,'Reserved for video generation');
  return wallet;
end $$;

create or replace function public."comfyTR_release_render"(job_uuid uuid)
returns public."comfyTR_wallets" language plpgsql security definer set search_path=public as $$
declare wallet public."comfyTR_wallets"; job public."comfyTR_render_jobs";
begin
  select * into job from public."comfyTR_render_jobs" where id=job_uuid and owner_id=auth.uid() for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.reservation_cents=0 or job.charged_cents is not null then
    select * into wallet from public."comfyTR_wallets" where owner_id=auth.uid(); return wallet;
  end if;
  update public."comfyTR_wallets" set balance_cents=balance_cents+job.reservation_cents,
    reserved_cents=reserved_cents-job.reservation_cents, updated_at=now() where owner_id=auth.uid() returning * into wallet;
  update public."comfyTR_render_jobs" set charged_cents=0 where id=job_uuid;
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,render_job_id,description)
    values(auth.uid(),'render_refund',job.reservation_cents,-job.reservation_cents,job_uuid,'Released failed render reservation') on conflict do nothing;
  return wallet;
end $$;

create or replace function public."comfyTR_settle_render"(job_uuid uuid, charge_amount bigint, execution_ms bigint)
returns public."comfyTR_wallets" language plpgsql security definer set search_path=public as $$
declare wallet public."comfyTR_wallets"; job public."comfyTR_render_jobs"; final_charge bigint;
begin
  select * into job from public."comfyTR_render_jobs" where id=job_uuid and owner_id=auth.uid() for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.charged_cents is not null then select * into wallet from public."comfyTR_wallets" where owner_id=auth.uid(); return wallet; end if;
  final_charge := greatest(0, least(charge_amount, job.reservation_cents));
  update public."comfyTR_wallets" set balance_cents=balance_cents+(job.reservation_cents-final_charge),
    reserved_cents=reserved_cents-job.reservation_cents, updated_at=now() where owner_id=auth.uid() returning * into wallet;
  update public."comfyTR_render_jobs" set charged_cents=final_charge,runtime_ms=greatest(0,execution_ms) where id=job_uuid;
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,render_job_id,description)
    values(auth.uid(),'render_settlement',job.reservation_cents-final_charge,-job.reservation_cents,job_uuid,'Final video generation charge') on conflict do nothing;
  return wallet;
end $$;

create or replace function public."comfyTR_credit_payment"(payment_uuid uuid, transaction_id text)
returns void language plpgsql security definer set search_path=public as $$
declare payment public."comfyTR_payment_transactions";
begin
  select * into payment from public."comfyTR_payment_transactions" where id=payment_uuid for update;
  if not found then raise exception 'Payment not found'; end if;
  if payment.status='successful' then return; end if;
  update public."comfyTR_payment_transactions" set status='successful',provider_transaction_id=transaction_id,completed_at=now() where id=payment_uuid;
  insert into public."comfyTR_wallets"(owner_id,balance_cents) values(payment.owner_id,payment.amount_cents)
    on conflict(owner_id) do update set balance_cents="comfyTR_wallets".balance_cents+excluded.balance_cents,updated_at=now();
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,payment_id,description)
    values(payment.owner_id,'topup',payment.amount_cents,payment.id,'Flutterwave wallet top-up') on conflict do nothing;
end $$;

alter table public."comfyTR_wallets" enable row level security;
alter table public."comfyTR_payment_transactions" enable row level security;
alter table public."comfyTR_wallet_ledger" enable row level security;
create policy "comfyTR_wallet_owner_read" on public."comfyTR_wallets" for select to authenticated using(owner_id=(select auth.uid()));
create policy "comfyTR_payment_owner_read" on public."comfyTR_payment_transactions" for select to authenticated using(owner_id=(select auth.uid()));
create policy "comfyTR_ledger_owner_read" on public."comfyTR_wallet_ledger" for select to authenticated using(owner_id=(select auth.uid()));
grant select on public."comfyTR_wallets",public."comfyTR_payment_transactions",public."comfyTR_wallet_ledger" to authenticated;
grant execute on function public."comfyTR_reserve_render"(uuid,bigint), public."comfyTR_release_render"(uuid), public."comfyTR_settle_render"(uuid,bigint,bigint) to authenticated;
revoke all on function public."comfyTR_credit_payment"(uuid,text) from public,anon,authenticated;
grant all on public."comfyTR_wallets",public."comfyTR_payment_transactions",public."comfyTR_wallet_ledger" to service_role;
grant execute on function public."comfyTR_credit_payment"(uuid,text) to service_role;
commit;
