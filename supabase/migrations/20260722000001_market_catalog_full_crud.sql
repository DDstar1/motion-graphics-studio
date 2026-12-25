-- Supabase is now the SOURCE OF TRUTH for trades_market_catalog (reversed
-- from the earlier code->Supabase mirror design). Markets are added, edited
-- and removed directly via /admin/markets — nothing resyncs from code and
-- overwrites those edits anymore. Same write-boundary convention already
-- used elsewhere in this codebase (trades_strategy_settings, trades_strategies):
-- enforced at the /admin route guard, not DB-level RLS.
create policy "Anyone can insert into the market catalog"
  on trades_market_catalog for insert
  to anon, authenticated
  with check (true);
create policy "Anyone can delete from the market catalog"
  on trades_market_catalog for delete
  to anon, authenticated
  using (true);
