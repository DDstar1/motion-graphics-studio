-- Lets the admin logo uploader (client-side, no separate backend endpoint)
-- stamp image_url after a Storage upload. Same precedent as
-- trades_strategy_settings's "public update settings" policy and
-- trades_strategies (RLS disabled entirely) — in this codebase the write
-- boundary for admin-ish actions is the /admin route guard, not DB-level
-- RLS, so this matches existing convention rather than inventing a new one.
create policy "Anyone can update the market catalog"
  on trades_market_catalog for update
  to anon, authenticated
  using (true)
  with check (true);
