-- L-496 (9 Dec, a client's Lakeside review link): a reviewer sent v2 answered after v3 was saved, and nothing told
-- either side. review_open now returns the stage's current version number, so the reviewer page can say a newer one
-- exists; review_respond records whether the answer was on an older version (`on_older`, `current_version_number`)
-- on its `review_answered` event and in the fact it writes. The answer still lands on the version the reviewer saw.
-- Replaces both functions with the same arguments, return types and grants. No table change. Idempotent.

create or replace function public.review_open(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  r public.review_requests;
  mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
  shown boolean;
  hidden boolean;
  current_n integer;
begin
  if p_token is null or char_length(p_token) < 32 then
    return null;
  end if;
  select * into r from public.review_requests where token = p_token;
  if not found then
    return null;
  end if;
  shown := r.revoked_at is null and (r.open_to = 'link' or (auth.uid() is not null and mail = lower(r.reviewer_email)));
  hidden := r.revoked_at is null and not shown;
  -- The stage's current version, so the reviewer is told when a newer one exists than the one they were sent (L-496).
  if not hidden then
    select max(v.version_number) into current_n
      from public.artifact_versions v
     where v.artifact_id = (select s.artifact_id from public.artifact_versions s where s.id = r.version_id);
  end if;
  return jsonb_build_object(
    'project_title', case when hidden then null else r.snapshot ->> 'project_title' end,
    'stage_label', case when hidden then null else r.snapshot ->> 'stage_label' end,
    'approval', case when hidden then null else r.snapshot ->> 'approval' end,
    'version_number', r.version_number,
    'current_version_number', case when hidden then null else coalesce(current_n, r.version_number) end,
    'saved_at', case when hidden then null else r.snapshot ->> 'saved_at' end,
    'content', case when shown then r.snapshot ->> 'content' else null end,
    'ask', r.ask,
    'kind', r.kind,
    'open_to', r.open_to,
    'restricted', hidden,
    'message', case when shown then r.message else '' end,
    'reviewer_name', case when hidden then null else r.reviewer_name end,
    'invited_email', public.review_masked_email(r.reviewer_email),
    'sent_at', r.created_at,
    'revoked', r.revoked_at is not null,
    'response', case when hidden then null else r.response end,
    'response_note', case when hidden then null else r.response_note end,
    'responder_name', case when hidden then null else r.responder_name end,
    'responded_at', case when hidden then null else r.responded_at end
  );
end;
$$;

create or replace function public.review_respond(p_token text, p_decision text, p_note text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
  r public.review_requests;
  who text;
  note text := nullif(btrim(left(coalesce(p_note, ''), 2000)), '');
  stage_label text;
  approval text;
  verb text;
  current_n integer;
  older boolean;
begin
  if uid is null then
    raise exception 'Sign in to answer this review.' using errcode = '42501';
  end if;
  select * into r from public.review_requests where token = p_token for update;
  if not found or p_token is null or char_length(p_token) < 32 then
    raise exception 'This review link does not exist.' using errcode = 'P0002';
  end if;
  if r.revoked_at is not null then
    raise exception 'The sender withdrew this review link.' using errcode = 'check_violation';
  end if;
  if r.response is not null then
    raise exception 'This review was already answered.' using errcode = 'check_violation';
  end if;
  if r.ask = 'view' then
    raise exception 'This link is to read only.' using errcode = 'check_violation';
  end if;
  if (r.ask = 'decide' and p_decision not in ('approved', 'declined'))
     or (r.ask = 'comment' and p_decision <> 'commented') then
    raise exception 'That answer is not what this review asks for.' using errcode = 'check_violation';
  end if;
  if r.reviewer_email is not null and lower(r.reviewer_email) <> mail then
    raise exception 'This review is for %. Sign in with that account to answer it.', public.review_masked_email(r.reviewer_email) using errcode = '42501';
  end if;

  who := left(coalesce(nullif(btrim(p_name), ''), nullif(r.reviewer_name, ''), nullif(mail, ''), 'The reviewer'), 120);
  who := upper(left(who, 1)) || substr(who, 2);
  -- "Shipping Schedule v1 v2": a name that carries its own number is said without it.
  stage_label := regexp_replace(coalesce(nullif(r.snapshot ->> 'stage_label', ''), r.stage_id), '\s+v[0-9]+$', '', 'i');
  note := nullif(regexp_replace(coalesce(note, ''), '[.!?…]+$', ''), '');
  approval := coalesce(r.snapshot ->> 'approval', '');

  -- The stage's current version as the reviewer answers: a newer one may have been saved since the link was sent.
  select max(v.version_number) into current_n
    from public.artifact_versions v
   where v.artifact_id = (select s.artifact_id from public.artifact_versions s where s.id = r.version_id);
  older := coalesce(current_n, r.version_number) > r.version_number;

  perform set_config('pm.review_respond', 'on', true);
  update public.review_requests
     set response = p_decision, response_note = note, responder_user_id = uid,
         responder_email = nullif(mail, ''), responder_name = who, responded_at = now()
   where id = r.id;
  perform set_config('pm.review_respond', 'off', true);

  -- The answer on the record of the project, as the reviewer's.
  verb := case p_decision when 'approved' then 'approved' when 'declined' then 'declined' else 'commented on' end;
  insert into public.workflow_events (project_id, user_id, type, stage_id, actor, reason, payload)
  values (r.project_id, r.user_id, 'review_answered', r.stage_id, 'user',
          left(format('%s %s %s v%s in their review', who, verb, stage_label, r.version_number), 300),
          jsonb_build_object('review_id', r.id, 'version_id', r.version_id, 'version_number', r.version_number,
                             'decision', p_decision, 'by', who, 'by_email', nullif(mail, ''), 'note', coalesce(note, ''),
                             'criterion_id', r.criterion_id, 'on_older', older,
                             'current_version_number', coalesce(current_n, r.version_number)));

  if r.ask = 'decide' and r.criterion_id is not null then
    if p_decision = 'declined' then
      -- The decline, as the page records one (L-347): decided, not approved; an approval given on an
      -- earlier version stays on that version.
      insert into public.workflow_events (project_id, user_id, type, stage_id, actor, reason, payload)
      values (r.project_id, r.user_id, 'approval_declined', r.stage_id, 'user',
              left(format('Declined on v%s by %s in their review', r.version_number, who), 300),
              jsonb_build_object('criterion_id', r.criterion_id, 'version_id', r.version_id, 'version_number', r.version_number,
                                 'by', who, 'note', coalesce(note, ''), 'via', 'review', 'review_id', r.id));
      update public.projects
         set manual_checks = coalesce(manual_checks, '{}'::jsonb) || jsonb_build_object(r.criterion_id, false)
       where id = r.project_id and user_id = r.user_id and coalesce((manual_checks ->> r.criterion_id)::boolean, false);
    else
      -- The approval, on the version the reviewer saw, even when a newer one was saved since.
      update public.projects
         set manual_checks = coalesce(manual_checks, '{}'::jsonb) || jsonb_build_object(r.criterion_id, true),
             manual_check_versions = coalesce(manual_check_versions, '{}'::jsonb) || jsonb_build_object(r.criterion_id, r.version_id::text)
       where id = r.project_id and user_id = r.user_id;
    end if;
    -- The decision as a fact of the project: every prompt reads it, and a change to the facts
    -- reopens what still says otherwise.
    insert into public.project_facts (project_id, user_id, statement, subject, kind, source_kind, source_ref, accepted_by, origin)
    values (r.project_id, r.user_id,
            left(format('%s %s %s v%s ("%s") in their review%s. The decision is recorded on v%s; any approval given on an earlier version stays on that version only.',
                        who, verb, stage_label, r.version_number, approval,
                        case when note is null then '' else ': ' || note end, r.version_number) || case when older then format(' v%s was current when they answered; their answer stays on v%s.', current_n, r.version_number) else '' end, 1000),
            'Decision', 'fact', 'user_edit',
            jsonb_build_object('via', case when p_decision = 'declined' then 'decline' else 'review approval' end,
                               'criterion_id', r.criterion_id, 'version_id', r.version_id, 'stage_id', r.stage_id,
                               'by', who, 'from', 'review', 'review_id', r.id),
            'user', 'user_stated');
  end if;

  return jsonb_build_object('response', p_decision, 'responder_name', who, 'version_number', r.version_number,
                            'on_older', older, 'current_version_number', coalesce(current_n, r.version_number));
end;
$$;

revoke all on function public.review_open(text) from public;
revoke all on function public.review_respond(text, text, text, text) from public;
grant execute on function public.review_open(text) to anon, authenticated;
grant execute on function public.review_respond(text, text, text, text) to authenticated;
