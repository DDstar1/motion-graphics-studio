-- Derive audible content from the compiled prompt so narration/dialogue cannot
-- silently drift when a clip is revised. Legacy narration projects remain
-- narration when old prompts have no explicit tags.
alter table public."comfyTR_clips"
  add column if not exists voice_mode text;

alter table public."comfyTR_clips"
  drop constraint if exists comfyTR_clips_voice_mode_check;
alter table public."comfyTR_clips"
  add constraint comfyTR_clips_voice_mode_check
  check (voice_mode in ('dialogue', 'narration', 'mixed'));

create or replace function public.comfytr_derive_clip_voice_mode()
returns trigger
language plpgsql
as $$
declare v_project_kind text;
declare has_narration boolean;
declare has_dialogue boolean;
begin
  select p.project_kind into v_project_kind from public."comfyTR_projects" as p where p.id = new.project_id;
  has_narration := coalesce(new.technical_prompt, '') ~* '(?s)<n(\s[^>]*)?>.*</n>';
  has_dialogue := coalesce(new.technical_prompt, '') ~* '(?s)<d(\s[^>]*)?>.*</d>';
  new.voice_mode := case
    when has_narration and has_dialogue then 'mixed'
    when has_narration then 'narration'
    when has_dialogue then 'dialogue'
    when v_project_kind = 'narration' then 'narration'
    else 'dialogue'
  end;
  return new;
end;
$$;

drop trigger if exists comfytr_derive_clip_voice_mode on public."comfyTR_clips";
create trigger comfytr_derive_clip_voice_mode
before insert or update of project_id, technical_prompt on public."comfyTR_clips"
for each row execute function public.comfytr_derive_clip_voice_mode();

update public."comfyTR_clips" c
set voice_mode = case
  when coalesce(c.technical_prompt, '') ~* '(?s)<n(\s[^>]*)?>.*</n>'
   and coalesce(c.technical_prompt, '') ~* '(?s)<d(\s[^>]*)?>.*</d>' then 'mixed'
  when coalesce(c.technical_prompt, '') ~* '(?s)<n(\s[^>]*)?>.*</n>' then 'narration'
  when coalesce(c.technical_prompt, '') ~* '(?s)<d(\s[^>]*)?>.*</d>' then 'dialogue'
  when exists (select 1 from public."comfyTR_projects" p where p.id = c.project_id and p.project_kind = 'narration') then 'narration'
  else 'dialogue'
end;
