begin;
create or replace function public."comfyTR_fulfill_flutterwave"(environment text, order_uuid uuid, verified jsonb)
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
 if expected_email is null then raise exception 'PAYMENT_MISMATCH'; end if;
 -- TEST card verification substitutes the customer email. Version 2 binds
 -- the original account email in provider-verified server checkout metadata.
 -- Legacy orders and all LIVE orders still require the actual customer email.
 if (environment='live' or p.verification_version<2) and lower(verified#>>'{customer,email}') is distinct from lower(expected_email) then raise exception 'PAYMENT_MISMATCH'; end if;
 if p.verification_version>=2 and lower(verified#>>'{meta,clipweave_customer_email}') is distinct from lower(expected_email) then raise exception 'PAYMENT_MISMATCH'; end if;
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
