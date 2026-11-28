\set ON_ERROR_STOP 1
insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.projects values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '{"c.approved": true}', '{"c.approved": "bbbbbbbb-0000-0000-0000-000000000001"}');
insert into public.artifact_versions values
 ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 1, 'v1 text'),
 ('bbbbbbbb-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 3, 'The $62M bid passes the valuation test. Committee decision pending.');
-- the owner makes a decide request; the client snapshot content is replaced by the version's own text
insert into public.review_requests (project_id, user_id, stage_id, version_id, criterion_id, ask, reviewer_name, snapshot, token)
values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'committee', 'bbbbbbbb-0000-0000-0000-000000000003', 'c.approved', 'decide', 'Dana Lee',
        '{"project_title":"Northline","stage_label":"Committee Recommendation","approval":"I approve this recommendation","content":"FORGED"}', repeat('t', 43));
select version_number, snapshot->>'content' as content from public.review_requests;
-- anyone reads it
select public.review_open(repeat('t', 43)) ->> 'content' as opened, public.review_open('short') is null as short_is_null;
-- signed out: refused
do $$ begin perform public.review_respond(repeat('t', 43), 'declined', 'x', ''); raise exception 'should have refused'; exception when insufficient_privilege then raise notice 'signed out refused: ok'; end $$;
-- the owner may change only revoked_at
do $$ begin update public.review_requests set message = 'changed'; raise exception 'should have refused'; exception when check_violation then raise notice 'owner edit refused: ok'; end $$;
-- reviewer signs in and declines
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select set_config('request.jwt.claims', '{"email":"Guest@Example.com"}', false);
select public.review_respond(repeat('t', 43), 'declined', 'No headroom for diligence risk', 'Investment committee');
select type, actor, payload->>'version_number' v, payload->>'by' by, payload->>'via' via from public.workflow_events order by seq;
select statement, source_ref->>'via' via from public.project_facts;
select manual_checks, manual_check_versions from public.projects;
select response, responder_name, responder_email from public.review_requests;
-- answered once only
do $$ begin perform public.review_respond(repeat('t', 43), 'approved', '', ''); raise exception 'should have refused'; exception when check_violation then raise notice 'second answer refused: ok'; end $$;
-- an invite naming an email refuses another account, and approval lands on the reviewed version
select set_config('request.jwt.claim.sub', '', false);
insert into public.review_requests (project_id, user_id, stage_id, version_id, criterion_id, ask, reviewer_name, reviewer_email, snapshot, token)
values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'committee', 'bbbbbbbb-0000-0000-0000-000000000003', 'c.approved', 'decide', 'Sam', 'sam@example.com', '{}', repeat('u', 43));
select public.review_open(repeat('u', 43)) ->> 'invited_email' as masked;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
do $$ begin perform public.review_respond(repeat('u', 43), 'approved', '', ''); raise exception 'should have refused'; exception when insufficient_privilege then raise notice 'wrong account refused: ok'; end $$;
select set_config('request.jwt.claims', '{"email":"sam@example.com"}', false);
select public.review_respond(repeat('u', 43), 'approved', '', '');
select manual_checks, manual_check_versions from public.projects;
-- withdraw, then the link shows nothing
select set_config('request.jwt.claim.sub', '', false);
insert into public.review_requests (project_id, user_id, stage_id, version_id, ask, reviewer_name, snapshot, token)
values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'committee', 'bbbbbbbb-0000-0000-0000-000000000003', 'view', 'Reader', '{}', repeat('w', 43));
update public.review_requests set revoked_at = now() where token = repeat('w', 43);
select public.review_open(repeat('w', 43)) ->> 'revoked' as revoked, public.review_open(repeat('w', 43)) ->> 'content' as content_after_withdraw;
-- a version from another project is refused
do $$ begin insert into public.review_requests (project_id, user_id, stage_id, version_id, ask, snapshot, token) values ('aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'x', 'bbbbbbbb-0000-0000-0000-000000000003', 'view', '{}', repeat('z', 43)); raise exception 'should have refused'; exception when check_violation or foreign_key_violation then raise notice 'foreign version refused: ok'; end $$;
