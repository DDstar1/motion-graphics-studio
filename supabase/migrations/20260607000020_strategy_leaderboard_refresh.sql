-- Periodically aggregate performance into trades_leaderboard so strategy cards
-- show real numbers instead of dashes. Active strategies are scored from realized
-- trades_trades over the last 30 days; every other strategy (and any active one
-- with no live trades yet) falls back to backtest averages. Scheduled via pg_cron.

create extension if not exists pg_cron;
-- The strategy card reads the leaderboard via the anon client (embedded on
-- trades_strategies). Without a public read policy the embed silently returns
-- nothing even when the table is populated.
alter table trades_leaderboard enable row level security;
drop policy if exists "Anyone can read leaderboard" on trades_leaderboard;
create policy "Anyone can read leaderboard" on trades_leaderboard
  for select to anon, authenticated using (true);
create or replace function public.refresh_strategy_leaderboard()
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Derived cache table: full refresh each run keeps it simple and removes stale
  -- rows (e.g. a strategy that went inactive) without needing a unique key.
  delete from trades_leaderboard;

  -- ── Live rows: realized performance for active strategies (last 30 days) ──────
  insert into trades_leaderboard
    (strategy_slug, account_type, total_return, win_rate, max_drawdown, total_users, last_updated)
  with base as (
    -- Notional starting balance per strategy, taken from its most recent backtest.
    select distinct on (strategy_slug)
      strategy_slug,
      coalesce(nullif(results->>'starting_balance', '')::numeric, 1000) as start_bal
    from trades_backtest_results
    order by strategy_slug, created_at desc
  ),
  settled as (
    select t.strategy_slug, t.account_type, t.pnl, t.created_at, t.id,
           t.user_id, t.status
    from trades_trades t
    join trades_strategies s
      on s.slug = t.strategy_slug and s.status = 'active'
    where t.status in ('won', 'lost')
      and t.created_at >= now() - interval '30 days'
  ),
  eq as (
    -- Equity curve: notional base + running realized pnl, in trade order.
    select s.*,
           coalesce(b.start_bal, 1000) as start_bal,
           coalesce(b.start_bal, 1000)
             + sum(s.pnl) over (partition by s.strategy_slug, s.account_type
                                order by s.created_at, s.id
                                rows between unbounded preceding and current row) as equity
    from settled s
    left join base b using (strategy_slug)
  ),
  peaks as (
    select strategy_slug, account_type, equity,
           max(equity) over (partition by strategy_slug, account_type
                             order by created_at, id
                             rows between unbounded preceding and current row) as peak
    from eq
  ),
  dd as (
    select strategy_slug, account_type,
           max((peak - equity) / nullif(peak, 0)) * 100 as max_dd
    from peaks
    group by strategy_slug, account_type
  ),
  live as (
    select strategy_slug, account_type,
           count(*)                            as n,
           count(*) filter (where status = 'won') as wins,
           sum(pnl)                            as net_pnl,
           max(start_bal)                      as start_bal,
           count(distinct user_id)             as users
    from eq
    group by strategy_slug, account_type
  )
  select l.strategy_slug, l.account_type,
         round(l.net_pnl / nullif(l.start_bal, 0) * 100, 2),
         round(l.wins::numeric / nullif(l.n, 0) * 100, 1),
         round(coalesce(d.max_dd, 0), 2),
         l.users,
         now()
  from live l
  left join dd d using (strategy_slug, account_type);

  -- ── Backtest rows: estimated stats for any strategy without a live row ────────
  insert into trades_leaderboard
    (strategy_slug, account_type, total_return, win_rate, max_drawdown, total_users, last_updated)
  with bt as (
    select strategy_slug,
           avg((results->>'total_return_pct')::numeric)                                          as avg_return,
           avg((results->>'win_rate')::numeric)         filter (where results ? 'win_rate')          as avg_win,
           avg((results->>'max_drawdown_pct')::numeric) filter (where results ? 'max_drawdown_pct')  as avg_dd
    from trades_backtest_results
    where results ? 'total_return_pct'
    group by strategy_slug
  )
  select bt.strategy_slug, 'demo',
         round(bt.avg_return, 2),
         round(bt.avg_win, 1),
         round(coalesce(bt.avg_dd, 0), 2),
         0,
         now()
  from bt
  where not exists (
    select 1 from trades_leaderboard lb where lb.strategy_slug = bt.strategy_slug
  );
end;
$$;
-- Not a public endpoint — only pg_cron (running as the table owner) should call it.
revoke execute on function public.refresh_strategy_leaderboard() from anon, authenticated;
-- Schedule every 15 minutes (replace any existing job of the same name).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'refresh-strategy-leaderboard') then
    perform cron.unschedule('refresh-strategy-leaderboard');
  end if;
  perform cron.schedule('refresh-strategy-leaderboard', '*/15 * * * *',
                        'select public.refresh_strategy_leaderboard();');
end;
$$;
-- Populate immediately so the cards aren't empty until the first scheduled run.
select public.refresh_strategy_leaderboard();
