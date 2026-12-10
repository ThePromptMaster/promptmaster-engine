-- A refused approval names its version (20261230000400, 7 Dec production pass, L-466 follow-up).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/approval_message.sql
--
-- An approval event written without `version_number` was refused as "v has not been checked".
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
  def     jsonb := '{"outline_stage":"none","stages":[{"id":"draft","label":"Draft release packet","renderer":"prose",'
                   '"exit_criteria":[{"id":"draft.approved","check":"manual","label":"I approve this draft","authority":"delegable"}],'
                   '"transitions":{"default_next":null}}]}';
begin
  insert into auth.users (id, email) values (u, 'msg-' || u || '@promptmaster.test');
  insert into public.workflow_templates (key, version, name, definition, status, is_system, owner_id)
    values ('custom_msg_' || replace(u::text, '-', ''), 1, 'Message test', def, 'published', false, u) returning id into tpl;
  insert into public.projects (id, user_id, title, workflow_template_id) values (proj, u, 'message test', tpl);
  insert into public.artifacts (id, user_id, project_id, kind, name, stage_id) values (art, u, proj, 'prose', 'Draft', 'draft');
  insert into public.artifact_versions (user_id, project_id, artifact_id, content) values (u, proj, art, 'Draft v1') returning id into v1;
  insert into public.artifact_versions (user_id, project_id, artifact_id, content) values (u, proj, art, 'Draft v2') returning id into v2;

  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- 1. No version number in the event: the refusal reads it from the version.
  failed := false;
  begin
    insert into public.workflow_events (project_id, user_id, type, stage_id, actor, payload)
      values (proj, u, 'approval_given', 'draft', 'user', jsonb_build_object('criterion_id', 'draft.approved', 'version_id', v2));
  exception when check_violation then
    failed := true;
    if sqlerrm not like 'v2 has not been checked.%' then raise exception 'test 1: the refusal does not name v2: %', sqlerrm; end if;
  end;
  if not failed then raise exception 'test 1: an unchecked approval was accepted'; end if;

  -- 2. The number the event carries is still the one said.
  failed := false;
  begin
    insert into public.workflow_events (project_id, user_id, type, stage_id, actor, payload)
      values (proj, u, 'approval_given', 'draft', 'user', jsonb_build_object('criterion_id', 'draft.approved', 'version_id', v2, 'version_number', 2));
  exception when check_violation then
    failed := true;
    if sqlerrm not like 'v2 has not been checked.%' then raise exception 'test 2: wrong refusal: %', sqlerrm; end if;
  end;
  if not failed then raise exception 'test 2: an unchecked approval was accepted'; end if;

  -- 3. An approval of v1, checked, with v2 saved since: refused, naming both (20261231000500, L-502).
  reset role;
  insert into public.evaluations (user_id, project_id, version_id, alignment_score, alignment_explanation, drift_score, drift_explanation, clarity_score, clarity_explanation)
    values (u, proj, v1, 'High', 'Matches the objective.', 'Low', 'On topic.', 'High', 'Clear.') returning id into chk;
  set local role authenticated;
  failed := false;
  begin
    insert into public.workflow_events (project_id, user_id, type, stage_id, actor, payload)
      values (proj, u, 'approval_given', 'draft', 'user', jsonb_build_object('criterion_id', 'draft.approved', 'version_id', v1, 'version_number', 1, 'check_id', chk));
  exception when check_violation then
    failed := true;
    if sqlerrm not like 'v1 is no longer current: v2 was saved since.%' then raise exception 'test 3: wrong refusal: %', sqlerrm; end if;
  end;
  if not failed then raise exception 'test 3: an approval of a superseded version was accepted'; end if;
end;
$$;

rollback;
