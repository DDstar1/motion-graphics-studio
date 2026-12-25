-- Tracks the ONE "living" Telegram message per subscription — the block gets
-- deleted and resent (not edited) on every new signal for that config, which
-- both refreshes its content AND moves it to the bottom of the chat, so the
-- most recently active strategy naturally surfaces to where it's easiest to
-- find. See signal_runner.py's _fan_out / _build_block.
alter table trades_signal_subscriptions
  add column if not exists telegram_message_id bigint;
