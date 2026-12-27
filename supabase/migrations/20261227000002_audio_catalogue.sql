begin;

create table public."comfyTR_audio_catalogue" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  receipt_id uuid references public."comfyTR_eleven_receipts"(id) on delete set null,
  kind text not null check (kind in ('music','sfx')),
  name text not null check (length(btrim(name)) between 1 and 100),
  brief text not null check (length(brief) between 1 and 500),
  original_prompt text,
  r2_path text not null,
  duration double precision check (duration is null or duration > 0),
  mood text,
  genre text,
  tempo text,
  instrumental boolean not null default true,
  loop_suitable boolean not null default false,
  project_id uuid,
  created_at timestamptz not null default now()
);
create index "comfyTR_audio_catalogue_owner_kind" on public."comfyTR_audio_catalogue"(owner_id, kind, created_at desc);

alter table public."comfyTR_audio_catalogue" enable row level security;
revoke all on public."comfyTR_audio_catalogue" from public, anon, authenticated;
grant select on public."comfyTR_audio_catalogue" to authenticated;
grant all on public."comfyTR_audio_catalogue" to service_role;

create policy "catalogue owner reads" on public."comfyTR_audio_catalogue"
  for select to authenticated using (owner_id = (select auth.uid()));

commit;
