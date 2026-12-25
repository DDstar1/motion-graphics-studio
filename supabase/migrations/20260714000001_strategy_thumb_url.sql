-- Stores the public URL of the debunk video thumbnail for each strategy.
-- Uploaded via admin panel to the strategy-assets Supabase Storage bucket.
ALTER TABLE trades_strategies
  ADD COLUMN IF NOT EXISTS debunk_thumb_url text;
-- Storage bucket for strategy assets (thumbnails, etc.)
INSERT INTO storage.buckets (id, name, public)
VALUES ('strategy-assets', 'strategy-assets', true)
ON CONFLICT (id) DO NOTHING;
-- Public read (thumbnails are public).
CREATE POLICY "strategy-assets public read"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'strategy-assets');
-- Upload + overwrite (upsert needs both INSERT and UPDATE). The admin page is
-- gated at /admin/layout.tsx; these policies keep uploads scoped to this bucket.
CREATE POLICY "strategy-assets anon insert"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'strategy-assets');
CREATE POLICY "strategy-assets anon update"
  ON storage.objects FOR UPDATE
  USING (bucket_id = 'strategy-assets')
  WITH CHECK (bucket_id = 'strategy-assets');
