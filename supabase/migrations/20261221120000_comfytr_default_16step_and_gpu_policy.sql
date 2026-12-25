-- New projects use the 16-step no-Turbo preset. Existing projects retain their
-- saved preset, including projects that explicitly used the old Turbo default.
do $$
declare constraint_row record;
begin
  for constraint_row in
    select conname from pg_constraint
    where conrelid = 'public."comfyTR_projects"'::regclass
      and contype = 'c' and pg_get_constraintdef(oid) ilike '%sampling_preset%'
  loop
    execute format('alter table public."comfyTR_projects" drop constraint %I', constraint_row.conname);
  end loop;
end $$;

alter table public."comfyTR_projects"
  add constraint "comfyTR_sampling_preset_allowed"
  check (sampling_preset in ('baseline', 'ref2va-16step', 'ref2va-turbo-8step'));
alter table public."comfyTR_projects" alter column sampling_preset set default 'ref2va-16step';
comment on column public."comfyTR_projects".sampling_preset is
  'Per-project sampling preset. New projects use 16-step no-Turbo sampling; baseline is the 20-step comparison and Turbo remains available for existing projects.';

-- Natural motion is an independent adapter and can be used with the new
-- no-Turbo default as well as the existing presets.
alter table public."comfyTR_projects" drop constraint if exists "comfyTR_natural_motion_requires_turbo";
