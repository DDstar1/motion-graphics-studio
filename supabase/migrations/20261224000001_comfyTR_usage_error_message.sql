alter table public."comfyTR_generation_usage"
  add column if not exists error_message text;
commit;
