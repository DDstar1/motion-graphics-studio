-- Keep compact card-chart data derived from the report table's full equity curve.

alter table public.trades_strategy_reports
  add column if not exists equity_curve jsonb not null default '[]'::jsonb,
  add column if not exists equity_preview jsonb not null default '[]'::jsonb;

alter table public.trades_strategy_reports
  drop constraint if exists trades_strategy_reports_equity_curve_array_check,
  drop constraint if exists trades_strategy_reports_equity_preview_array_check;

alter table public.trades_strategy_reports
  add constraint trades_strategy_reports_equity_curve_array_check
    check (jsonb_typeof(equity_curve) = 'array'),
  add constraint trades_strategy_reports_equity_preview_array_check
    check (jsonb_typeof(equity_preview) = 'array');

create or replace function public.trades_compact_equity_curve(curve jsonb, max_points integer default 48)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  point_count integer;
  slot integer;
  point_index integer;
  previous_index integer := -1;
  compact jsonb := '[]'::jsonb;
begin
  if curve is null or jsonb_typeof(curve) <> 'array' or max_points < 2 then
    return '[]'::jsonb;
  end if;
  point_count := jsonb_array_length(curve);
  if point_count <= max_points then
    return curve;
  end if;
  for slot in 0..max_points - 1 loop
    point_index := round(slot * (point_count - 1)::numeric / (max_points - 1));
    if point_index <> previous_index then
      compact := compact || jsonb_build_array(curve -> point_index);
      previous_index := point_index;
    end if;
  end loop;
  return compact;
end;
$$;

create or replace function public.trades_refresh_equity_preview()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.equity_preview := public.trades_compact_equity_curve(new.equity_curve, 48);
  return new;
end;
$$;

drop trigger if exists trades_strategy_reports_equity_preview_trigger on public.trades_strategy_reports;
create trigger trades_strategy_reports_equity_preview_trigger
before insert or update of equity_curve on public.trades_strategy_reports
for each row execute function public.trades_refresh_equity_preview();

-- Strategy cards subscribe to this table and refresh when a report or its curve changes.
do $$
begin
  alter publication supabase_realtime add table public.trades_strategy_reports;
exception
  when duplicate_object then null;
end;
$$;

comment on column public.trades_strategy_reports.equity_curve is
  'Full balance curve from the canonical cleaned MT5 report; source for automatic previews.';
comment on column public.trades_strategy_reports.equity_preview is
  'At most 48 evenly sampled equity points, maintained automatically by a database trigger.';
comment on function public.trades_compact_equity_curve(jsonb, integer) is
  'Deterministically downsamples an equity curve while retaining its first and last points.';
