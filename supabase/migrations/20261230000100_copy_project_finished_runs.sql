-- A project with a finished Go run that was never given its end time could not be copied (7 Dec, L-464).
--
-- A client's Maple Reading Room (6 Dec): "Make a copy" said "The copy could not be made." Its run 239b947b was
-- "budget_exhausted" with no `ended_at` (the window closed to update affected work, written without one), and
-- the copy's closing update set every unended run to "stopped"; `agent_runs_guard` refuses a change from a
-- finished status, so the whole copy rolled back. 55 projects had such a run.
--
-- The function is as 20261124000000_copy_project.sql made it, with only that update changed: a finished run
-- keeps its status and gains an end time. The browser now ends that window with its time, and the existing
-- rows are given theirs below, so the original projects read the same as their copies.

create or replace function public.copy_project(src uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  dst uuid := gen_random_uuid();
  -- Children, each after everything it references. Tables that do not exist
  -- yet are passed over.
  tables text[] := array[
    'artifacts', 'artifact_versions', 'recommendations', 'decisions',
    'agent_runs', 'agent_steps', 'sandbox_runs', 'evaluations', 'section_records',
    'workflow_events', 'project_stage_events', 'project_tasks',
    'project_facts', 'project_sources', 'project_files', 'project_references',
    'conversation_messages'
  ];
  overrides jsonb;
  t text;
  cols text;
  ord text;
  files jsonb := '[]'::jsonb;
  artifacts jsonb := '[]'::jsonb;
begin
  if uid is null then
    raise exception 'sign in to copy a project' using errcode = '42501';
  end if;
  if not exists (select 1 from public.projects p where p.id = src and p.user_id = uid and p.deleted_at is null) then
    raise exception 'project % is not yours to copy', src using errcode = '42501';
  end if;

  create temp table if not exists copy_project_map (old_id text primary key, new_id text not null) on commit drop;
  truncate pg_temp.copy_project_map;
  insert into pg_temp.copy_project_map values (src::text, dst::text);

  -- Every id the project's rows carry gets its copy's id first, so a row can
  -- point at one written after it.
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format(
      'insert into pg_temp.copy_project_map select id::text, gen_random_uuid()::text from public.%I where project_id = $1 on conflict do nothing', t
    ) using src;
  end loop;

  perform set_config('promptmaster.copying', 'on', true);

  -- The project itself: a new title, a fresh revision, and nothing that ties
  -- it to the original's import or deletion.
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols
  from pg_attribute a
  where a.attrelid = 'public.projects'::regclass and a.attnum > 0 and not a.attisdropped
    and a.attgenerated = '' and a.attidentity <> 'a';
  execute format(
    'insert into public.projects (%1$s) select %1$s from ('
    || 'select (jsonb_populate_record(null::public.projects, public.copy_project_remap(to_jsonb(p)) || jsonb_build_object('
    || '''title'', left(p.title, 190) || '' (copy)'', ''revision'', 0, ''legacy_session_id'', null, ''migration_batch'', null, '
    || '''archived_at'', null, ''deleted_at'', null, ''created_at'', now(), ''updated_at'', now()))).* '
    || 'from public.projects p where p.id = $1) s', cols
  ) using src;

  foreach t in array tables loop
    if to_regclass('public.' || t) is null then continue; end if;
    -- Columns a client may write: never a generated one, nor an identity
    -- column the database numbers itself (project_sources.seq, renumbered in
    -- the original's order below).
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols
    from pg_attribute a
    where a.attrelid = ('public.' || t)::regclass and a.attnum > 0 and not a.attisdropped
      and a.attgenerated = '' and a.attidentity <> 'a';
    -- Versions keep their numbers and parents; the database moves each
    -- artifact's head to its newest, so an artifact starts with none.
    overrides := case t when 'artifacts' then jsonb_build_object('current_version_id', null, 'version_count', 0) else '{}'::jsonb end;
    ord := case
      when t = 'artifact_versions' then 'version_number'
      when exists (select 1 from pg_attribute where attrelid = ('public.' || t)::regclass and attname = 'seq' and not attisdropped) then 'seq'
      when exists (select 1 from pg_attribute where attrelid = ('public.' || t)::regclass and attname = 'created_at' and not attisdropped) then 'created_at'
      else 'id' end;
    execute format(
      'insert into public.%1$I (%2$s) select %2$s from ('
      || 'select (jsonb_populate_record(null::public.%1$I, public.copy_project_remap(to_jsonb(r)) || $2)).* '
      || 'from public.%1$I r where r.project_id = $1 order by r.%3$I) s', t, cols, ord
    ) using src, overrides;
  end loop;

  -- A run copied mid-step is not running in the copy. One that had already finished keeps its status: the
  -- guard refuses a change from a finished status, and a "budget_exhausted" window left with no end time
  -- rolled back every copy of its project (L-464, a client's Maple Reading Room copy, 6 Dec: "The copy could
  -- not be made."). It is given its end time only.
  if to_regclass('public.agent_runs') is not null then
    update public.agent_runs
       set status = case when status in ('completed', 'budget_exhausted', 'stopped', 'failed') then status else 'stopped' end,
           ended_at = coalesce(ended_at, now()), lease_holder = null,
           stop_reason = case when status in ('completed', 'budget_exhausted', 'stopped', 'failed') then stop_reason
                              else coalesce(stop_reason, 'The project was copied while this run was going.') end
     where project_id = dst and ended_at is null;
  end if;

  perform set_config('promptmaster.copying', 'off', true);

  -- The stored objects the browser copies: each old path and the copy's.
  select coalesce(jsonb_agg(jsonb_build_object('bucket', 'project-files', 'from', f.path,
           'to', public.copy_project_remap(to_jsonb(f.path)) #>> '{}')), '[]'::jsonb)
    into files
  from public.project_files f where f.project_id = src;
  if to_regclass('public.sandbox_runs') is not null then
    select coalesce(jsonb_agg(jsonb_build_object('bucket', 'sandbox-artifacts', 'from', a->>'path',
             'to', public.copy_project_remap(to_jsonb(a->>'path')) #>> '{}')), '[]'::jsonb)
      into artifacts
    from public.sandbox_runs s, jsonb_array_elements(coalesce(s.artifacts, '[]'::jsonb)) a
    where s.project_id = src and coalesce(a->>'path', '') <> '';
  end if;

  return jsonb_build_object('project_id', dst, 'objects', files || artifacts);
end;
$$;

revoke all on function public.copy_project(uuid) from public, anon;
grant execute on function public.copy_project(uuid) to authenticated;


-- The windows already closed without an end time: ended when they were last written. The guard allows this,
-- as the status does not change.
update public.agent_runs
   set ended_at = coalesce(heartbeat_at, created_at), lease_holder = null
 where ended_at is null and status in ('completed', 'budget_exhausted', 'stopped', 'failed');
