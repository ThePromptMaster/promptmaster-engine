-- A refused approval names the version it was for (L-466 follow-up, 7 Dec production pass). The rule read the
-- number from the event's own payload; an approval written by hand, without `version_number`, was refused as
-- "v has not been checked". The number now comes from the version itself when the payload does not carry it.
-- Same rule as 20261230000000 otherwise; only how `shown` is found changes.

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

