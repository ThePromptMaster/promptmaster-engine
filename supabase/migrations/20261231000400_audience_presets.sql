-- Audience presets (L-499; the client, 8 Dec: "Could audience use the presets? You could have multiple audiences too
-- perhaps?"): a preset may be an audience, applied as one more line of the project's audience. A combination's
-- payload may carry one too (no column change: payload is jsonb). Idempotent, and applies to an empty database.

alter table public.user_presets drop constraint if exists user_presets_type_check;
alter table public.user_presets add constraint user_presets_type_check
  check (type = any (array['constraint'::text, 'format'::text, 'audience'::text, 'combo'::text]));
