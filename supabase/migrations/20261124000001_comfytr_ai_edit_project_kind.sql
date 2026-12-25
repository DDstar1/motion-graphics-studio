-- Allow 'ai_edit' as a project kind for the AI Edit feature.
-- The existing constraint only permits ('scene','idea','narration').
alter table public."comfyTR_projects"
  drop constraint if exists "comfyTR_projects_project_kind_check";

alter table public."comfyTR_projects"
  add constraint "comfyTR_projects_project_kind_check"
    check (project_kind in ('scene','idea','narration','ai_edit'));
