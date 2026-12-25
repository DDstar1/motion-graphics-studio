-- Add Korapay as an allowed payment provider.
begin;

alter table public."comfyTR_payment_transactions"
  drop constraint "comfyTR_payment_transactions_provider_check";
alter table public."comfyTR_payment_transactions"
  add constraint "comfyTR_payment_transactions_provider_check"
  check (provider in ('flutterwave', 'creem', 'korapay'));

-- The wallet is USD-cents only (see the existing currency = 'USD' check), but
-- Korapay charges Nigerian cards in NGN, so a webhook's reported amount can
-- never be compared to amount_cents the way Creem's same-currency check does.
-- Record what the provider actually reported instead of skipping verification
-- entirely. Generic and nullable so any future provider (Flutterwave,
-- Paystack) can reuse it the same way -- no new column per provider.
alter table public."comfyTR_payment_transactions"
  add column if not exists provider_metadata jsonb;

-- What the customer was actually charged, before any conversion to the
-- wallet's own USD cents. Korapay charges NGN regardless of the USD amount
-- the customer picked in the UI, so amount_cents/currency alone would lose
-- that figure. Generic and nullable so any future currency/provider
-- combination can populate it the same way.
alter table public."comfyTR_payment_transactions"
  add column if not exists paid_currency text;
alter table public."comfyTR_payment_transactions"
  add column if not exists paid_amount numeric;

-- The ledger description was hardcoded to "Creem wallet top-up" regardless of
-- which provider actually completed the payment. Fixed to name the real
-- provider. The existing two-argument overload used by the Creem webhook is
-- left completely untouched below it -- adding a new overload rather than
-- changing its signature means this cannot break that call site.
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
    values(payment.owner_id,'topup',payment.amount_cents,payment.id,payment.provider || ' wallet top-up') on conflict do nothing;
end $$;
revoke all on function public."comfyTR_credit_payment"(uuid,text) from public,anon,authenticated;
grant execute on function public."comfyTR_credit_payment"(uuid,text) to service_role;

-- New overload for providers that report a raw confirmation payload in a
-- different currency/shape than what we store. Stores it for audit before
-- crediting, then does exactly what the two-argument version does.
create or replace function public."comfyTR_credit_payment"(payment_uuid uuid, transaction_id text, metadata jsonb)
returns void language plpgsql security definer set search_path=public as $$
begin
  update public."comfyTR_payment_transactions" set provider_metadata = metadata where id = payment_uuid;
  perform public."comfyTR_credit_payment"(payment_uuid, transaction_id);
end $$;
revoke all on function public."comfyTR_credit_payment"(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public."comfyTR_credit_payment"(uuid,text,jsonb) to service_role;
commit;
