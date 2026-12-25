-- Preserve MT5's reported data quality and support 4m + 2m screening matrices.

alter table public.trades_strategy_reports
  add column if not exists history_quality_percent numeric(6, 3),
  add column if not exists history_quality_label text;

alter table public.trades_strategy_reports
  drop constraint if exists trades_strategy_reports_history_quality_check;

alter table public.trades_strategy_reports
  add constraint trades_strategy_reports_history_quality_check
  check (
    history_quality_percent is null
    or history_quality_percent between 0 and 100
  );

comment on column public.trades_strategy_reports.history_quality_percent is
  'Numeric history-quality percentage reported by MetaTrader 5. Informational only; reports are not rejected based on this value.';

comment on column public.trades_strategy_reports.history_quality_label is
  'Original MetaTrader 5 History Quality label, for example 100% real ticks.';

alter table public.trades_mql5_leaderboard
  add column if not exists return_4m numeric(12, 4),
  add column if not exists total_trades_4m integer,
  add column if not exists report_4m_path text;

alter table public.trades_mql5_leaderboard
  drop constraint if exists trades_mql5_leaderboard_trades_4m_check,
  drop constraint if exists trades_mql5_leaderboard_profitable_periods_check,
  drop constraint if exists trades_mql5_leaderboard_reports_check;

alter table public.trades_mql5_leaderboard
  add constraint trades_mql5_leaderboard_trades_4m_check
    check (total_trades_4m is null or total_trades_4m >= 0),
  add constraint trades_mql5_leaderboard_profitable_periods_check
    check (profitable_periods between 0 and 4),
  add constraint trades_mql5_leaderboard_reports_check
    check (reports_available between 0 and 4);

comment on column public.trades_mql5_leaderboard.return_4m is
  'Return from the 4-month primary screening report when that period is configured.';

comment on column public.trades_mql5_leaderboard.total_trades_4m is
  'Trade count from the 4-month primary screening report when that period is configured.';

comment on column public.trades_mql5_leaderboard.report_4m_path is
  'Storage path for the 4-month primary screening report.';
