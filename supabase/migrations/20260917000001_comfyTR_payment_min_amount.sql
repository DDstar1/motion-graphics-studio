-- Korapay's minimum top-up is now a flat NGN500, independent of the live
-- USD/NGN rate -- at typical rates that converts to well under the wallet's
-- old flat $5 (500-cent) floor, which this same check constrained across
-- every provider. Floor enforcement moves to each provider's own checkout
-- route (already NGN500 in the Korapay route); this column only needs a
-- sanity floor above zero from here on.
begin;

alter table public."comfyTR_payment_transactions"
  drop constraint "comfyTR_payment_transactions_amount_cents_check";
alter table public."comfyTR_payment_transactions"
  add constraint "comfyTR_payment_transactions_amount_cents_check"
  check (amount_cents >= 1);

commit;
