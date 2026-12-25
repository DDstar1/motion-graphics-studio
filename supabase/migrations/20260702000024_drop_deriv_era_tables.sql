-- Debunk pivot: drop live-trading and booking infrastructure.
-- The full pre-pivot schema is preserved on the main branch in
-- supabase/schema_snapshot_deriv_era.sql.

DROP TABLE IF EXISTS trades_trades;
DROP TABLE IF EXISTS trades_running_strategy_accounts;
DROP TABLE IF EXISTS trades_bookings;
-- Deriv account linkage is gone — users only read verdicts and run backtests.
ALTER TABLE trades_custom_users
  DROP COLUMN IF EXISTS deriv_token,
  DROP COLUMN IF EXISTS deriv_accounts;
-- Leftover Deriv OAuth columns from the refresh-token era.
ALTER TABLE trades_custom_users
  DROP COLUMN IF EXISTS deriv_refresh_token,
  DROP COLUMN IF EXISTS deriv_token_expires_at;
-- refresh_strategy_leaderboard used to build live rows from trades_trades (now
-- dropped) with a backtest fallback. Backtest averages are now the only source.
CREATE OR REPLACE FUNCTION public.refresh_strategy_leaderboard()
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
begin
  -- Derived cache table: full refresh each run keeps it simple and removes
  -- stale rows without needing a unique key.
  delete from trades_leaderboard;

  insert into trades_leaderboard
    (strategy_slug, account_type, total_return, win_rate, max_drawdown, total_users, last_updated)
  with bt as (
    select strategy_slug,
           avg((results->>'total_return_pct')::numeric)                                          as avg_return,
           avg((results->>'win_rate')::numeric)         filter (where results ? 'win_rate')          as avg_win,
           avg((results->>'max_drawdown_pct')::numeric) filter (where results ? 'max_drawdown_pct')  as avg_dd,
           count(distinct user_id)                      filter (where user_id is not null)           as users
    from trades_backtest_results
    where results ? 'total_return_pct'
    group by strategy_slug
  )
  select bt.strategy_slug, 'demo',
         round(bt.avg_return, 2),
         round(bt.avg_win, 1),
         round(coalesce(bt.avg_dd, 0), 2),
         bt.users,
         now()
  from bt;
end;
$function$;
