-- Free motion graphics render claims (3 per user)
create table if not exists "comfyTR_free_motion_claims" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  project_id uuid not null,
  claimed_at timestamptz not null default now()
);
create index if not exists idx_free_motion_claims_owner on "comfyTR_free_motion_claims" (owner_id);

alter table "comfyTR_free_motion_claims" enable row level security;
create policy "Users read own motion claims" on "comfyTR_free_motion_claims"
  for select using (auth.uid() = owner_id);

-- Wallet deduction RPC (atomic decrement)
create or replace function "comfyTR_deduct_wallet"(owner_uuid uuid, amount_cents int)
returns void language plpgsql security definer as $$
begin
  update "comfyTR_wallets"
    set balance_cents = balance_cents - amount_cents,
        updated_at = now()
    where owner_id = owner_uuid
      and balance_cents - reserved_cents >= amount_cents;
  if not found then
    raise exception 'INSUFFICIENT_FUNDS';
  end if;
end;
$$;
