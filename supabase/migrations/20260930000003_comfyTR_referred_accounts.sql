-- The accounts the signed-in account referred, for the /referrals page. Only a
-- first name and a masked email are returned: referred people did not agree to
-- share their full email with whoever invited them.
-- This database is shared: preserve quoted comfyTR_ identifiers.
begin;

create or replace function public."comfyTR_my_referred_accounts"()
returns table(first_name text, masked_email text, joined_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  select nullif(split_part(trim(r.full_name), ' ', 1), ''),
    public."comfyTR_mask_email"(r.email),
    coalesce(r.referred_at, r.created_at)
  from public."comfyTR_custom_users" r
  where r.referred_by = (select auth.uid())
  order by coalesce(r.referred_at, r.created_at) desc
$$;

revoke all on function public."comfyTR_my_referred_accounts"() from public, anon;
grant execute on function public."comfyTR_my_referred_accounts"() to authenticated;

commit;
