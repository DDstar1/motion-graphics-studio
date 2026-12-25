-- Joining the waitlist now requires a ClipWeave account: the entry uses the
-- signed-in account's email, and anonymous joins are closed. Existing entries
-- are kept. This database is shared: preserve quoted comfyTR_ identifiers.
begin;

create or replace function public."comfyTR_join_waitlist_account"()
returns table(queue_position bigint, masked_email text, discount_percent integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  account public."comfyTR_custom_users";
  entry public."comfyTR_waitlist";
begin
  select * into account from public."comfyTR_custom_users" where id = (select auth.uid());
  if account.id is null or coalesce(trim(account.email), '') = '' then
    raise exception 'AUTH_REQUIRED';
  end if;
  insert into public."comfyTR_waitlist" (email, display_name)
  values (lower(trim(account.email)), left(trim(coalesce(account.full_name, '')), 100))
  on conflict (email) do update set display_name = case
    when excluded.display_name = '' then public."comfyTR_waitlist".display_name
    else excluded.display_name end
  returning * into entry;
  return query select entry.id, public."comfyTR_mask_email"(entry.email),
    case when entry.first_ten_discount then 20 else 0 end;
end $$;

revoke all on function public."comfyTR_join_waitlist_account"() from public, anon;
grant execute on function public."comfyTR_join_waitlist_account"() to authenticated;

-- The email-only join is no longer callable from the browser.
revoke execute on function public."comfyTR_join_waitlist"(text, text) from public, anon, authenticated;

commit;
