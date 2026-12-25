-- Re-wire how settings and trades relate to a running bot.
--
--   trades_running_strategy_accounts  ──settings_id──▶  trades_strategy_settings
--   trades_trades  ──running_strategy_account_id──▶  trades_running_strategy_accounts
--
-- This lets us tell which running process (account + strategy + settings) produced
-- each trade, instead of pointing trades straight at a settings row.

-- 1. Link each running bot to the settings it is running with.
alter table trades_running_strategy_accounts
  add column if not exists settings_id bigint
    references trades_strategy_settings(id) on delete set null;
-- 2. trades_trades: replace settings_id with running_strategy_account_id.
alter table trades_trades
  drop constraint if exists trades_trades_settings_id_fkey;
alter table trades_trades
  drop column if exists settings_id;
alter table trades_trades
  add column if not exists running_strategy_account_id bigint
    references trades_running_strategy_accounts(id) on delete set null;
comment on column trades_running_strategy_accounts.settings_id is
  'The settings row this bot is running with (FK trades_strategy_settings).';
comment on column trades_trades.running_strategy_account_id is
  'The running bot process that produced this trade (FK trades_running_strategy_accounts).';
