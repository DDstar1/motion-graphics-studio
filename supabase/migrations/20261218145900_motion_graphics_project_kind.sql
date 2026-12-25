-- Add the first-class Motion Graphics project workflow while keeping existing
-- Story and media-tool kinds intact.
begin;

alter table public."comfyTR_projects"
  drop constraint if exists "comfyTR_projects_project_kind_check";
alter table public."comfyTR_projects"
  add constraint "comfyTR_projects_project_kind_check"
  check (project_kind in ('scene','idea','narration','ai_edit','video_enhance','describe','motion_graphics'));

commit;
