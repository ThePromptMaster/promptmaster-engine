-- An approval is given on the stage's newest version only (L-488 follow-up, 10 Dec production pass, Oak Hall
-- f356d2ad): a page that had not seen Final handoff v12, saved in another tab, recorded "Approve and resume" on v11
-- and closed the stage on it. The page's gate compares a press with the versions the page knows; the database now
-- refuses an approval of a version a newer one has followed, and names the newer one. review_respond writes no
-- approval_given (a reviewer's approval stays on the version they saw), so nothing legitimate is refused.
-- Same rule as 20261230000400 otherwise.

create or replace function public.approval_given_needs_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  vid uuid;
  exc text := new.payload->>'exception';
  shown text := new.payload->>'version_number';
  art uuid;
  num integer;
  newest integer;
begin
  if new.type <> 'approval_given' then
    return new;
  end if;
  begin
    vid := (new.payload->>'version_id')::uuid;
  exception when others then
    raise exception 'An approval names the version it approves.' using errcode = 'check_violation';
  end;
  if shown is null then
    select v.version_number::text into shown from public.artifact_versions v where v.id = vid and v.project_id = new.project_id;
  end if;
  shown := coalesce(shown, '');

  -- Only the stage's newest version is approved (10 Dec, Oak Hall: a tab still showing v11 approved it four seconds
  -- after v12 was saved in another). The page refuses a press for another version it knows of; this refuses one it
  -- had not seen.
  select v.artifact_id, v.version_number into art, num from public.artifact_versions v where v.id = vid and v.project_id = new.project_id;
  if art is not null then
    select max(v.version_number) into newest from public.artifact_versions v where v.artifact_id = art;
    if newest > num then
      raise exception 'v% is no longer current: v% was saved since. Open v% to approve it.', num, newest, newest
        using errcode = 'check_violation';
    end if;
  end if;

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

