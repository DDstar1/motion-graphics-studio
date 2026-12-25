alter table public."comfyTR_motion_graphics_projects"
  add column if not exists background_audio_enabled boolean not null default true;

comment on column public."comfyTR_motion_graphics_projects".background_audio_enabled
  is 'When true, renders include ElevenLabs background music and per-scene SFX.';
