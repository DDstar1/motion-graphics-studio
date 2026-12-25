alter table public."comfyTR_projects"
  add column if not exists sampling_preset text not null default 'baseline'
  check (sampling_preset in ('baseline', 'ref2va-turbo-8step'));

comment on column public."comfyTR_projects".sampling_preset is
  'Per-project render sampling preset. Baseline preserves 20-step reference rendering; the 8-step trial uses its matching Ref2V adapter.';

-- Existing project ownership policies still restrict which rows may be edited.
grant update (sampling_preset) on public."comfyTR_projects" to authenticated;
