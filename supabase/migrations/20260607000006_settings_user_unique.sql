-- Add user who created the settings row
alter table trades_strategy_settings
  add column if not exists user_id uuid references trades_custom_users(id) on delete set null;
-- Drop old global dedup index
drop index if exists idx_strategy_settings_dedup;
-- New unique constraint: one row per (user, strategy, settings combo)
create unique index idx_strategy_settings_dedup
  on trades_strategy_settings (user_id, strategy_slug, (settings::text));
