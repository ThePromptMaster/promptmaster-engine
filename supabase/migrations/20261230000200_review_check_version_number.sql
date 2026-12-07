-- The refusal of a review decision on an unchecked version names the version (7 Dec, L-460).
--
-- `review_requests_needs_check` fires before `review_requests_snapshot` (triggers run by name), so the row's
-- `version_number` is not filled in yet when a client leaves it out, and the refusal read "a check of v0". The
-- number is read from the version itself. Nothing else changes.

create or replace function public.review_request_needs_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  if new.ask <> 'decide'
     or public.version_checked(new.project_id, new.version_id)
     or public.stage_rows_decided(new.project_id, new.stage_id)
     or exists (select 1 from public.artifact_versions v where v.id = new.version_id and v.source_operation = 'example_prewritten') then
    return new;
  end if;
  select v.version_number into n from public.artifact_versions v where v.id = new.version_id;
  raise exception 'Asking for a decision waits for a check of v%: a reviewer approves only a checked version.', coalesce(n, new.version_number)
    using errcode = 'check_violation';
end;
$$;
