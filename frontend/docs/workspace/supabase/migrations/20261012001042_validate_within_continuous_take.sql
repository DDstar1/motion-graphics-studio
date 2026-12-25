-- Validation follows the same cut boundaries as application workflow assembly.
create or replace function public."comfyTR_guard_validated_clip"()
returns trigger language plpgsql set search_path=public as $$
begin
 if current_setting('comfytr.applying_director_job',true) is distinct from 'on'
 and row(new.description,new.pending_description,new.requested_change,new.reference_ids,new.technical_prompt,new.continues_previous,new.duration)
 is distinct from row(old.description,old.pending_description,old.requested_change,old.reference_ids,old.technical_prompt,old.continues_previous,old.duration)
 and exists(select 1 from public."comfyTR_director_jobs" where project_id=new.project_id and status in ('queued','running')) then
  raise exception 'A prompt update is already running for this project.';
 end if;
 if new.status='validated' and old.status<>'validated' then
  if new.video_url is null or new.continuity_stale or new.pending_description is not null or new.requested_change is not null then raise exception 'Clip is not ready for validation'; end if;
  -- A cut starts a new take; only preceding clips since the most recent cut
  -- contribute motion context and must be validated.
  if new.continues_previous is distinct from false and exists (
    select 1 from public."comfyTR_clips" prior
    where prior.project_id = new.project_id and prior.owner_id = new.owner_id
      and prior.position < new.position and prior.status <> 'validated'
      and prior.position >= coalesce((
        select max(boundary.position) from public."comfyTR_clips" boundary
        where boundary.project_id = new.project_id and boundary.owner_id = new.owner_id
          and boundary.position < new.position and boundary.continues_previous = false
      ), 0)
  ) then raise exception 'Earlier clips in this take must be validated first'; end if;
 end if;
 new.updated_at:=now();
 return new;
end $$;
