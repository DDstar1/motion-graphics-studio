-- Apply only to future projects. Existing takes retain their adapter settings.
alter table public."comfyTR_projects" alter column motion_adapter set default 'natural';
