-- Stopping a bot used to DELETE its trades_running_strategy_accounts row, which
-- (via the ON DELETE SET NULL FK) wiped running_strategy_account_id on every trade
-- it made — losing the settings linkage. Keep the row instead and mark it inactive.
alter table trades_running_strategy_accounts
  add column if not exists active boolean not null default true;
