-- A user can now have multiple concurrent run instances of the same strategy
-- (each Run press inserts its own trades_running_strategy_accounts row, identified
-- by its own id), so the old one-row-per-(user, strategy) constraint no longer holds.
alter table trades_running_strategy_accounts
  drop constraint if exists trades_strategy_accounts_user_id_strategy_slug_key;
