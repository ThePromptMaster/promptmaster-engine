-- L-484 follow-up (8 Dec): a link open only to the invited account tells anyone else nothing of the project.
-- Replaces review_open from 20261231000100 with the same arguments, return type and grant. Idempotent.

-- What the link shows, and nothing else of the project. A link open only to the invited account shows its text to
-- that signed-in account alone; anyone else is told whose it is (masked) and sees nothing of the document: not its
-- text, and not the project's title, the stage, the approval asked, the reviewer's name or any answer (8 Dec,
-- production pass: 20261231000100 withheld only the text and the note).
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
  return jsonb_build_object(
    'project_title', case when hidden then null else r.snapshot ->> 'project_title' end,
    'stage_label', case when hidden then null else r.snapshot ->> 'stage_label' end,
    'approval', case when hidden then null else r.snapshot ->> 'approval' end,
    'version_number', r.version_number,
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

grant execute on function public.review_open(text) to anon, authenticated;
