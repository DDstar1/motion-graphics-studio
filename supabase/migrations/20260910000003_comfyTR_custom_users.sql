create table public."comfyTR_custom_users" (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '' check (length(full_name) <= 100),
  avatar_url text,
  auth_provider text not null default 'email',
  preferred_currency text not null default 'USD'
    check (preferred_currency in ('USD', 'NGN')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public."comfyTR_custom_users" enable row level security;

create policy "comfyTR_custom_users_read_own"
  on public."comfyTR_custom_users" for select to authenticated
  using (id = (select auth.uid()));

create policy "comfyTR_custom_users_update_own"
  on public."comfyTR_custom_users" for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

revoke all on public."comfyTR_custom_users" from public, anon, authenticated;
grant select on public."comfyTR_custom_users" to authenticated;
grant update (full_name, avatar_url, preferred_currency)
  on public."comfyTR_custom_users" to authenticated;

create or replace function public."comfyTR_sync_custom_user"()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public."comfyTR_custom_users" (
    id, email, full_name, avatar_url, auth_provider, created_at, updated_at
  ) values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture'),
    coalesce(new.raw_app_meta_data ->> 'provider', 'email'),
    coalesce(new.created_at, now()),
    now()
  )
  on conflict (id) do update set
    email = excluded.email,
    full_name = case
      when excluded.full_name = '' then public."comfyTR_custom_users".full_name
      else excluded.full_name
    end,
    avatar_url = coalesce(excluded.avatar_url, public."comfyTR_custom_users".avatar_url),
    auth_provider = excluded.auth_provider,
    updated_at = now();
  return new;
end
$$;

revoke all on function public."comfyTR_sync_custom_user"() from public;

create trigger "comfyTR_auth_user_profile_sync"
after insert or update of email, raw_user_meta_data, raw_app_meta_data
on auth.users
for each row execute function public."comfyTR_sync_custom_user"();

insert into public."comfyTR_custom_users" (
  id, email, full_name, avatar_url, auth_provider, created_at, updated_at
)
select
  id,
  coalesce(email, ''),
  coalesce(raw_user_meta_data ->> 'full_name', raw_user_meta_data ->> 'name', ''),
  coalesce(raw_user_meta_data ->> 'avatar_url', raw_user_meta_data ->> 'picture'),
  coalesce(raw_app_meta_data ->> 'provider', 'email'),
  coalesce(created_at, now()),
  now()
from auth.users
on conflict (id) do nothing;
