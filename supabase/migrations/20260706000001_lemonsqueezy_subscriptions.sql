-- Lemon Squeezy subscriptions — the single source of truth for paid entitlement.
-- Written ONLY by the webhook route via the service-role key (bypasses RLS).
-- The Python backtest gate reads this (service role) to unlock full history.

-- Plan tiers, in ASCENDING capability order. Enum ordering is the ladder the
-- backend compares against, so adding a tier later is a one-liner, e.g.:
--     alter type subscription_plan add value 'elite' after 'pro';
-- Keep this order in sync with backend/payments/plans.py PLAN_ORDER.
create type subscription_plan as enum ('free', 'pro');
create table if not exists trades_subscriptions (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  ls_subscription_id  text unique,          -- Lemon Squeezy subscription id
  ls_customer_id      text,
  ls_variant_id       text,                 -- which plan/tier was bought
  ls_order_id         text,
  plan                subscription_plan not null default 'pro',
  status              text not null,        -- active | on_trial | past_due | cancelled | expired | paused | unpaid
  current_period_end  timestamptz,          -- renews_at (or ends_at once cancelled)
  card_brand          text,
  card_last_four      text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
-- One live subscription row per user (upsert target for the webhook).
create unique index if not exists trades_subscriptions_user_id_uidx
  on trades_subscriptions (user_id);
create index if not exists trades_subscriptions_status_idx
  on trades_subscriptions (status);
alter table trades_subscriptions enable row level security;
-- Users may READ their own subscription (to show plan state in the UI). Nobody
-- can INSERT/UPDATE/DELETE from the client — only the service role (webhook) writes.
create policy "read own subscription"
on trades_subscriptions
for select
to authenticated
using ((select auth.uid()) = user_id);
