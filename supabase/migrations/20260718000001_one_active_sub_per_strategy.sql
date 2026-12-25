-- Guard: a user may hold only ONE ACTIVE subscription per strategy.
-- Subscribing to a different settings instance of the same strategy requires
-- deactivating the current one (the UI offers a one-click "switch").
--
-- Partial index: inactive rows don't count, so switching preserves history
-- and re-activating an old config later is still possible.

-- Deactivate all but the newest active sub per (user, strategy) so the index
-- can build on databases that already hold duplicates.
update trades_signal_subscriptions s
set is_active = false
where s.is_active
  and s.id not in (
    select distinct on (user_id, strategy_slug) id
    from trades_signal_subscriptions
    where is_active
    order by user_id, strategy_slug, created_at desc
  );
create unique index if not exists idx_one_active_sub_per_strategy
  on trades_signal_subscriptions (user_id, strategy_slug)
  where is_active;
-- Signal outcome resolution (win = TP touched first, loss = SL touched first).
-- Written by the backend resolver with the service-role key.
alter table trades_signals
  add column if not exists outcome     text check (outcome in ('win', 'loss')),
  add column if not exists resolved_at timestamptz;
create index if not exists idx_signals_unresolved
  on trades_signals (created_at)
  where outcome is null;
