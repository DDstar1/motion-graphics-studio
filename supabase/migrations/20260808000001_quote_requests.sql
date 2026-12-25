-- FensterMeister24 door configurator: quote-request capture. Unrelated to this
-- project's existing trading-strategy schema; lives in the same Supabase project
-- purely for infra convenience.
create table quote_requests (
  id text primary key,
  type_code text not null,
  title text not null,
  material text not null,
  configuration jsonb not null,
  total_eur numeric,
  width_mm integer,
  height_mm integer,
  contact_name text,
  contact_phone text,
  created_at timestamptz not null default now()
);
-- RLS enabled with NO public policies: only the service-role key (used server-side
-- only, in Route Handlers/Server Components, never sent to the browser) can read or
-- write this table. There's deliberately no anon/public policy, so there's no way to
-- enumerate or list rows even if the anon key leaked - lookups only ever happen
-- through our own server code, which always filters by one known id.
alter table quote_requests enable row level security;
