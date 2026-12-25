-- API keys for the MT5 listener EA. A user generates a key from the
-- dashboard, pastes it into the EA's input field; the EA polls
-- GET /ea/poll with it in the X-Api-Key header instead of a Supabase JWT
-- (an EA can't hold a browser session).
--
-- Only the HASH is stored — the raw key is shown once at creation time and
-- never persisted in plaintext, same principle as a password. The backend
-- poll endpoint hashes the incoming header and looks up the match using the
-- service-role client (bypasses RLS, same pattern as telegram.py's webhook).

create table if not exists trades_api_keys (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references trades_custom_users(id) on delete cascade,
  -- sha256 hex of the raw key. Unique so a poll can look it up directly.
  key_hash     text not null unique,
  -- First 8 chars of the raw key, kept in the clear so the dashboard list
  -- can show "sa_a1b2c3d4…" without ever re-displaying the full secret.
  key_prefix   text not null,
  label        text not null default 'MT5 EA',
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
create index if not exists idx_api_keys_user on trades_api_keys (user_id);
-- The poll endpoint's hot path: one exact-match lookup by hash.
create index if not exists idx_api_keys_hash on trades_api_keys (key_hash) where revoked_at is null;
alter table trades_api_keys enable row level security;
-- Users manage their own keys. No update-to-unrevoke policy on purpose —
-- a revoked key stays revoked; generate a new one instead (mirrors how a
-- burned Telegram link token is never un-burned).
create policy "Users read own api keys"
  on trades_api_keys for select to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users insert own api keys"
  on trades_api_keys for insert to authenticated
  with check (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users revoke own api keys"
  on trades_api_keys for update to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())))
  with check (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
create policy "Users delete own api keys"
  on trades_api_keys for delete to authenticated
  using (user_id = (select id from trades_custom_users where auth_id = (select auth.uid())));
