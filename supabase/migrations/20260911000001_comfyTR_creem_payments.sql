begin;
alter table public."comfyTR_payment_transactions"
  drop constraint if exists "comfyTR_payment_transactions_provider_check";
alter table public."comfyTR_payment_transactions"
  add constraint "comfyTR_payment_transactions_provider_check"
  check (provider in ('flutterwave','creem'));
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
    values(payment.owner_id,'topup',payment.amount_cents,payment.id,'Creem wallet top-up') on conflict do nothing;
end $$;
revoke all on function public."comfyTR_credit_payment"(uuid,text) from public,anon,authenticated;
grant execute on function public."comfyTR_credit_payment"(uuid,text) to service_role;
commit;
