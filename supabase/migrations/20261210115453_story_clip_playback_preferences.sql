alter table public."comfyTR_projects"
  add column default_soundtrack text check (default_soundtrack in ('minimax', 'elevenlabs')),
  add column playback_subtitles boolean;

alter table public."comfyTR_clips"
  add column soundtrack_override text check (soundtrack_override in ('minimax', 'elevenlabs')),
  add column subtitles_override boolean;

grant update (default_soundtrack, playback_subtitles)
  on public."comfyTR_projects" to authenticated;
grant update (soundtrack_override, subtitles_override)
  on public."comfyTR_clips" to authenticated;
