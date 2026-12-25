-- Storage bucket for market logos (uploaded by hand, one per instrument),
-- referenced by trades_market_catalog.image_url. Same shape as the existing
-- strategy-assets bucket.
INSERT INTO storage.buckets (id, name, public)
VALUES ('trade-market-logos', 'trade-market-logos', true)
ON CONFLICT (id) DO NOTHING;
-- Public read (logos are public).
CREATE POLICY "trade-market-logos public read"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'trade-market-logos');
-- Upload + overwrite (upsert needs both INSERT and UPDATE). No dedicated
-- admin UI for this yet — scoped to this bucket regardless of where the
-- upload comes from, same as strategy-assets.
CREATE POLICY "trade-market-logos anon insert"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'trade-market-logos');
CREATE POLICY "trade-market-logos anon update"
  ON storage.objects FOR UPDATE
  USING (bucket_id = 'trade-market-logos')
  WITH CHECK (bucket_id = 'trade-market-logos');
