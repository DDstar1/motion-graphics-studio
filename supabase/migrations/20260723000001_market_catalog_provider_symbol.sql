-- The exact symbol/slug to request from whichever `source` is set for a
-- market (e.g. "EUR-USD" for dukascopy, "R_75" or "frxEURUSD" for deriv) —
-- lets the admin Data Cache pull dispatch to the right provider using the
-- right identifier, instead of assuming `instrument` always matches.
-- Nullable: falls back to `instrument` itself when not set (works fine for
-- markets whose provider symbol already matches, e.g. Deriv synthetics).
alter table trades_market_catalog
  add column if not exists provider_symbol text;
