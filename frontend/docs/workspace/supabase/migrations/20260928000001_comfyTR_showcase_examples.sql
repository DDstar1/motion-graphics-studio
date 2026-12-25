-- Identifies one immutable showcase copy per account. These are seeded by the
-- authenticated server route, never exposed as a writable client field.
alter table public."comfyTR_projects"
  add column if not exists example_template_key text;

alter table public."comfyTR_projects"
  add constraint "comfyTR_projects_example_template_key_valid"
  check (example_template_key is null or example_template_key in ('last-train-in-kyoto', 'light-still-on'));

create unique index if not exists "comfyTR_projects_owner_example_template_key_unique"
  on public."comfyTR_projects" (owner_id, example_template_key)
  where example_template_key is not null;

revoke update (example_template_key) on public."comfyTR_projects" from authenticated;
