-- Anonymous visitors' backtest runs are now saved too (user_id stays NULL).
-- Signed-in users keep the existing "authenticated insert" policy which pins
-- user_id to their own trades_custom_users row.

create policy "anon insert anonymous results"
on trades_backtest_results
for insert
to anon
with check (user_id is null);
-- The settings-dedup upsert (INSERT ... ON CONFLICT DO UPDATE) needs INSERT +
-- UPDATE on trades_strategy_settings for both roles. Settings rows carry no
-- user data — they're shared, deduped config blobs.

create policy "public insert settings"
on trades_strategy_settings
for insert
to anon, authenticated
with check (true);
create policy "public update settings"
on trades_strategy_settings
for update
to anon, authenticated
using (true)
with check (true);
