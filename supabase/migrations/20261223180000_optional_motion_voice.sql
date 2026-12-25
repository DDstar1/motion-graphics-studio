alter table public."comfyTR_motion_graphics_projects"
  alter column narration_text drop not null,
  alter column voice_id drop not null,
  alter column narration_sound_id drop not null,
  add constraint motion_voice_or_visual_timeline check (
    (narration_text is not null and voice_id is not null and narration_sound_id is not null)
    or (narration_text is null and voice_id is null and narration_sound_id is null
        and narration_manifest @> '{"mode":"visual","words":[]}'::jsonb
        and narration_manifest->'words' = '[]'::jsonb
        and coalesce((narration_manifest->>'duration')::integer between 1 and 300, false))
  );
