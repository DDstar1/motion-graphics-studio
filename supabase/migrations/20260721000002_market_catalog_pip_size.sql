-- pip_size: the price increment that equals "1 pip" for this instrument
-- (0.0001 default forex, 0.01 JPY pairs, etc. — see global_markets.py).
-- Synced by market_sync.py same as every other catalog column.
alter table trades_market_catalog
  add column if not exists pip_size numeric;
