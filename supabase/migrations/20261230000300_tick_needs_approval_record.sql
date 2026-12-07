-- A ticked approval has its record (7 Dec, L-466).
--
-- 20261230000000 refuses an `approval_given` that rests on no check of its version. But what every view reads
-- as approved is `projects.manual_checks` with `manual_check_versions` (`effectiveManualChecks`), and the owner
-- may update their project row. A signed-in session could set a tick straight on the project, with no
-- approval event at all, and the rule above never ran: the brief's first milestone asks that "a direct approval
-- attempt on an unchecked version is rejected", by any entry point.
--
-- Every path that ticks records the approval first and awaits it:
--   the user's tick, from any control      `approval_given` naming the version (`handleToggleManual`)
--   Go's routine approval                  `criterion_committed` naming its evidence version (`perform.ts`)
--   a reviewer's answer                    `review_respond`, which runs as the definer and is not checked here
-- So a tick, or a tick moved to another version, is refused unless an approval of that criterion on that
-- version is on record. A tick that names no version is refused once the stage has a version to name.
-- Unticking is never refused, nor is a patch that leaves a tick as it was. Only a signed-in client is checked:
-- `copy_project`, `review_respond` and the service role act as the definer.

-- The stage a criterion belongs to: on the pinned workflow, or on a stage added while the project ran.
create or replace function public.criterion_stage(p_project uuid, p_criterion text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  found text;
begin
  select s->>'id' into found
    from public.projects p
    join public.workflow_templates t on t.id = p.workflow_template_id
    cross join lateral jsonb_array_elements(coalesce(t.definition->'stages', '[]'::jsonb)) s
    cross join lateral jsonb_array_elements(coalesce(s->'exit_criteria', '[]'::jsonb)) c
   where p.id = p_project and c->>'id' = p_criterion
   limit 1;
  if found is null then
    select e.payload->'stage'->>'id' into found
      from public.workflow_events e
      cross join lateral jsonb_array_elements(coalesce(e.payload->'stage'->'exit_criteria', '[]'::jsonb)) c
     where e.project_id = p_project and e.type = 'stage_added' and c->>'id' = p_criterion
     order by e.seq desc
     limit 1;
  end if;
  return found;
end;
$$;

revoke all on function public.criterion_stage(uuid, text) from public, anon;

create or replace function public.projects_tick_needs_record()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  k text;
  v text;
  stage text;
begin
  for k in
    select key from jsonb_each_text(coalesce(new.manual_checks, '{}'::jsonb)) where value = 'true'
  loop
    v := new.manual_check_versions->>k;
    -- Left as it was: nothing is being approved now.
    if coalesce(old.manual_checks->>k, '') = 'true' and v is not distinct from (old.manual_check_versions->>k) then
      continue;
    end if;

    if v is null then
      stage := public.criterion_stage(new.id, k);
      if stage is null or not exists (
        select 1 from public.artifact_versions av
          join public.artifacts a on a.id = av.artifact_id
         where a.project_id = new.id and a.stage_id = stage
      ) then
        continue;
      end if;
      raise exception 'An approval names the version it approves: "%" names none.', k using errcode = 'check_violation';
    end if;

    if exists (
      select 1 from public.workflow_events e
       where e.project_id = new.id
         and e.payload->>'criterion_id' = k
         and ((e.type = 'approval_given' and e.payload->>'version_id' = v)
           or (e.type = 'criterion_committed' and coalesce(e.payload->>'evidence_version_id', v) = v))
    ) then
      continue;
    end if;
    raise exception 'No approval of that version is on record for "%": approve it on its stage, where it is checked and recorded first.', k
      using errcode = 'check_violation';
  end loop;
  return new;
end;
$$;

drop trigger if exists projects_tick_needs_record on public.projects;
create trigger projects_tick_needs_record
  before update of manual_checks, manual_check_versions on public.projects
  for each row
  when (current_user in ('authenticated', 'anon')
        and (new.manual_checks is distinct from old.manual_checks
             or new.manual_check_versions is distinct from old.manual_check_versions))
  execute function public.projects_tick_needs_record();
