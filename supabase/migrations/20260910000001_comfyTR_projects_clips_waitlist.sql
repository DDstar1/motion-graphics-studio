-- Durable ComfyTR projects, clip revisions, and the public launch waitlist.
-- This database is shared: preserve quoted comfyTR_ identifiers.
begin;

alter table public."comfyTR_projects"
  add column story text not null default '',
  add column ratio text not null default '16:9' check (ratio in ('16:9', '9:16', '1:1')),
  add column style text not null default 'Cinematic',
  add column image_url text not null default '',
  add column updated_at timestamptz not null default now();

create table public."comfyTR_clips" (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  owner_id uuid not null default auth.uid() references auth.users(id),
  position integer not null check (position >= 0),
  title text not null check (length(trim(title)) between 1 and 200),
  description text not null default '',
  duration integer not null default 6 check (duration between 1 and 30),
  reference_ids uuid[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'ready', 'validated')),
  image_url text not null default '',
  video_url text,
  requested_change text,
  pending_description text,
  technical_prompt text,
  mode text check (mode is null or mode in ('T2VA', 'Ref2VA')),
  end_state text,
  continuity_stale boolean not null default false,
  revision integer not null default 0 check (revision >= 0),
  response_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, position),
  unique (id, owner_id),
  foreign key (project_id, owner_id)
    references public."comfyTR_projects" (id, owner_id) on delete cascade
);

create table public."comfyTR_clip_prompt_versions" (
  id bigint generated always as identity primary key,
  clip_id uuid not null,
  owner_id uuid not null default auth.uid() references auth.users(id),
  version integer not null check (version >= 1),
  description text not null,
  technical_prompt text not null,
  reference_ids uuid[] not null default '{}',
  duration integer not null check (duration between 1 and 30),
  end_state text,
  response_id text,
  created_at timestamptz not null default now(),
  unique (clip_id, version),
  foreign key (clip_id, owner_id)
    references public."comfyTR_clips" (id, owner_id) on delete cascade
);

create table public."comfyTR_waitlist" (
  id bigint generated always as identity primary key,
  email text not null,
  display_name text not null default '',
  joined_at timestamptz not null default now(),
  first_ten_discount boolean generated always as (id <= 10) stored,
  check (email = lower(trim(email))),
  check (email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  check (length(email) <= 320),
  check (length(display_name) <= 100)
);
create unique index "comfyTR_waitlist_email_unique"
  on public."comfyTR_waitlist" (email);

create index "comfyTR_clips_project_position_idx"
  on public."comfyTR_clips" (project_id, position);
create index "comfyTR_clips_owner_idx" on public."comfyTR_clips" (owner_id);
create index "comfyTR_prompt_versions_clip_idx"
  on public."comfyTR_clip_prompt_versions" (clip_id, version);

create or replace function public."comfyTR_guard_validated_clip"()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'validated' and new is distinct from old then
    raise exception 'Validated clips are immutable';
  end if;
  if new.status = 'validated' and old.status <> 'validated' then
    if new.video_url is null or new.continuity_stale or
       new.pending_description is not null or new.requested_change is not null then
      raise exception 'Clip is not ready for validation';
    end if;
    if exists (
      select 1 from public."comfyTR_clips" prior
      where prior.project_id = new.project_id
        and prior.position < new.position
        and prior.status <> 'validated'
    ) then
      raise exception 'Earlier clips must be validated first';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger "comfyTR_guard_validated_clip_trigger"
before update on public."comfyTR_clips"
for each row execute function public."comfyTR_guard_validated_clip"();

create or replace function public."comfyTR_mask_email"(address text)
returns text language sql immutable strict set search_path = public as $$
  select left(split_part(address, '@', 1), 1) ||
    repeat('*', greatest(length(split_part(address, '@', 1)) - 1, 3)) || '@' ||
    left(split_part(address, '@', 2), 1) || '***.' ||
    split_part(split_part(address, '@', 2), '.', -1)
$$;

create or replace function public."comfyTR_join_waitlist"(
  submitted_email text,
  submitted_name text default ''
) returns table(queue_position bigint, masked_email text, discount_percent integer)
language plpgsql security definer set search_path = public as $$
declare entry public."comfyTR_waitlist";
begin
  insert into public."comfyTR_waitlist" (email, display_name)
  values (lower(trim(submitted_email)), left(trim(coalesce(submitted_name, '')), 100))
  on conflict (email) do update set display_name = case
    when excluded.display_name = '' then public."comfyTR_waitlist".display_name
    else excluded.display_name end
  returning * into entry;
  return query select entry.id, public."comfyTR_mask_email"(entry.email),
    case when entry.first_ten_discount then 20 else 0 end;
end $$;

create or replace function public."comfyTR_public_waitlist"()
returns table(queue_position bigint, masked_email text, joined_at timestamptz, discount_percent integer)
language sql security definer stable set search_path = public as $$
  select id, public."comfyTR_mask_email"(email), joined_at,
    case when first_ten_discount then 20 else 0 end
  from public."comfyTR_waitlist" order by id
$$;

alter table public."comfyTR_clips" enable row level security;
alter table public."comfyTR_clip_prompt_versions" enable row level security;
alter table public."comfyTR_waitlist" enable row level security;

create policy "comfyTR_clips_owner" on public."comfyTR_clips"
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy "comfyTR_prompt_versions_owner" on public."comfyTR_clip_prompt_versions"
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

revoke all on public."comfyTR_clips", public."comfyTR_clip_prompt_versions",
  public."comfyTR_waitlist" from public, anon, authenticated;
grant select, insert, delete on public."comfyTR_clips" to authenticated;
grant update (title, description, duration, reference_ids, status, image_url,
  video_url, requested_change, pending_description, technical_prompt, mode,
  end_state, continuity_stale, revision, response_id, position)
  on public."comfyTR_clips" to authenticated;
grant select, insert on public."comfyTR_clip_prompt_versions" to authenticated;
grant update (story, ratio, style, image_url, updated_at)
  on public."comfyTR_projects" to authenticated;
grant usage, select on sequence public."comfyTR_clip_prompt_versions_id_seq" to authenticated;
grant execute on function public."comfyTR_join_waitlist"(text, text) to anon, authenticated;
grant execute on function public."comfyTR_public_waitlist"() to anon, authenticated;
grant all on public."comfyTR_clips", public."comfyTR_clip_prompt_versions",
  public."comfyTR_waitlist" to service_role;
grant usage, select on all sequences in schema public to service_role;

commit;
