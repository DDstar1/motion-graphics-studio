-- Generation quality belongs to the clip that is rendered. A continued chain
-- shares its first clip's quality so its motion context is always compatible.
begin;

alter table public."comfyTR_clips"
  add column if not exists quality text not null default 'draft'
    check (quality in ('draft', 'standard', 'high'));

-- Preserve existing projects' appearance by using their previous project-level
-- setting for every existing clip. New writes use the clip-level column only.
update public."comfyTR_clips" clips
set quality = coalesce(projects.quality, 'draft')
from public."comfyTR_projects" projects
where clips.project_id = projects.id
  and clips.quality = 'draft';

revoke all on public."comfyTR_clips" from authenticated;
grant select, insert, delete on public."comfyTR_clips" to authenticated;
grant update (
  position, title, description, duration, quality, reference_ids,
  suggested_references, status, image_url, video_url, requested_change,
  pending_description, technical_prompt, mode, end_state, continues_previous,
  continuity_stale, revision, response_id
) on public."comfyTR_clips" to authenticated;

commit;
