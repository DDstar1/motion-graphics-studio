begin;
-- Preserve historical TEST rows while allowing the provider's TEST and LIVE
-- transaction-ID namespaces to overlap. Existing non-Flutterwave uniqueness
-- remains unchanged; no purchase or balance rows are rewritten.
alter table public."comfyTR_payment_transactions" drop constraint "comfyTR_payment_transactions_provider_transaction_id_key";
create unique index "comfyTR_flutterwave_transaction_per_environment"
 on public."comfyTR_payment_transactions"(coalesce(payment_mode,'legacy'),provider_transaction_id)
 where provider='flutterwave' and provider_transaction_id is not null;
create unique index "comfyTR_other_provider_transaction_id"
 on public."comfyTR_payment_transactions"(provider_transaction_id)
 where provider<>'flutterwave' and provider_transaction_id is not null;
commit;
