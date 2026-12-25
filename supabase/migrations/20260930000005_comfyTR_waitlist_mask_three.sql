-- The public launch queue masks emails like the referrals list: three
-- characters on each side of the local part (abh********iny@gmail.com), and
-- only the first character for local parts of six characters or fewer.
-- This database is shared: preserve quoted comfyTR_ identifiers.
create or replace function public."comfyTR_mask_email"(address text)
returns text language sql immutable strict set search_path = public as $$
  select public."comfyTR_mask_email_referral"(address)
$$;
