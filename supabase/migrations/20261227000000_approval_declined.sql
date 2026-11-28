-- A reserved approval the user declined, on the version it was asked of (28 Nov, Sean's Northline
-- acceptance test, L-347): "After the Northline committee declines the $62M bid, someone who missed
-- the update should open the project and see Declined … The original approval should stay on v1."
--
-- Until now an approval was a tick or no tick: a decline was only words in a fact, so the rail kept
-- saying Re-approve and Go kept asking. The event is the user's word (actor user, never a run), names
-- the criterion and the version declined, and says who decided. A later event with `undone` takes it
-- back; a later approval of the same criterion outranks it (read in `lib/workflow/declines.ts`).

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
  'version_shared', 'version_predates_change', 'approval_declined'));

alter table public.workflow_events drop constraint if exists we_declined_chk;
alter table public.workflow_events add constraint we_declined_chk check (
  type <> 'approval_declined'
  or (
    actor = 'user' and agent_run_id is null and payload ? 'criterion_id'
    and (payload ? 'version_id' or (payload ->> 'undone') = 'true')
  )
);
