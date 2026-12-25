-- Market catalog: one row per DOWNLOADED market, synced from two sources —
-- global_markets.py (display metadata: name, source, market_type) joined
-- against what's actually on disk in cache_data/ (via data_pull_runner.
-- list_cache()). Rewritten by market_sync.py on every backend startup and
-- after every successful pull, so it never drifts from real cache state.
--
-- image_url is NOT touched by the resync (see market_sync.py) — it's
-- uploaded separately via Supabase Storage, same pattern as
-- trades_strategies.debunk_thumb_url, and must survive every resync.
create table if not exists trades_market_catalog (
  instrument   text primary key,          -- e.g. "EURUSD" — matches the cached master's filename prefix
  name         text,
  source       text,                      -- "dukascopy" | "yfinance" | ... — where a pull fetches this from
  market_type  text,                      -- "forex" | "commodity" | "crypto" | "index"
  image_url    text,                      -- Supabase Storage URL; set via admin upload, never by resync
  cached       boolean not null default false,
  date_start   text,                      -- first valid day in the cached master
  date_end     text,                      -- last valid day in the cached master
  size_mb      numeric,
  environment  text,                      -- "development" | "production" — which machine cached it
  updated_at   timestamptz not null default now()
);
alter table trades_market_catalog enable row level security;
-- Public read (market pickers, admin dashboards). No insert/update/delete
-- policy — writes go through the backend's service-role key only.
create policy "Anyone can read the market catalog"
  on trades_market_catalog for select using (true);
