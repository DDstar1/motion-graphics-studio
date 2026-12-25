-- Account referral codes. Every ClipWeave account gets a shareable code; a new
-- account can record the code it arrived with once. Pricing counts referred
-- accounts server-side (see frontend/src/lib/server/waitlist-pricing.ts).
-- This database is shared: preserve quoted comfyTR_ identifiers.
begin;

alter table public."comfyTR_custom_users"
  add column if not exists referral_code text,
  add column if not exists referred_by uuid
    references public."comfyTR_custom_users"(id) on delete set null,
  add column if not exists referred_at timestamptz;

alter table public."comfyTR_custom_users"
  add constraint "comfyTR_custom_users_no_self_referral"
  check (referred_by is null or referred_by <> id);

create unique index if not exists "comfyTR_custom_users_referral_code_unique"
  on public."comfyTR_custom_users" (referral_code);
create index if not exists "comfyTR_custom_users_referred_by_idx"
  on public."comfyTR_custom_users" (referred_by)
  where referred_by is not null;

-- Eight lowercase hex characters: short enough to type, and retried on the
-- rare collision.
create or replace function public."comfyTR_new_referral_code"()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare candidate text;
begin
  loop
    candidate := substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    exit when not exists (
      select 1 from public."comfyTR_custom_users" where referral_code = candidate
    );
  end loop;
  return candidate;
end
$$;

revoke all on function public."comfyTR_new_referral_code"() from public, anon, authenticated;

create or replace function public."comfyTR_assign_referral_code"()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.referral_code is null then
    new.referral_code := public."comfyTR_new_referral_code"();
  end if;
  return new;
end
$$;

revoke all on function public."comfyTR_assign_referral_code"() from public, anon, authenticated;

create trigger "comfyTR_custom_users_referral_code"
before insert on public."comfyTR_custom_users"
for each row execute function public."comfyTR_assign_referral_code"();

update public."comfyTR_custom_users"
set referral_code = public."comfyTR_new_referral_code"()
where referral_code is null;

alter table public."comfyTR_custom_users"
  alter column referral_code set not null;

-- Records the signed-in account's referrer. Only accounts created in the last
-- seven days can claim, each account claims at most once, and nobody can refer
-- themselves. Returns 'claimed', 'already_claimed', 'too_old', 'invalid_code'
-- or 'own_code'.
create or replace function public."comfyTR_claim_referral"(submitted_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller public."comfyTR_custom_users";
  referrer_id uuid;
begin
  select * into caller from public."comfyTR_custom_users"
  where id = (select auth.uid()) for update;
  if caller.id is null then raise exception 'AUTH_REQUIRED'; end if;
  if caller.referred_by is not null then return 'already_claimed'; end if;
  if caller.created_at < now() - interval '7 days' then return 'too_old'; end if;

  select id into referrer_id from public."comfyTR_custom_users"
  where referral_code = lower(trim(coalesce(submitted_code, '')));
  if referrer_id is null then return 'invalid_code'; end if;
  if referrer_id = caller.id then return 'own_code'; end if;

  update public."comfyTR_custom_users"
  set referred_by = referrer_id, referred_at = now()
  where id = caller.id;
  return 'claimed';
end
$$;

revoke all on function public."comfyTR_claim_referral"(text) from public, anon;
grant execute on function public."comfyTR_claim_referral"(text) to authenticated;

-- The signed-in account's own code and how many accounts it has referred.
create or replace function public."comfyTR_my_referrals"()
returns table(referral_code text, referred_count bigint)
language sql
security definer
stable
set search_path = ''
as $$
  select u.referral_code,
    (select count(*) from public."comfyTR_custom_users" r where r.referred_by = u.id)
  from public."comfyTR_custom_users" u
  where u.id = (select auth.uid())
$$;

revoke all on function public."comfyTR_my_referrals"() from public, anon;
grant execute on function public."comfyTR_my_referrals"() to authenticated;

commit;
