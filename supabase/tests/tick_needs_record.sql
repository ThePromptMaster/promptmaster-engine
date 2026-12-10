-- A ticked approval has its record (20261230000300, 7 Dec, L-466).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/tick_needs_record.sql
--
-- What every view reads as approved is `projects.manual_checks`. A signed-in session that set it straight on
-- the project, with no approval event, went round the rule that an approval rests on a check of its version.
-- Self-contained; everything is rolled back.

begin;

do $$
declare
  u       uuid := gen_random_uuid();
  tpl     uuid;
  proj    uuid := gen_random_uuid();
  art     uuid := gen_random_uuid();
  v1      uuid;
  v2      uuid;
  chk     uuid;
  failed  boolean;
  def     jsonb := '{"outline_stage":"none","stages":[{"id":"handoff","label":"Final handoff","renderer":"prose",'
                   '"exit_criteria":[{"id":"handoff.approved","check":"manual","label":"I approve this final handoff","authority":"reserved"}],'
                   '"transitions":{"default_next":null}}]}';
begin
  insert into auth.users (id, email) values (u, 'tick-' || u || '@promptmaster.test');
  insert into public.workflow_templates (key, version, name, definition, status, is_system, owner_id)
    values ('custom_tick_' || replace(u::text, '-', ''), 1, 'Tick test', def, 'published', false, u) returning id into tpl;
  insert into public.projects (id, user_id, title, workflow_template_id) values (proj, u, 'tick test', tpl);
  insert into public.artifacts (id, user_id, project_id, kind, name, stage_id) values (art, u, proj, 'prose', 'Final handoff', 'handoff');
  insert into public.artifact_versions (user_id, project_id, artifact_id, content) values (u, proj, art, 'Handoff v1') returning id into v1;
  insert into public.evaluations (user_id, project_id, version_id, alignment_score, alignment_explanation, drift_score, drift_explanation, clarity_score, clarity_explanation)
    values (u, proj, v1, 'High', 'Matches the objective.', 'Low', 'On topic.', 'High', 'Clear.') returning id into chk;
  -- v1 is approved on its check, as the page records it.
  insert into public.workflow_events (project_id, user_id, type, stage_id, actor, payload)
    values (proj, u, 'approval_given', 'handoff', 'user',
            jsonb_build_object('criterion_id', 'handoff.approved', 'version_id', v1, 'version_number', 1, 'check_id', chk));
  -- …and v2 saved after it: an approval is given on the newest version (20261231000500).
  insert into public.artifact_versions (user_id, project_id, artifact_id, content) values (u, proj, art, 'Handoff v2') returning id into v2;

  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- 1. A tick on v2 straight on the project, with no approval of v2: refused.
  failed := false;
  begin
    update public.projects set manual_checks = '{"handoff.approved": true}', manual_check_versions = jsonb_build_object('handoff.approved', v2::text) where id = proj;
  exception when check_violation then
    failed := true;
    if sqlerrm not like 'No approval of that version is on record for "handoff.approved"%' then raise exception 'test 1: wrong refusal: %', sqlerrm; end if;
  end;
  if not failed then raise exception 'test 1: v2 was ticked with no approval on record'; end if;

  -- 2. A tick that names no version, on a stage that has versions: refused.
  failed := false;
  begin
    update public.projects set manual_checks = '{"handoff.approved": true}' where id = proj;
  exception when check_violation then failed := true;
  end;
  if not failed then raise exception 'test 2: a tick naming no version was accepted'; end if;

  -- 3. The tick of v1, whose approval is on record: accepted.
  update public.projects set manual_checks = '{"handoff.approved": true}', manual_check_versions = jsonb_build_object('handoff.approved', v1::text) where id = proj;
  if not exists (select 1 from public.projects where id = proj and manual_check_versions->>'handoff.approved' = v1::text) then
    raise exception 'test 3: the recorded approval of v1 was not ticked';
  end if;

  -- 4. Another field patched with the tick as it was: accepted.
  update public.projects set objective = 'Hand over the panels.' where id = proj;
  update public.projects set manual_checks = manual_checks || '{"other.thing": false}' where id = proj;

  -- 5. Moving the tick to v2 without an approval of v2: refused.
  failed := false;
  begin
    update public.projects set manual_check_versions = jsonb_build_object('handoff.approved', v2::text) where id = proj;
  exception when check_violation then failed := true;
  end;
  if not failed then raise exception 'test 5: the tick was moved to v2 with no approval of v2'; end if;

  -- 6. Unticking: never refused.
  update public.projects set manual_checks = '{"handoff.approved": false}', manual_check_versions = '{}' where id = proj;

  -- 7. Go's routine approval of v2, on record as criterion_committed: its tick is accepted.
  reset role;
  set local session_replication_role = replica;  -- the run guard is tested elsewhere; this is only the record
  insert into public.workflow_events (project_id, user_id, type, stage_id, actor, payload)
    values (proj, u, 'criterion_committed', 'handoff', 'system',
            jsonb_build_object('criterion_id', 'handoff.approved', 'policy', 'routine_decisions', 'evidence_version_id', v2));
  set local session_replication_role = origin;
  set local role authenticated;
  update public.projects set manual_checks = '{"handoff.approved": true}', manual_check_versions = jsonb_build_object('handoff.approved', v2::text) where id = proj;

  -- 8. The definer (copy_project, review_respond, the service role) is not checked here.
  reset role;
  update public.projects set manual_checks = '{"x.approved": true}', manual_check_versions = '{"x.approved": "00000000-0000-0000-0000-000000000000"}' where id = proj;
end $$;

rollback;
