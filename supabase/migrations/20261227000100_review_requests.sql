-- One version sent to one reviewer, and their decision back on that version (28 Nov, Sean's
-- emails 4 and 5; L-348). "One test user would request a review of a specific version of the
-- Committee recommendation. A second test user would open the request, see only the material
-- shared with them, and decline the $62M bid. Back in the project, the team should see Declined,
-- who made the decision, and which version it applies to … If a newer draft is saved while the
-- review is open, the response should still land on the version the reviewer actually saw."
--
-- The reviewer is not the project's owner, and every project table stays private to its owner.
-- What the reviewer may read is the snapshot on this row, taken from the version itself when the
-- row is made; they read it and answer through two security-definer functions that check the
-- link's token, never through a policy on the project's tables. Anyone with the link may read;
-- answering needs a signed-in account, and the one the invite names when it names an email.
-- The answer is written by the function: the row, the project's event log, its facts and, for a
-- decision on an approval, the approval itself, all on the version the reviewer saw.

create table if not exists public.review_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  stage_id text not null,
  version_id uuid not null references public.artifact_versions (id) on delete cascade,
  version_number integer not null default 0,
  -- The reserved approval a decide request answers; null for comments or reading.
  criterion_id text,
  ask text not null check (ask in ('decide', 'comment', 'view')),
  reviewer_name text not null default '' check (char_length(reviewer_name) <= 120),
  reviewer_email text check (reviewer_email is null or (char_length(reviewer_email) <= 254 and reviewer_email like '%@%')),
  message text not null default '' check (char_length(message) <= 2000),
  -- What the reviewer sees: the project and stage names, the approval asked, and the version's text.
  snapshot jsonb not null default '{}'::jsonb,
  token text not null unique check (char_length(token) >= 32),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  response text check (response in ('approved', 'declined', 'commented')),
  response_note text check (response_note is null or char_length(response_note) <= 2000),
  responder_user_id uuid,
  responder_email text,
  responder_name text,
  responded_at timestamptz,
  constraint review_requests_project_fk foreign key (project_id, user_id) references public.projects (id, user_id) on delete cascade,
  constraint review_requests_decide_chk check (ask <> 'decide' or criterion_id is not null)
);

create index if not exists review_requests_project_idx on public.review_requests (project_id, created_at);

alter table public.review_requests enable row level security;

drop policy if exists "review_requests_select_own" on public.review_requests;
create policy "review_requests_select_own" on public.review_requests
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "review_requests_insert_own" on public.review_requests;
create policy "review_requests_insert_own" on public.review_requests
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "review_requests_revoke_own" on public.review_requests;
create policy "review_requests_revoke_own" on public.review_requests
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- No delete policy: a request, its answer and its withdrawal stay on record.

-- The snapshot is the version itself, whatever the client sent: "the link opens the exact version
-- they were invited to see". The version must be this project's.
create or replace function public.review_requests_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v record;
begin
  select av.content, av.version_number, av.created_at into v
    from public.artifact_versions av
   where av.id = new.version_id and av.project_id = new.project_id and av.user_id = new.user_id;
  if not found then
    raise exception 'the version sent for review must be one of this project''s' using errcode = 'check_violation';
  end if;
  new.version_number := v.version_number;
  new.snapshot := coalesce(new.snapshot, '{}'::jsonb)
    || jsonb_build_object('content', v.content, 'version_number', v.version_number, 'saved_at', v.created_at);
  new.response := null;
  new.response_note := null;
  new.responder_user_id := null;
  new.responder_email := null;
  new.responder_name := null;
  new.responded_at := null;
  new.revoked_at := null;
  return new;
end;
$$;

drop trigger if exists review_requests_snapshot on public.review_requests;
create trigger review_requests_snapshot
  before insert on public.review_requests
  for each row execute function public.review_requests_snapshot();

-- The owner may only withdraw a request; the answer is written by `review_respond` alone.
create or replace function public.review_requests_guard()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('pm.review_respond', true), '') = 'on' then
    if (new.id, new.project_id, new.user_id, new.stage_id, new.version_id, new.version_number, new.criterion_id, new.ask,
        new.reviewer_name, new.reviewer_email, new.message, new.snapshot, new.token, new.created_at, new.revoked_at)
       is distinct from
       (old.id, old.project_id, old.user_id, old.stage_id, old.version_id, old.version_number, old.criterion_id, old.ask,
        old.reviewer_name, old.reviewer_email, old.message, old.snapshot, old.token, old.created_at, old.revoked_at) then
      raise exception 'an answer changes only the answer' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if old.revoked_at is not null then
    raise exception 'this review link was already withdrawn' using errcode = 'check_violation';
  end if;
  if new.revoked_at is null
     or (new.id, new.project_id, new.user_id, new.stage_id, new.version_id, new.version_number, new.criterion_id, new.ask,
         new.reviewer_name, new.reviewer_email, new.message, new.snapshot, new.token, new.created_at,
         new.response, new.response_note, new.responder_user_id, new.responder_email, new.responder_name, new.responded_at)
        is distinct from
        (old.id, old.project_id, old.user_id, old.stage_id, old.version_id, old.version_number, old.criterion_id, old.ask,
         old.reviewer_name, old.reviewer_email, old.message, old.snapshot, old.token, old.created_at,
         old.response, old.response_note, old.responder_user_id, old.responder_email, old.responder_name, old.responded_at) then
    raise exception 'a review request is only ever withdrawn' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists review_requests_guard on public.review_requests;
