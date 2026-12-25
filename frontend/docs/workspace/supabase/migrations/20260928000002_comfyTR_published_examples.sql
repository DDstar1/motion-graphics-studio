-- Publisher-managed source examples and account-owned copies.
begin;

alter table public."comfyTR_projects"
  drop constraint if exists "comfyTR_projects_example_template_key_valid";

alter table public."comfyTR_projects"
  add column if not exists is_example boolean not null default false,
  add column if not exists example_published_at timestamptz;

alter table public."comfyTR_projects"
  add constraint "comfyTR_examples_require_template_key"
  check (example_published_at is null or (is_example and example_template_key is not null));

-- The original two owner projects remain the first published templates.
update public."comfyTR_projects"
set is_example = true,
    example_template_key = coalesce(example_template_key, id::text),
    example_published_at = coalesce(example_published_at, now())
where id in (
  'f1ad7854-110a-467c-bffb-64fb60021343'::uuid,
  'ded2f4bb-503f-4af5-91a7-5d7d60769bca'::uuid
);

create index if not exists "comfyTR_published_examples_idx"
  on public."comfyTR_projects" (example_published_at desc)
  where example_published_at is not null;
commit;
