alter table public.trades_strategies
  add column if not exists multi_timeframe boolean not null default false;

update public.trades_strategies
set timeframe = case
  when upper(replace(timeframe, ' ', '')) in ('15M', 'M15') then 'M15'
  when upper(replace(timeframe, ' ', '')) in ('1H', 'H1', '60M') then 'H1'
  when upper(replace(replace(timeframe, ' ', ''), '-', '')) = 'MULTITIMEFRAME' then 'Multi-Timeframe'
  else timeframe
end;

alter table public.trades_strategy_reports drop constraint if exists trades_strategy_reports_timeframe_check;
alter table public.trades_strategy_reports add constraint trades_strategy_reports_timeframe_check check (timeframe in ('M15', 'H1'));
alter table public.trades_mql5_leaderboard drop constraint if exists trades_mql5_leaderboard_timeframe_check;
alter table public.trades_mql5_leaderboard add constraint trades_mql5_leaderboard_timeframe_check check (timeframe in ('M15', 'H1'));

comment on column public.trades_strategies.multi_timeframe is
  'True only when the EA internally combines multiple chart periods; MT5 report execution still uses M15 or H1.';
