-- Owner-switchable Korapay test/live mode, plus recording which mode each
-- transaction was checked out under.
begin;

-- Singleton settings row. Locked to service_role only: the admin API routes
-- (gated by the same owner-email check used elsewhere) are the only callers,
-- so there is no authenticated/anon grant to manage here.
create table public."comfyTR_payment_settings" (
  id boolean primary key default true,
  constraint comfyTR_payment_settings_singleton check (id),
  korapay_mode text not null default 'test' check (korapay_mode in ('test', 'live')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into public."comfyTR_payment_settings" (id) values (true);
revoke all on table public."comfyTR_payment_settings" from public, anon, authenticated;
grant select, update on table public."comfyTR_payment_settings" to service_role;

-- Records which key pair (test/live) a transaction was created under, so the
-- webhook can verify its signature with the matching secret even if an admin
-- flips the global mode before the webhook arrives -- the transaction's own
-- mode is authoritative, not whatever comfyTR_payment_settings says "now".
alter table public."comfyTR_payment_transactions"
  add column if not exists payment_mode text check (payment_mode in ('test', 'live'));

commit;
