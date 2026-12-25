-- Simplify trades_market_catalog back to pure static display metadata.
-- Availability (is this market actually downloaded, on THIS backend) is a
-- fact about local disk (cache_data/), which differs per machine/environment
-- — it does not belong in a table both dev and prod point to. A frontend
-- that needs to know what's available should ask the backend it's currently
-- talking to (GET /candles/available_markets) and cross-reference that
-- against this table for display info + logo, not read availability out of
-- Supabase.
alter table trades_market_catalog
  drop column if exists cached,
  drop column if exists date_start,
  drop column if exists date_end,
  drop column if exists size_mb,
  drop column if exists environment;
