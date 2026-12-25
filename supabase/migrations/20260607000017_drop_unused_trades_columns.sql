-- Drop columns no longer used on trades_trades.
--   balance_after — current balance is now read live from the Deriv API (/bot/balance),
--                   so we no longer snapshot it per trade.
--   snapshot_url  — never populated or read anywhere in the app.
alter table trades_trades
  drop column if exists balance_after,
  drop column if exists snapshot_url;
