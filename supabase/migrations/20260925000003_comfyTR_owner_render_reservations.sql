-- Service-role twins of comfyTR_reserve_render and comfyTR_release_render that
-- take the account explicitly instead of reading auth.uid(). The server needs
-- them to submit full-story clips after the customer has closed the page.
-- Behaviour is otherwise identical to the originals.
begin;

create or replace function public."comfyTR_reserve_render_for_owner"(owner_uuid uuid, job_uuid uuid, reserve_amount bigint)
returns public."comfyTR_wallets" language plpgsql security definer set search_path=public as $$
declare wallet public."comfyTR_wallets"; job public."comfyTR_render_jobs";
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  if reserve_amount < 1 then raise exception 'Invalid render reservation'; end if;
  select * into job from public."comfyTR_render_jobs" where id=job_uuid and owner_id=owner_uuid for update;
  if not found or job.status <> 'submitting' then raise exception 'Render job is not reservable'; end if;
  insert into public."comfyTR_wallets"(owner_id) values(owner_uuid) on conflict do nothing;
  select * into wallet from public."comfyTR_wallets" where owner_id=owner_uuid for update;
  if wallet.balance_cents < reserve_amount then raise exception 'INSUFFICIENT_FUNDS'; end if;
  update public."comfyTR_wallets" set balance_cents=balance_cents-reserve_amount,
    reserved_cents=reserved_cents+reserve_amount, updated_at=now() where owner_id=owner_uuid returning * into wallet;
  update public."comfyTR_render_jobs" set reservation_cents=reserve_amount where id=job_uuid;
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,render_job_id,description)
    values(owner_uuid,'render_reserve',-reserve_amount,reserve_amount,job_uuid,'Reserved for video generation');
  return wallet;
end $$;

create or replace function public."comfyTR_release_render_for_owner"(owner_uuid uuid, job_uuid uuid)
returns public."comfyTR_wallets" language plpgsql security definer set search_path=public as $$
declare wallet public."comfyTR_wallets"; job public."comfyTR_render_jobs";
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  select * into job from public."comfyTR_render_jobs" where id=job_uuid and owner_id=owner_uuid for update;
  if not found then raise exception 'Render job not found'; end if;
  if job.reservation_cents=0 or job.charged_cents is not null then
    select * into wallet from public."comfyTR_wallets" where owner_id=owner_uuid; return wallet;
  end if;
  update public."comfyTR_wallets" set balance_cents=balance_cents+job.reservation_cents,
    reserved_cents=reserved_cents-job.reservation_cents, updated_at=now() where owner_id=owner_uuid returning * into wallet;
  update public."comfyTR_render_jobs" set charged_cents=0 where id=job_uuid;
  insert into public."comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,render_job_id,description)
    values(owner_uuid,'render_refund',job.reservation_cents,-job.reservation_cents,job_uuid,'Released failed render reservation') on conflict do nothing;
  return wallet;
end $$;

revoke all on function public."comfyTR_reserve_render_for_owner"(uuid,uuid,bigint) from public, anon, authenticated;
revoke all on function public."comfyTR_release_render_for_owner"(uuid,uuid) from public, anon, authenticated;
grant execute on function public."comfyTR_reserve_render_for_owner"(uuid,uuid,bigint) to service_role;
grant execute on function public."comfyTR_release_render_for_owner"(uuid,uuid) to service_role;

commit;
