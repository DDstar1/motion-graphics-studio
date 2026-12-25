-- trades_running_strategy_accounts had RLS enabled but no policies, so the
-- authenticated client read zero rows. That silently broke the dashboard's
-- settings embed (trades_strategy_settings join returned nothing), so cards
-- showed no running settings. Grant each user read access to their own rows.
alter table trades_running_strategy_accounts enable row level security;
drop policy if exists "Users read own running accounts" on trades_running_strategy_accounts;
create policy "Users read own running accounts"
on trades_running_strategy_accounts
for select
to authenticated
using ((select auth.uid())::text = auth_id);
