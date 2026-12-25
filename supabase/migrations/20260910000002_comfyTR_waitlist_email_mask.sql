create or replace function public."comfyTR_mask_email"(address text)
returns text language sql immutable strict set search_path = public as $$
  with parts as (
    select split_part(address, '@', 1) as local_part,
      substring(address from position('@' in address) + 1) as domain_part
  )
  select case
    when length(local_part) >= 4 then
      left(local_part, 2) || repeat('*', greatest(length(local_part) - 4, 3)) || right(local_part, 2)
    when length(local_part) = 3 then left(local_part, 1) || '***' || right(local_part, 1)
    else left(local_part, 1) || '***'
  end || '@' || domain_part
  from parts
$$;

