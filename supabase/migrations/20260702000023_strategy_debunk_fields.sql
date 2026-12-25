-- Debunk fields: each strategy page can be anchored to the YouTube video it tests.
ALTER TABLE trades_strategies
  ADD COLUMN IF NOT EXISTS video_url    text,
  ADD COLUMN IF NOT EXISTS video_title  text,
  ADD COLUMN IF NOT EXISTS channel_name text,
  ADD COLUMN IF NOT EXISTS claim        text,
  ADD COLUMN IF NOT EXISTS verdict      text
    CHECK (verdict IN ('held_up', 'mixed', 'failed') OR verdict IS NULL);
-- Markets the strategy was tested on (e.g. {Crypto,Forex,Gold}) — shown as tags on cards.
ALTER TABLE trades_strategies ADD COLUMN IF NOT EXISTS markets text[];
