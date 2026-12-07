-- An approval rests on a check of the version it approves, or says the exception it is given under
-- (7 Dec, L-460/L-461).
--
-- A client's Maple fixture (6 Dec): Apply made Final handoff v6, and "I approve this final handoff as it
-- stands" was saved on it eight seconds later with no check of v6; the page then read "Written v6 · checked
-- v5 · approved v6". "If accepting it as-is is allowed, the control should clearly record that exception.
-- Otherwise, the current-version check needs to gate the saved approval." And his brief's first milestone:
-- "A direct approval attempt on an unchecked version is rejected."
--
-- The browser now checks a version before an approval is saved on it, and says on the approval which check it
-- rests on (`check_id`) or which exception it is given under (`exception`). This trigger is the same rule where
-- no control can forget it: an `approval_given` that names neither is refused, whatever page, card or script
-- sent it.
--
--   check_id                 a passing check (evaluation) of exactly that version, in this project
--   exception 'prepared'     an example's prepared text (`example_prewritten`), the user's own material
--   exception 'rows_decided' a review, assessment, chapters or outline stage: approved by its decided rows
--   exception 'check_failed' given on purpose with the check unable to run; says why (`note`)
--   exception 'decision'     an option the user chose (`decideApproval`); the choice is the record (`note`)
--
-- Rows written before today are untouched (a trigger on insert only). A project's copy keeps its approvals as
-- they were: skipped while `copy_project` runs, as the other insert triggers are, and never for a signed-in
-- client, which cannot set that flag past this check.

-- A check of exactly this version that ran: a failed one (every explanation is the technical fallback the
-- page reads as failed, `isFailedEvaluation`) is not a check.
create or replace function public.version_checked(p_project uuid, p_version uuid, p_check uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.evaluations e
     where e.project_id = p_project and e.version_id = p_version
       and (p_check is null or e.id = p_check)
       and not (position('(Technical detail:' in e.alignment_explanation) > 0
            and position('(Technical detail:' in e.drift_explanation) > 0
            and position('(Technical detail:' in e.clarity_explanation) > 0)
  );
$$;

-- A stage whose approval is of its decided rows (review, assess, chapters, outline), on the pinned workflow or
-- added to it while the project ran.
create or replace function public.stage_rows_decided(p_project uuid, p_stage text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  renderer text;
begin
  select s->>'renderer' into renderer
    from public.projects p
    join public.workflow_templates t on t.id = p.workflow_template_id
    cross join lateral jsonb_array_elements(coalesce(t.definition->'stages', '[]'::jsonb)) s
   where p.id = p_project and s->>'id' = p_stage
   limit 1;
  if renderer is null then
    select e.payload->'stage'->>'renderer' into renderer
      from public.workflow_events e
     where e.project_id = p_project and e.type = 'stage_added' and e.payload->'stage'->>'id' = p_stage
     order by e.seq desc
     limit 1;
  end if;
  return coalesce(renderer in ('review', 'assess', 'long_form', 'outline'), false);
end;
$$;

revoke all on function public.version_checked(uuid, uuid, uuid) from public, anon;
revoke all on function public.stage_rows_decided(uuid, text) from public, anon;

create or replace function public.approval_given_needs_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  vid uuid;
  exc text := new.payload->>'exception';
  shown text := coalesce(new.payload->>'version_number', '');
begin
  if new.type <> 'approval_given' then
    return new;
  end if;
  begin
    vid := (new.payload->>'version_id')::uuid;
  exception when others then
    raise exception 'An approval names the version it approves.' using errcode = 'check_violation';
  end;

  if new.payload ? 'check_id' then
    begin
      if public.version_checked(new.project_id, vid, (new.payload->>'check_id')::uuid) then
        return new;
      end if;
    exception when invalid_text_representation then
      null;
    end;
    raise exception 'The check this approval names is not a passing check of v%.', shown using errcode = 'check_violation';
  end if;

  if exc = 'prepared' then
    if exists (select 1 from public.artifact_versions v where v.id = vid and v.source_operation = 'example_prewritten') then
      return new;
    end if;
    raise exception 'v% is not prepared example text: it is approved once it has been checked.', shown using errcode = 'check_violation';
  elsif exc = 'rows_decided' then
    if public.stage_rows_decided(new.project_id, new.stage_id) then
      return new;
    end if;
    raise exception 'This stage is approved once v% has been checked.', shown using errcode = 'check_violation';
  elsif exc in ('check_failed', 'decision') then
    if length(btrim(coalesce(new.payload->>'note', ''))) > 0 then
      return new;
    end if;
    raise exception 'An approval given without a check of v% says why.', shown using errcode = 'check_violation';
  end if;

  raise exception 'v% has not been checked. Approve it on its stage, where the check runs first', shown
    using errcode = 'check_violation';
end;
$$;

drop trigger if exists we_approval_needs_check on public.workflow_events;
create trigger we_approval_needs_check
  before insert on public.workflow_events
  for each row
  when (new.type = 'approval_given' and (coalesce(current_setting('promptmaster.copying', true), '') <> 'on' or current_user in ('authenticated', 'anon')))
  execute function public.approval_given_needs_check();

-- A reviewer's decision is an approval (`review_respond` sets the tick on the version they saw): a review link
-- asks for one only of a checked version, as the page does (L-460). A comment or a read is asked as before.
create or replace function public.review_request_needs_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.ask <> 'decide'
     or public.version_checked(new.project_id, new.version_id)
     or public.stage_rows_decided(new.project_id, new.stage_id)
     or exists (select 1 from public.artifact_versions v where v.id = new.version_id and v.source_operation = 'example_prewritten') then
    return new;
  end if;
  raise exception 'Asking for a decision waits for a check of v%: a reviewer approves only a checked version.', new.version_number
    using errcode = 'check_violation';
end;
$$;

drop trigger if exists review_requests_needs_check on public.review_requests;
create trigger review_requests_needs_check
  before insert on public.review_requests
  for each row
  when (new.ask = 'decide' and (coalesce(current_setting('promptmaster.copying', true), '') <> 'on' or current_user in ('authenticated', 'anon')))
  execute function public.review_request_needs_check();
