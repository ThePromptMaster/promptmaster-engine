-- An approval the user gave, on the version it was given on (30 Nov, Sean's Copper Fern and Pine
-- Bell, L-377): "I found references to human approvals in other timeline entries, but no dedicated
-- entry for the v1 or v3 approval. Show who approved each version and when."
--
-- Until now a tick was a patch to `projects.manual_checks` and nothing else: the approval of v1 was
-- overwritten by the approval of v3, and the history said nothing of either. The event is the user's
-- word (actor user, never a run), names the criterion and the version approved, and is never edited.
-- Go's own approvals under the routine policy stay `criterion_committed`.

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
  'version_shared', 'version_predates_change', 'approval_declined', 'review_answered',
  'approval_given'));

alter table public.workflow_events drop constraint if exists we_given_chk;
alter table public.workflow_events add constraint we_given_chk check (
  type <> 'approval_given'
  or (
    actor = 'user' and agent_run_id is null
    and payload ? 'criterion_id' and payload ? 'version_id'
  )
);
