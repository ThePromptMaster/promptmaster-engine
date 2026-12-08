-- One version sent to one reviewer, and their answer on that version (28 Nov, L-348).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/review_requests.sql
--
-- Self-contained; everything is rolled back. CI runs every file here.

begin;

do $$
declare
  owner_id uuid := gen_random_uuid();
  guest_id uuid := gen_random_uuid();
  sam_id   uuid := gen_random_uuid();
  proj     uuid := gen_random_uuid();
  art      uuid := gen_random_uuid();
  v1       uuid;
  v3       uuid;
  tok      text := repeat('t', 43);
  tok2     text := repeat('u', 43);
  tok3     text := repeat('w', 43);
  opened   jsonb;
  failed   boolean;
  n        int;
  p        record;
  claims   jsonb;
begin
  insert into auth.users (id, email) values (owner_id, 'rv-owner-' || owner_id || '@promptmaster.test');
  insert into auth.users (id, email) values (guest_id, null);
  insert into auth.users (id, email) values (sam_id, 'sam-' || sam_id || '@promptmaster.test');
  insert into public.projects (id, user_id, title) values (proj, owner_id, 'review test');
  insert into public.artifacts (id, user_id, project_id, kind, name, stage_id) values (art, owner_id, proj, 'prose', 'Committee', 'committee');
  insert into public.artifact_versions (user_id, project_id, artifact_id, content) values (owner_id, proj, art, 'v1 text') returning id into v1;
  insert into public.artifact_versions (user_id, project_id, artifact_id, content) values (owner_id, proj, art, 'v2 text');
  insert into public.artifact_versions (user_id, project_id, artifact_id, content)
    values (owner_id, proj, art, 'The $62M bid passes the valuation test. Committee decision pending.') returning id into v3;
  update public.projects set manual_checks = jsonb_build_object('committee.approved', true),
                             manual_check_versions = jsonb_build_object('committee.approved', v1::text) where id = proj;

  -- 0. A reviewer's decision is an approval: it is asked only of a checked version (7 Dec, L-460).
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  failed := false;
  begin
    insert into public.review_requests (project_id, user_id, stage_id, version_id, criterion_id, ask, reviewer_name, snapshot, token)
      values (proj, owner_id, 'committee', v3, 'committee.approved', 'decide', 'Dana Lee', '{}', repeat('q', 43));
  exception when check_violation then
    failed := true;
    if sqlerrm not like '%a check of v3:%' then raise exception 'the refusal should name v3, got %', sqlerrm; end if;
  end;
  if not failed then raise exception 'a decision was asked of an unchecked version'; end if;
  -- A comment is asked of it as before.
  insert into public.review_requests (project_id, user_id, stage_id, version_id, ask, reviewer_name, snapshot, token)
    values (proj, owner_id, 'committee', v3, 'comment', 'Dana Lee', '{}', repeat('c', 43));
  -- v3 is checked: the decision is asked.
  insert into public.evaluations (user_id, project_id, version_id, alignment_score, alignment_explanation, drift_score, drift_explanation, clarity_score, clarity_explanation)
    values (owner_id, proj, v3, 'High', 'Matches the objective.', 'Low', 'On topic.', 'High', 'Clear.');

  -- 1. The owner sends v3; what the client claims as content is replaced by the version's own text.
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  insert into public.review_requests (project_id, user_id, stage_id, version_id, criterion_id, ask, reviewer_name, snapshot, token)
    values (proj, owner_id, 'committee', v3, 'committee.approved', 'decide', 'Dana Lee',
            '{"project_title":"Northline","stage_label":"Committee Recommendation","approval":"I approve this recommendation","content":"FORGED"}', tok);
  opened := public.review_open(tok);
  if opened ->> 'content' <> 'The $62M bid passes the valuation test. Committee decision pending.' or (opened ->> 'version_number')::int <> 3 then
    raise exception 'the link should show v3 as saved, got %', opened;
  end if;
  if public.review_open('short') is not null then raise exception 'a short token opens nothing'; end if;

  -- 2. The owner may only withdraw.
  failed := false;
  begin
    update public.review_requests set message = 'changed' where token = tok;
  exception when check_violation then failed := true;
  end;
  if not failed then raise exception 'the owner changed a request'; end if;

  -- 3. Signed out, nobody answers.
  perform set_config('request.jwt.claims', '{}', true);
  failed := false;
  begin
    perform public.review_respond(tok, 'declined', 'x', '');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'a signed-out answer was taken'; end if;

  -- 4. A second user (a guest, no email) declines v3: the decline, the review event and a fact land on
  --    v3, and the approval stays on v1.
  perform set_config('request.jwt.claims', json_build_object('sub', guest_id, 'role', 'authenticated')::text, true);
  perform public.review_respond(tok, 'declined', 'No headroom for diligence risk', 'Investment committee');
  select count(*) into n from public.workflow_events
   where project_id = proj and type = 'approval_declined' and payload ->> 'version_id' = v3::text
     and payload ->> 'via' = 'review' and payload ->> 'by' = 'Investment committee' and actor = 'user';
  if n <> 1 then raise exception 'one review decline on v3 expected, got %', n; end if;
  select count(*) into n from public.workflow_events where project_id = proj and type = 'review_answered' and payload ->> 'decision' = 'declined';
  if n <> 1 then raise exception 'one review_answered expected, got %', n; end if;
  select count(*) into n from public.project_facts where project_id = proj and source_ref ->> 'via' = 'decline' and statement like 'Investment committee declined Committee Recommendation v3 (%) in their review: No headroom for diligence risk. The decision%';
  if n <> 1 then raise exception 'the decline should be a fact'; end if;
  select manual_checks, manual_check_versions into p from public.projects where id = proj;
  if (p.manual_checks ->> 'committee.approved')::boolean or p.manual_check_versions ->> 'committee.approved' <> v1::text then
    raise exception 'declining unticks and keeps the approval on v1, got % %', p.manual_checks, p.manual_check_versions;
  end if;

  -- 5. Once only.
  failed := false;
  begin
    perform public.review_respond(tok, 'approved', '', '');
  exception when check_violation then failed := true;
  end;
  if not failed then raise exception 'a review was answered twice'; end if;

  -- 6. An invite naming an email: another account is refused, that one's approval lands on v3.
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  insert into public.review_requests (project_id, user_id, stage_id, version_id, criterion_id, ask, reviewer_name, reviewer_email, snapshot, token)
    values (proj, owner_id, 'committee', v3, 'committee.approved', 'decide', 'Sam', 'sam-' || sam_id || '@promptmaster.test', '{}', tok2);
  perform set_config('request.jwt.claims', json_build_object('sub', guest_id, 'role', 'authenticated')::text, true);
  failed := false;
  begin
    perform public.review_respond(tok2, 'approved', '', '');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'the wrong account answered'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', sam_id, 'role', 'authenticated', 'email', 'sam-' || sam_id || '@promptmaster.test')::text, true);
  perform public.review_respond(tok2, 'approved', '', '');
  select manual_checks, manual_check_versions into p from public.projects where id = proj;
  if not (p.manual_checks ->> 'committee.approved')::boolean or p.manual_check_versions ->> 'committee.approved' <> v3::text then
    raise exception 'the approval should land on v3, got % %', p.manual_checks, p.manual_check_versions;
  end if;

  -- 7. A withdrawn link shows nothing of the version.
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  insert into public.review_requests (project_id, user_id, stage_id, version_id, ask, reviewer_name, snapshot, token)
    values (proj, owner_id, 'committee', v3, 'view', 'Reader', '{}', tok3);
  update public.review_requests set revoked_at = now() where token = tok3;
  opened := public.review_open(tok3);
  if not (opened ->> 'revoked')::boolean or opened ->> 'content' is not null then
    raise exception 'a withdrawn link should show nothing, got %', opened;
  end if;

  -- 8. A version from another user's project cannot be sent.
  failed := false;
  begin
    insert into public.review_requests (project_id, user_id, stage_id, version_id, ask, snapshot, token)
      values (proj, guest_id, 'committee', v3, 'view', '{}', repeat('z', 43));
  exception when check_violation or foreign_key_violation then failed := true;
  end;
  if not failed then raise exception 'a version was sent from someone else''s project'; end if;

  -- 9. A link open only to the invited account (8 Dec, L-484): anyone else learns nothing of the project, not even its
  --    title, the stage, the approval asked, the reviewer's name or an answer; the invited account sees all of it.
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  insert into public.review_requests (project_id, user_id, stage_id, version_id, ask, kind, open_to, reviewer_name, reviewer_email, snapshot, token)
    values (proj, owner_id, 'committee', v3, 'view', 'share', 'invited', 'Sam Rowe', 'sam-' || sam_id || '@promptmaster.test',
            '{"project_title":"Northline","stage_label":"Committee Recommendation"}', repeat('i', 43));
  foreach claims in array array[
    json_build_object('sub', owner_id, 'role', 'authenticated', 'email', 'rv-owner-' || owner_id || '@promptmaster.test')::jsonb,
    '{}'::jsonb
  ] loop
    perform set_config('request.jwt.claims', claims::text, true);
    opened := public.review_open(repeat('i', 43));
    if not (opened ->> 'restricted')::boolean or opened ->> 'content' is not null or opened ->> 'project_title' is not null
       or opened ->> 'stage_label' is not null or opened ->> 'approval' is not null or opened ->> 'reviewer_name' is not null
       or opened ->> 'saved_at' is not null then
      raise exception 'an invited link should tell another account nothing of the project, got %', opened;
    end if;
    if opened ->> 'invited_email' not like 's***@%' then raise exception 'the invited address should be masked, got %', opened ->> 'invited_email'; end if;
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', sam_id, 'role', 'authenticated', 'email', 'sam-' || sam_id || '@promptmaster.test')::text, true);
  opened := public.review_open(repeat('i', 43));
  if (opened ->> 'restricted')::boolean or opened ->> 'content' is null or opened ->> 'project_title' <> 'Northline' or opened ->> 'reviewer_name' <> 'Sam Rowe' then
    raise exception 'the invited account should see the version and the project, got %', opened;
  end if;
end $$;

rollback;
