begin;
-- Explicit user request: permanently remove these two old-result archives.
-- RESTRICT (default) prevents accidental deletion of dependent objects.
drop table backtest_archive.reports_before_risk_20260907;
drop table backtest_archive.leaderboard_before_risk_20260907;
commit;