create trigger review_requests_guard
  before update on public.review_requests
  for each row execute function public.review_requests_guard();

-- "a.b@example.com" → "a***@example.com": enough for the wrong account to know which one is invited.
create or replace function public.review_masked_email(e text)
returns text
language sql
immutable
as $$
  select case when e is null then null else regexp_replace(e, '^(.)[^@]*(@.*)$', '\1***\2') end;
$$;

-- What the link shows, and nothing else of the project.
create or replace function public.review_open(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  r public.review_requests;
begin
  if p_token is null or char_length(p_token) < 32 then
    return null;
  end if;
  select * into r from public.review_requests where token = p_token;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'project_title', r.snapshot ->> 'project_title',
    'stage_label', r.snapshot ->> 'stage_label',
    'approval', r.snapshot ->> 'approval',
    'version_number', r.version_number,
    'saved_at', r.snapshot ->> 'saved_at',
    'content', case when r.revoked_at is null then r.snapshot ->> 'content' else null end,
    'ask', r.ask,
    'message', case when r.revoked_at is null then r.message else '' end,
    'reviewer_name', r.reviewer_name,
    'invited_email', public.review_masked_email(r.reviewer_email),
    'sent_at', r.created_at,
    'revoked', r.revoked_at is not null,
    'response', r.response,
    'response_note', r.response_note,
    'responder_name', r.responder_name,
    'responded_at', r.responded_at
  );
end;
$$;

-- The answer, on the version the reviewer saw.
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
  stage_label := coalesce(nullif(r.snapshot ->> 'stage_label', ''), r.stage_id);
  approval := coalesce(r.snapshot ->> 'approval', '');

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
                             'criterion_id', r.criterion_id));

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
                        case when note is null then '' else ': ' || note end, r.version_number), 1000),
            'Decision', 'fact', 'user_edit',
            jsonb_build_object('via', case when p_decision = 'declined' then 'decline' else 'review approval' end,
                               'criterion_id', r.criterion_id, 'version_id', r.version_id, 'stage_id', r.stage_id,
                               'by', who, 'from', 'review', 'review_id', r.id),
            'user', 'user_stated');
  end if;

  return jsonb_build_object('response', p_decision, 'responder_name', who, 'version_number', r.version_number);
end;
$$;

revoke all on function public.review_open(text) from public;
revoke all on function public.review_respond(text, text, text, text) from public;
grant execute on function public.review_open(text) to anon, authenticated;
grant execute on function public.review_respond(text, text, text, text) to authenticated;

-- The answer's event type.
alter table public.workflow_events drop constraint if exists we_type_chk;
alter table public.workflow_events add constraint we_type_chk check (type in (
  'project_created', 'stage_entered', 'stage_completed', 'stage_skipped',
  'stage_returned', 'outline_approved', 'outline_version_created',
  'section_written', 'section_regenerated', 'job_enqueued', 'job_failed',
  'generation_paused', 'generation_resumed', 'imported_from_session',
  'stage_marked_complete', 'stage_advanced', 'stage_blocked', 'stage_unblocked',
  'project_finalized', 'project_reopened', 'template_upgraded', 'stage_reopened',
  'revision_refused', 'routine_policy_changed', 'criterion_committed',
  'brief_changed', 'brief_change_dismissed', 'objective_assessed',
  'stage_version_saved', 'web_access_changed', 'stage_added', 'workflow_switched',
  'criterion_not_applicable', 'approval_left_to_go', 'inherited_checked', 'inherited_hold',
  'version_shared', 'version_predates_change', 'approval_declined', 'review_answered'));

alter table public.workflow_events drop constraint if exists we_review_answered_chk;
alter table public.workflow_events add constraint we_review_answered_chk check (
  type <> 'review_answered'
  or (actor = 'user' and agent_run_id is null and payload ? 'review_id' and payload ? 'version_id' and payload ? 'decision')
);
