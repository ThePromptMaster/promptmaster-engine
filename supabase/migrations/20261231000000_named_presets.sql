-- My presets (L-482): a preset has a name and may be a combination of a role, a constraint and a format; presets
-- and the user's own roles are archived, never deleted, so a project that used one still reads as it did.
-- Idempotent, and applies to an empty database (the table is created by 20260416000000_user_presets.sql).

alter table public.user_presets add column if not exists name text;
alter table public.user_presets add column if not exists payload jsonb not null default '{}'::jsonb;
alter table public.user_presets add column if not exists archived_at timestamptz;
alter table public.user_presets add column if not exists updated_at timestamptz not null default now();

alter table public.user_presets drop constraint if exists user_presets_type_check;
alter table public.user_presets add constraint user_presets_type_check
  check (type = any (array['constraint'::text, 'format'::text, 'combo'::text]));

alter table public.user_presets drop constraint if exists user_presets_label_length;
alter table public.user_presets add constraint user_presets_label_length
  check (char_length(label) between 1 and 2000 and (name is null or char_length(name) <= 120));

alter table public.user_presets drop constraint if exists user_presets_payload_object;
alter table public.user_presets add constraint user_presets_payload_object
  check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 16000);

-- One live preset per text; an archived one may be made again.
drop index if exists public.user_presets_unique;
create unique index if not exists user_presets_unique_live
  on public.user_presets using btree (user_id, type, label) where archived_at is null;

alter table public.custom_modes add column if not exists archived_at timestamptz;

-- The single ALL policy stays: a user reads and writes only their own presets.
drop policy if exists "Users manage own presets" on public.user_presets;
create policy "Users manage own presets" on public.user_presets
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
