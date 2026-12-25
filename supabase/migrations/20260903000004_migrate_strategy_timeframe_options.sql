alter table public.trades_strategies
  add column if not exists timeframes text[] not null default array['M15','H1']::text[];

update public.trades_strategies set timeframe='M15', timeframes=array['M15','H1'] where slug in ('ema20_high_low_breakout','daily_range_breakout','supertrend_zen_bias');
update public.trades_strategies set timeframe='M15', timeframes=array['M15'] where slug in ('four_hour_range_scalp','first_candle_scalp','ict_silver_bullet','london_breakout');
update public.trades_strategies set timeframe='H1', timeframes=array['H1'] where slug in ('ema50_pullback','double_seven','macd_anti_pattern','structure_supply_demand');
update public.trades_strategies set timeframe='M15', timeframes=array['M15'] where slug in ('liquidity-sweep-ob-fvg','liquidity_sweep_ob_fvg');
update public.trades_strategies set timeframe='Multi-Timeframe', timeframes=array['M15','H1','Multi-Timeframe'], multi_timeframe=true where slug in ('mtf_choch_liquidity','smc_bos_poi');

alter table public.trades_strategies drop constraint if exists trades_strategies_timeframe_options_check;
alter table public.trades_strategies add constraint trades_strategies_timeframe_options_check
  check (timeframes <@ array['M15','H1','Multi-Timeframe']::text[] and cardinality(timeframes) > 0);
alter table public.trades_strategies drop constraint if exists trades_strategies_multi_timeframe_options_check;
alter table public.trades_strategies add constraint trades_strategies_multi_timeframe_options_check
  check ((multi_timeframe and timeframes @> array['M15','H1','Multi-Timeframe']::text[]) or
         (not multi_timeframe and not (timeframes @> array['Multi-Timeframe']::text[])));

comment on column public.trades_strategies.timeframes is
  'Allowed product timeframe labels. Standard strategies use M15/H1 only; genuine MTF strategies also include Multi-Timeframe.';
