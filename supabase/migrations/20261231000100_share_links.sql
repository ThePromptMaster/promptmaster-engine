-- Share or hand off (the client's 6 Dec emails 11 and 12; L-484). A link to one exact version, apart from a review:
-- "always opens v4, even after later versions". It is a review request whose kind is 'share' and whose ask is
-- 'view': the snapshot is still copied from the version by the existing trigger, and nothing on it can be answered.
-- Who may open a link is said on the row: anyone with it, or only the signed-in account the invite names.
-- Idempotent, and applies to an empty database (the table is made by 20261227000100_review_requests.sql).

alter table public.review_requests add column if not exists kind text not null default 'review';
alter table public.review_requests add column if not exists open_to text not null default 'link';

alter table public.review_requests drop constraint if exists review_requests_kind_chk;
alter table public.review_requests add constraint review_requests_kind_chk
  check (kind in ('review', 'share') and (kind <> 'share' or ask = 'view'));

alter table public.review_requests drop constraint if exists review_requests_open_to_chk;
alter table public.review_requests add constraint review_requests_open_to_chk
  check (open_to in ('link', 'invited') and (open_to <> 'invited' or reviewer_email is not null));

-- The owner may only withdraw a request; the answer is written by `review_respond` alone. As before, with the
-- link's kind and who may open it among what neither may change.
create or replace function public.review_requests_guard()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('pm.review_respond', true), '') = 'on' then
    if (new.id, new.project_id, new.user_id, new.stage_id, new.version_id, new.version_number, new.criterion_id, new.ask,
        new.reviewer_name, new.reviewer_email, new.message, new.snapshot, new.token, new.created_at, new.revoked_at, new.kind, new.open_to)
       is distinct from
       (old.id, old.project_id, old.user_id, old.stage_id, old.version_id, old.version_number, old.criterion_id, old.ask,
        old.reviewer_name, old.reviewer_email, old.message, old.snapshot, old.token, old.created_at, old.revoked_at, old.kind, old.open_to) then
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
         new.response, new.response_note, new.responder_user_id, new.responder_email, new.responder_name, new.responded_at, new.kind, new.open_to)
        is distinct from
        (old.id, old.project_id, old.user_id, old.stage_id, old.version_id, old.version_number, old.criterion_id, old.ask,
         old.reviewer_name, old.reviewer_email, old.message, old.snapshot, old.token, old.created_at,
         old.response, old.response_note, old.responder_user_id, old.responder_email, old.responder_name, old.responded_at, old.kind, old.open_to) then
    raise exception 'a review request is only ever withdrawn' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- What the link shows, and nothing else of the project. A link open only to the invited account shows its text to
-- that signed-in account alone; anyone else is told whose it is (masked) and sees nothing of the document.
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
begin
  if p_token is null or char_length(p_token) < 32 then
    return null;
  end if;
  select * into r from public.review_requests where token = p_token;
  if not found then
    return null;
  end if;
  shown := r.revoked_at is null and (r.open_to = 'link' or (auth.uid() is not null and mail = lower(r.reviewer_email)));
  return jsonb_build_object(
    'project_title', r.snapshot ->> 'project_title',
    'stage_label', r.snapshot ->> 'stage_label',
    'approval', r.snapshot ->> 'approval',
    'version_number', r.version_number,
    'saved_at', r.snapshot ->> 'saved_at',
    'content', case when shown then r.snapshot ->> 'content' else null end,
    'ask', r.ask,
    'kind', r.kind,
    'open_to', r.open_to,
    'restricted', r.revoked_at is null and not shown,
    'message', case when shown then r.message else '' end,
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

grant execute on function public.review_open(text) to anon, authenticated;
