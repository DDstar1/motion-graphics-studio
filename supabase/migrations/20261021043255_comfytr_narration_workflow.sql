-- Narrator conditioning is independent of visual-reference membership.
-- Existing owner-scoped RLS and media ownership checks continue to apply.
alter table public."comfyTR_projects"
  add column if not exists project_kind text not null default 'scene'
    check (project_kind in ('scene','idea','narration')),
  add column if not exists default_narrator_voice jsonb
    check (default_narrator_voice is null or
      (jsonb_typeof(default_narrator_voice) = 'object'
       and length(default_narrator_voice::text) <= 2048
       and coalesce(default_narrator_voice->>'source' in ('generated','platform','personal','upload'),false)));
alter table public."comfyTR_clips"
  add column if not exists narration_text text check (length(narration_text) <= 6000),
  add column if not exists narrator_voice jsonb
    check (narrator_voice is null or
      (jsonb_typeof(narrator_voice) = 'object'
       and length(narrator_voice::text) <= 2048
       and coalesce(narrator_voice->>'source' in ('generated','platform','personal','upload'),false)));

-- These tables deliberately grant UPDATE only on creator-editable columns.
-- Keep ownership and server-controlled render state outside those grants.
grant update (project_kind, default_narrator_voice)
  on public."comfyTR_projects" to authenticated;
grant update (narration_text, narrator_voice)
  on public."comfyTR_clips" to authenticated;
