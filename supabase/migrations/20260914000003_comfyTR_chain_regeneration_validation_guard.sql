-- Restore the original ordered validation guard after the regeneration exception.
begin;
create or replace function public."comfyTR_guard_validated_clip"()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'validated' and new is distinct from old
     and current_setting('comfytr.allow_chain_regeneration', true) is distinct from 'on' then
    raise exception 'Validated clips are immutable';
  end if;
  if new.status = 'validated' and old.status <> 'validated' then
    if new.video_url is null or new.continuity_stale or new.pending_description is not null or new.requested_change is not null then
      raise exception 'Clip is not ready for validation';
    end if;
    if exists (
      select 1 from public."comfyTR_clips" prior where prior.project_id = new.project_id
        and prior.position < new.position and prior.status <> 'validated'
    ) then
      raise exception 'Earlier clips must be validated first';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
commit;
