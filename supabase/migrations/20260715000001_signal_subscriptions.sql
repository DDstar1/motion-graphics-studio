-- Signal subscriptions: users subscribe to a strategy + an exact settings
-- config they've backtested, and get notified when that config fires live.
--
-- The dedupe win: trades_strategy_settings already collapses identical
-- (strategy_slug, settings) to ONE row. A subscription points at that
-- settings_id, so N users watching the same config cost the runner ONE
-- evaluation per candle — it fans the result out to all of them.

-- ── Where to reach a user ───────────────────────────────────────────────────
-- One row per user. Email already lives on trades_custom_users; this holds the
-- push-style identities that need an explicit opt-in/verification step.
create table if not exists trades_user_channels (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null unique references trades_custom_users(id) on delete cascade,
  telegram_chat_id  text,
  telegram_verified boolean not null default false,
  phone             text,
  phone_verified    boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists idx_user_channels_user on trades_user_channels (user_id);
-- Runner looks users up by chat id on inbound Telegram webhooks.
create index if not exists idx_user_channels_telegram on trades_user_channels (telegram_chat_id)
  where telegram_chat_id is not null;
alter table trades_user_channels enable row level security;
create policy "Users read own channels"
  on trades_user_channels for select to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users insert own channels"
  on trades_user_channels for insert to authenticated
  with check (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users update own channels"
  on trades_user_channels for update to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())))
  with check (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
-- ── Telegram link tokens ───────────────────────────────────────────────────
-- Bridges a StratAudit user to a Telegram chat_id. The user opens
-- t.me/<bot>?start=<token>; Telegram echoes the token back to our webhook
-- alongside the chat_id, which is the only way to learn which account that
-- chat belongs to.
--
-- Separate from trades_user_channels on purpose: tokens are short-lived and
-- get burned, while the channels row is durable. Mixing that churn into it
-- would mean rewriting a live row on every connect attempt.
create table if not exists trades_telegram_link_tokens (
  token      text primary key,
  user_id    uuid not null references trades_custom_users(id) on delete cascade,
  expires_at timestamptz not null,
  -- Single-use: set on redemption. A leaked but-burned token is inert.
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_tg_tokens_user on trades_telegram_link_tokens (user_id);
-- Sweeping expired//burned tokens.
create index if not exists idx_tg_tokens_expires on trades_telegram_link_tokens (expires_at);
alter table trades_telegram_link_tokens enable row level security;
-- Users mint and read only their own tokens. The webhook redeems them with the
-- service-role key, which bypasses RLS — so there is deliberately no update
-- policy here: a client must never be able to mark a token used.
create policy "Users insert own link tokens"
  on trades_telegram_link_tokens for insert to authenticated
  with check (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users read own link tokens"
  on trades_telegram_link_tokens for select to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
-- ── The subscription ───────────────────────────────────────────────────────
create table if not exists trades_signal_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references trades_custom_users(id) on delete cascade,
  strategy_slug text not null,
  -- bigint, not uuid: trades_strategy_settings.id is a bigint identity column
  -- despite its migration file declaring uuid (schema drift). Verified against
  -- information_schema on the live DB.
  settings_id   bigint not null references trades_strategy_settings(id) on delete cascade,
  symbol        text not null,
  -- Delivery channels. Kept as an array so adding sms/whatsapp is a value
  -- change, not a schema change.
  channels      text[] not null default '{email}',
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  -- Re-subscribing to the same config is an upsert, not a duplicate row.
  unique (user_id, settings_id, symbol),
  constraint channels_not_empty check (cardinality(channels) > 0),
  constraint channels_known check (channels <@ array['email','telegram','sms','whatsapp']::text[])
);
create index if not exists idx_signal_subs_user on trades_signal_subscriptions (user_id);
-- The runner's hot path: pull the distinct set of configs to evaluate.
create index if not exists idx_signal_subs_active_config
  on trades_signal_subscriptions (strategy_slug, settings_id, symbol)
  where is_active;
alter table trades_signal_subscriptions enable row level security;
create policy "Users read own subscriptions"
  on trades_signal_subscriptions for select to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users insert own subscriptions"
  on trades_signal_subscriptions for insert to authenticated
  with check (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users update own subscriptions"
  on trades_signal_subscriptions for update to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())))
  with check (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users delete own subscriptions"
  on trades_signal_subscriptions for delete to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
-- ── Fired signals ──────────────────────────────────────────────────────────
-- Written by the backend runner with the service-role key (bypasses RLS).
create table if not exists trades_signals (
  id            uuid primary key default gen_random_uuid(),
  strategy_slug text not null,
  settings_id   bigint not null references trades_strategy_settings(id) on delete cascade,
  symbol        text not null,
  candle_time   timestamptz not null,
  direction     text not null check (direction in ('long','short')),
  entry_price   numeric,
  sl_price      numeric,
  tp_price      numeric,
  created_at    timestamptz not null default now(),
  -- The double-send guard. A fixed-interval poll re-reads the same candle
  -- repeatedly; this makes a re-fire a conflict instead of a second alert.
  unique (settings_id, symbol, candle_time)
);
create index if not exists idx_signals_recent on trades_signals (created_at desc);
alter table trades_signals enable row level security;
-- Signals are the paid product — readable to signed-in users only.
create policy "Authenticated read signals"
  on trades_signals for select to authenticated using (true);
