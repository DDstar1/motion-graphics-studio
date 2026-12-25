-- Rename the strategy-oriented Storage namespace to the trades-oriented namespace.
-- Objects are copied and byte-verified by the operational migration before the old
-- buckets are removed; this migration owns bucket definitions, policies, and URLs.

insert into storage.buckets (id, name, public)
values
  ('trades-sources', 'trades-sources', false),
  ('trades-reports', 'trades-reports', false),
  ('trades-downloads', 'trades-downloads', false),
  ('trades-assets', 'trades-assets', true)
on conflict (id) do update
set name = excluded.name,
    public = excluded.public;

drop policy if exists "strategy-assets public read" on storage.objects;
drop policy if exists "strategy-assets anon insert" on storage.objects;
drop policy if exists "strategy-assets anon update" on storage.objects;
drop policy if exists "trades-assets public read" on storage.objects;
drop policy if exists "trades-assets anon insert" on storage.objects;
drop policy if exists "trades-assets anon update" on storage.objects;

create policy "trades-assets public read"
  on storage.objects for select
  using (bucket_id = 'trades-assets');

create policy "trades-assets anon insert"
  on storage.objects for insert
  with check (bucket_id = 'trades-assets');

create policy "trades-assets anon update"
  on storage.objects for update
  using (bucket_id = 'trades-assets')
  with check (bucket_id = 'trades-assets');

update public.trades_strategies
set debunk_thumb_url = replace(
  debunk_thumb_url,
  '/storage/v1/object/public/strategy-assets/',
  '/storage/v1/object/public/trades-assets/'
)
where debunk_thumb_url like '%/storage/v1/object/public/strategy-assets/%';

-- Legacy buckets are deliberately retained. Supabase requires bucket deletion
-- through the Storage API, and keeping empty legacy buckets is harmless.
