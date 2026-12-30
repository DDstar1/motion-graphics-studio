-- Motion Studio now records Claude and Klein costs under fal, preserving sub-cent costs.
alter table public."comfyTR_generation_usage"
  drop constraint if exists "comfyTR_generation_usage_provider_check";
alter table public."comfyTR_generation_usage"
  add constraint "comfyTR_generation_usage_provider_check"
  check (provider in ('openai', 'runpod', 'vast', 'fal'));
