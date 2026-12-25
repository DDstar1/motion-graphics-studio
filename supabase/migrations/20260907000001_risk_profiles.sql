begin;
create table public.trades_risk_profiles (
  slug text primary key,
  description text not null,
  parameters jsonb not null,
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index trades_one_active_risk on public.trades_risk_profiles (is_active) where is_active;
alter table public.trades_risk_profiles enable row level security;
create policy risk_profiles_read on public.trades_risk_profiles for select to anon, authenticated using (true);
grant select on public.trades_risk_profiles to anon, authenticated;
grant all on public.trades_risk_profiles to service_role;
insert into public.trades_risk_profiles values
 ('legacy-unclassified','Previous results; historical risk settings not reliably classified.','{}',false,now()),
 ('equity-5pct-min-3usd','Target max(3 USD, 5% of current equity), no cash ceiling. Round volume down to broker step, skip if minimum volume exceeds budget or margin is insufficient. USD/USC conversion supported. Actual loss can exceed target on gaps.', '{"equity_percent":5,"floor_usd":3,"rounding":"down","cash_cap":null}',true,now());
alter table public.trades_strategy_reports add column risk_profile_slug text references public.trades_risk_profiles(slug) on delete restrict;
alter table public.trades_mql5_leaderboard add column risk_profile_slug text references public.trades_risk_profiles(slug) on delete restrict;
update public.trades_strategy_reports set risk_profile_slug='legacy-unclassified';
update public.trades_mql5_leaderboard set risk_profile_slug='legacy-unclassified';
alter table public.trades_strategy_reports alter column risk_profile_slug set not null;
alter table public.trades_mql5_leaderboard alter column risk_profile_slug set not null;
alter table public.trades_strategy_reports drop constraint trades_strategy_reports_identity_key;
alter table public.trades_strategy_reports add constraint trades_strategy_reports_identity_key unique(strategy_slug,symbol,timeframe,start_date,end_date,risk_profile_slug);
alter table public.trades_mql5_leaderboard drop constraint trades_mql5_leaderboard_identity_key;
alter table public.trades_mql5_leaderboard add constraint trades_mql5_leaderboard_identity_key unique(strategy_slug,symbol,timeframe,risk_profile_slug);
-- Rule definitions are immutable once referenced. Use a new slug for a new rule.
create function public.protect_risk_definition() returns trigger language plpgsql set search_path=public as $$
begin
 if (new.slug,new.description,new.parameters) is distinct from (old.slug,old.description,old.parameters)
 and exists(select 1 from trades_strategy_reports where risk_profile_slug=old.slug) then
 raise exception 'Risk profile is used by reports; create a new slug';
 end if;
 return new;
end $$;
create trigger risk_definition_immutable before update on public.trades_risk_profiles for each row execute function public.protect_risk_definition();
notify pgrst,'reload schema';
commit;
