-- Restore the platform admin's existing generation billing exemption for
-- account-isolated GPUs. Called only by the service-only, SECURITY DEFINER
-- rental functions; this function remains SECURITY INVOKER and not public.
create or replace function public."comfyTR_rental_wallet"(rental_uuid uuid, requested_hold bigint, charge numeric)
returns bigint language plpgsql security invoker set search_path=public,pg_temp as $$
declare r "comfyTR_gpu_rentals"; cost bigint; available bigint; difference bigint;
begin
 select * into strict r from "comfyTR_gpu_rentals" where id=rental_uuid for update;
 if requested_hold<0 or charge<0 then raise exception 'Invalid rental accounting'; end if;
 if exists(select 1 from auth.users u where u.id=r.owner_id
   and lower(u.email)='abhuluimendestiny@gmail.com'
   and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)) then
  insert into "comfyTR_wallets"(owner_id) values(r.owner_id) on conflict do nothing;
  perform 1 from "comfyTR_wallets" where owner_id=r.owner_id for update;
  if r.hold_cents>0 then
   update "comfyTR_wallets" set balance_cents=balance_cents+r.hold_cents,
    reserved_cents=reserved_cents-r.hold_cents,updated_at=now()
    where owner_id=r.owner_id and reserved_cents>=r.hold_cents;
   if not found then raise exception 'Rental reservation could not be reconciled.'; end if;
   insert into "comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,description)
    values(r.owner_id,'render_settlement',r.hold_cents,-r.hold_cents,'Released GPU hold: admin generation is exempt');
  end if;
  update "comfyTR_gpu_rentals" set hold_cents=0,rounding_credit=0 where id=r.id;
  return 0;
 end if;
 -- Customer accounting is unchanged. Carry sub-cent overpayment between phases.
 charge:=least(charge,r.hold_cents);
 cost:=greatest(0,ceil(charge-r.rounding_credit));
 difference:=r.hold_cents-cost-requested_hold;
 insert into "comfyTR_wallets"(owner_id) values(r.owner_id) on conflict do nothing;
 select balance_cents into available from "comfyTR_wallets" where owner_id=r.owner_id for update;
 if available+difference<0 then raise exception 'INSUFFICIENT_FUNDS:%',-(available+difference); end if;
 update "comfyTR_wallets" set balance_cents=balance_cents+difference,reserved_cents=reserved_cents+requested_hold-r.hold_cents,updated_at=now() where owner_id=r.owner_id;
 update "comfyTR_gpu_rentals" set hold_cents=requested_hold,rounding_credit=r.rounding_credit+cost-charge where id=r.id;
 if difference<>0 or cost>0 then
  insert into "comfyTR_wallet_ledger"(owner_id,kind,available_delta_cents,reserved_delta_cents,description)
   values(r.owner_id,case when requested_hold>r.hold_cents then 'render_reserve' else 'render_settlement' end,
    difference,requested_hold-r.hold_cents,'Dedicated GPU '||r.id||': '||cost||' cents charged');
 end if;
 return cost;
end $$;
revoke all on function public."comfyTR_rental_wallet"(uuid,bigint,numeric) from public,anon,authenticated,service_role;
