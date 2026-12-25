begin;
alter table public.trades_strategy_reports add column trade_history jsonb;
comment on column public.trades_strategy_reports.trade_history is 'Full MT5 deal ledger in broker server time; derived windows use realized balance, not mark-to-market equity.';
notify pgrst, 'reload schema';
commit;
