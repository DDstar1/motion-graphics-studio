-- Referral list emails show three characters on each side of the local part
-- (chi****ari@gmail.com). Local parts of six characters or fewer show only the
-- first character, so a short address is never shown in full.
-- This database is shared: preserve quoted comfyTR_ identifiers.
begin;

create or replace function public."comfyTR_mask_email_referral"(address text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when position('@' in address) = 0 then '***'
    when length(split_part(address, '@', 1)) > 6 then
      left(split_part(address, '@', 1), 3)
      || repeat('*', length(split_part(address, '@', 1)) - 6)
      || right(split_part(address, '@', 1), 3)
      || '@' || split_part(address, '@', 2)
    else
      left(split_part(address, '@', 1), 1)
      || repeat('*', greatest(length(split_part(address, '@', 1)) - 1, 1))
      || '@' || split_part(address, '@', 2)
  end
$$;

revoke all on function public."comfyTR_mask_email_referral"(text) from public, anon, authenticated;

create or replace function public."comfyTR_my_referred_accounts"()
returns table(first_name text, masked_email text, joined_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  select nullif(split_part(trim(r.full_name), ' ', 1), ''),
    public."comfyTR_mask_email_referral"(r.email),
    coalesce(r.referred_at, r.created_at)
  from public."comfyTR_custom_users" r
  where r.referred_by = (select auth.uid())
  order by coalesce(r.referred_at, r.created_at) desc
$$;

commit;
