-- The admin analytics dashboard counts records from this time onward. The
-- owner's "Reset analytics" sets it to now; no records are deleted.
alter table public."comfyTR_payment_settings"
  add column if not exists analytics_since timestamptz;
