begin;
-- One-time, user-requested reset. Backups stay outside the public API schema.
create schema if not exists backtest_archive;
revoke all on schema backtest_archive from public,anon,authenticated;
create table backtest_archive.reports_before_risk_20260907 as select * from public.trades_strategy_reports where risk_profile_slug='legacy-unclassified';
create table backtest_archive.leaderboard_before_risk_20260907 as select * from public.trades_mql5_leaderboard where risk_profile_slug='legacy-unclassified';
delete from public.trades_mql5_leaderboard where risk_profile_slug='legacy-unclassified';
delete from public.trades_strategy_reports where risk_profile_slug='legacy-unclassified';
commit;
