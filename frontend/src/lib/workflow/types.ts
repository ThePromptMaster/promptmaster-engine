/**
 * Declarative workflow templates (FR-03).
 *
 * A workflow is DATA, not a code path. Book and Research must run through the
 * same engine and the same components; if either one needs a branch that says
 * `if (workflow === 'book')`, this design has failed.
 *
 * The test of that: 26 stages across two templates, five renderers, zero
 * workflow-specific components.
 */

import type { ModeType } from '@/types';

/**
 * The closed vocabulary FR-04 requires the UI to distinguish: "long-form work
 * visibly distinguishes planning, outlining, drafting, expansion, evaluation,
 * revision and final review". The stage rail groups and colours by this, which
 * is how one component renders both workflows legibly.
 */
export type StageGroup =
  | 'planning'
  | 'outlining'
  | 'drafting'
  | 'expansion'
  | 'evaluation'
  | 'revision'
  | 'final_review';

/**
 * How a stage's artifact is edited. Five renderers cover both workflows —
 * Book's fact-checking table and Research's reproduction table are literally
 * the same component with different columns, which is the sharpest evidence
 * that the engine is genuinely shared.
 */
export type StageRenderer = 'prose' | 'list' | 'outline' | 'long_form' | 'review' | 'assess' | 'outreach';

/**
 * An Assess stage (25 Oct, client: screening pasted profiles in batches): the
 * user pastes items, each is judged against what the earlier stages
 * established, on a scale. Data, so a designed workflow carries its own.
 */
/**
 * An Outreach stage (Sean, 26 Nov: "PromptMaster email workflow from a rough list to sent
 * messages"). One renderer, three parts, each data on the stage:
 * - contacts: the imported list, what was filled in and from where, earlier contact;
 * - message: the standard message with its variables, and an optional follow-up;
 * - drafts: one email per contact, editable, previewed exactly as it goes out.
 */
export interface OutreachSpec {
  part: 'contacts' | 'message' | 'drafts';
}

export interface AssessSpec {
  /** The scale offered before the first batch: a preset id (`lib/workflow/assess.ts`), or levels best first. */
  scale: string | { label: string; tone: 'good' | 'caution' | 'bad' | 'neutral'; meaning?: string }[];
  /** What is pasted, plural, as the paste box names it ("profiles"); absent says "items". */
  item_noun?: string;
  /**
   * A batch to offer in the box, for a curated example's sample (4 Nov). It fills
   * the box and runs nothing; pressing Assess is what spends. Nothing else reads it.
   */
  offered_batch?: string;
}

/**
 * Exit criteria are declarative predicates, never functions.
 *
 * Deliberately excludes anything requiring an LLM call: an exit criterion that
 * depends on a model is an exit criterion that fails at 3am, and blocks a user
 * from advancing for reasons they cannot see or fix.
 */
export type AutoRule =
  | { type: 'artifact_non_empty' }
  | { type: 'min_items'; n: number }
  | { type: 'all_sections_complete' }
  | { type: 'every_item_has_status' }
  /** At least n rows carry one of these statuses — "three works retrieved or verified". */
  | { type: 'min_items_with_status'; n: number; statuses: string[] }
  /** Every row fills these fields — "each hypothesis has a prediction and a disconfirmer". */
  | { type: 'every_item_has_fields'; fields: string[] }
  | { type: 'outline_approved' }
  | { type: 'all_findings_triaged' }
  | { type: 'field_non_empty'; field: string };

export interface ExitCriterion {
  id: string;
  label: string;
  /** 'manual' criteria are user-ticked; 'auto' are computed from project state. */
  check: 'auto' | 'manual';
  rule?: AutoRule;
  /**
   * Unmet blocking criteria are highlighted, but never prevent advancing —
   * "guidance is suggestive, not restrictive". Advancing past one requires a
   * note instead.
   */
  blocking?: boolean;
  /**
   * One plain line saying what the requirement means, shown under it (PM-02).
   * Sean did not know what "add to comparables" asked of him; a checklist
   * item a new user cannot decode is one they cannot satisfy.
   */
  hint?: string;
  /**
   * Manual criteria only: who may satisfy it (Sean, 5 Oct, "Delegated
   * authority and routine approval gates").
   * - 'delegable': a routine decision. Under the project's "Routine decisions:
   *   handle them for me", Go may commit it once validation passes, and the
   *   history says it was committed under that policy.
   * - 'reserved': the user's preferences, judgment or authorization.
   * Absent means reserved: the safe default is the user's.
   */
  authority?: 'delegable' | 'reserved';
  /**
   * A reserved approval the user left to Go (19 Nov): by the words of their brief,
   * or by their answer. Set by `withApprovalsLeftToGo` from the events, never authored.
   */
  leftToGo?: { quote: string; source: 'brief' | 'answer' };
}

export interface ArtifactSpec {
  kind: string;
  cardinality: 'one' | 'many';
  primary?: boolean;
}

export interface RecommendedMode {
  mode: ModeType;
  /** <= 80 chars, matching the Smart Setup rationale convention. */
  reason: string;
}

export interface BranchOption {
  id: string;
  label: string;
  renderer: StageRenderer;
  group: StageGroup;
}

export interface StageTransitions {
  /** null means this stage ends the workflow. */
  default_next: string | null;
  allow_skip: boolean;
  /** Stage ids the user may go back to. Forward work is marked stale, never deleted. */
  allow_return_to: string[];
  /** Present only where the user genuinely chooses a path (Book's stage 8). */
  branch_options?: BranchOption[];
  /**
   * The stage a new round starts from (3 Oct call: work that "is going to go
   * on forever"). Offered as "Start the next round", a return the user makes;
   * Go proposes it and the user starts it, so every round is a check-in.
   */
  loop_to?: string;
}

export interface StageDefinition {
  id: string;
  label: string;
  short_label: string;
  group: StageGroup;
  required: boolean;
  renderer: StageRenderer;
  /** Markdown, shown on entry. Two or three sentences. */
  entry_guidance: string;
  /** Injected into this stage's prompts; not shown to the user. */
  entry_prompt_hint?: string;
  exit_criteria: ExitCriterion[];
  expected_artifacts: ArtifactSpec[];
  recommended_modes: RecommendedMode[];
  /** Offered as radio options when skipping; free text is also allowed. */
  skip_reasons: string[];
  transitions: StageTransitions;
  /** Present on `assess` stages. */
  assess?: AssessSpec;
  /** Present on `outreach` stages: which part of an email campaign the stage holds (26 Nov). */
  outreach?: OutreachSpec;
  /** Added while the project ran (`stage_added`), not part of the pinned template. */
  added?: boolean;
  /**
   * Added because the user asked for it by name (L-401): a record of its own, in order, in every
   * assembled document and export, as the stages the workflow was designed with are.
   */
  asked?: boolean;
}

/**
 * One section of a derived outline.
 *
 * `from_stages` is the whole idea: a paper's structure is a mapping from work
 * already done onto the conventional shape of a write-up. That mapping is a
 * fact about the workflow, not something a model should be asked to invent
 * afresh every time somebody looks at it.
 */
export interface DerivedSectionSpec {
  /**
   * Also the outline item's id, deliberately. Item ids are the lineage binding
   * prose to an outline item, so a derivation re-run after an upstream edit
   * must land on the SAME ids — otherwise every written section detaches
   * itself the moment an earlier stage is touched.
   */
  id: string;
  title: string;
  /** Stage ids this section draws on, in the order their briefs are read. */
  from_stages: string[];
  /** What the section must cover, independent of what upstream produced. */
  guidance: string;
  /**
   * Required sections survive their sources being skipped, carrying an empty
   * brief; optional ones are dropped. A write-up still needs its method
   * section when the method stage is thin, but it does not need a "Related
   * work" heading over nothing at all.
   */
  required: boolean;
}

/**
 * How a `derived` workflow builds its outline (FR-07).
 *
 * Applied by a pure function over this spec and the project's stage artifacts —
 * no model call, for the same reason exit criteria have none. An outline that
 * comes back different every time you look at it is not a plan, and a paper's
 * section structure is a convention rather than a creative act. It also cannot
 * fail because a model timed out.
 */
export interface DerivedOutlineSpec {
  /** The stage that owns the derived outline: the workflow's drafting stage. */
  stage_id: string;
  sections: DerivedSectionSpec[];
  /** What the full form is called where the user chooses between forms. */
  label?: string;
  description?: string;
  /**
   * A shorter form of the same write-up, for work whose reader wants the
   * answer and the reasons, not a paper (1 Oct, item 31: "the Research
   * workflow sometimes becomes much more academic than the business problem
   * requires", repeating one point across Results, Validation, Discussion,
   * Threats, Interpretation and Conclusion). Fewer sections, each drawing on
   * several stages, so a point is made once.
   */
  compact?: {
    label: string;
    description: string;
    sections: DerivedSectionSpec[];
    /** Words in the project's audience or output format that make this the form to start from. */
    default_when?: string[];
  };
}

export interface WorkflowExecution {
  kind: 'finite' | 'ongoing';
  success_criterion: string;
  stop_conditions: string[];
}

export interface WorkflowTemplate {
  key: string;
  version: number;
  name: string;
  description: string;
  /**
   * Book has explicit Outline and Outline-approval stages; Research derives its
   * outline inside Drafting from the artifacts already gathered. Expressing
   * this as a flag rather than a code branch is what keeps one engine.
   */
  outline_stage: 'explicit' | 'derived' | 'none';
  /**
   * Required when `outline_stage` is 'derived', meaningless otherwise. Routing
   * reads `outline_stage`, never the template key: a second derived workflow
   * has to work without a line of new code.
   */
  derived_outline?: DerivedOutlineSpec;
  /**
   * What the finished thing and its parts are called: "book" and "chapter",
   * "research report" and "section". Data, so no screen names a workflow.
   * Optional: versions published before 2026-10-01 fall back
   * (`deliverableNouns` in labels.ts).
   */
  nouns?: { deliverable: string; unit: string };
  /**
   * Work that investigates rather than writes (Research, Exploration, a
   * generated inquiry workflow): Go may reason, derive, test and compute on
   * it. Set on the template rather than inferred from its key, so a workflow a
   * user generates gets the same moves (3 Oct call).
   */
  inquiry?: boolean;
  /**
   * The start uses this workflow as it stands rather than designing one for the request
   * (Outreach, 26 Nov): its stages hold data a designed workflow could not.
   */
  used_as_is?: boolean;
  /**
   * Whether the work ends after one pass or goes on, and what counts as done
   * (7 Oct; Sean, 6 Oct: "Reaching the final stage should not by itself mean
   * the original objective is satisfied"). Go's planner and its objective
   * check read the success criterion; set by the workflow designer.
   */
  execution?: WorkflowExecution;
  /** Go works within these stages and never adds one (a curated example's shape is the point of it). */
  fixed_stages?: boolean;
  stages: StageDefinition[];
}

// --- runtime state ----------------------------------------------------------

/**
 * PM-13. 'complete' is "completed"; 'completed_with_artifact' is completed
 * with the version that is its evidence; 'skipped' is always intentional (a
 * skip cannot be recorded without a reason); 'blocked' carries why. A stage
 * the user moved past with requirements unmet stays 'in_progress' with
 * `left_open` — advancing does not complete a stage.
 */
export type StageStatus =
  | 'not_started'
  | 'in_progress'
  | 'complete'
  | 'completed_with_artifact'
  | 'skipped'
  | 'blocked'
  | 'stale';

export type BlockKind = 'tool_missing' | 'data_missing' | 'needs_decision';

export interface StageState {
  status: StageStatus;
  entered_at?: string;
  completed_at?: string;
  skipped_reason?: string;
  /** Moved past with requirements unmet ("Continue anyway"). Not complete. */
  left_open?: boolean;
  /** The version that is this stage's evidence of completion. */
  evidence_version_id?: string;
  /** The reason given for moving past it with something required open. */
  left_reason?: string;
  /** The head version when the stage was moved past and left open. */
  left_version_id?: string;
  /**
   * Left open by Go after a repair, on a checked version, for the user's approval (L-407): counted as
   * awaiting approval, where a stage the user moved past is counted as left open.
   */
  awaiting_approval?: boolean;
  /** `inputs` is what the stage had to work with when it was marked stuck (lib/workflow/stage-inputs.ts). */
  blocked?: { kind: BlockKind; reason: string; inputs?: unknown; kinds?: BlockKind[] };
  /** The block that was last cleared, so a stage marked stuck again for the same thing can say so. */
  last_block?: { kind: BlockKind; inputs?: unknown; kinds?: BlockKind[] };
  /**
   * Set when a change to the brief reopened this stage for a recheck (5 Oct):
   * why it may no longer hold, which change did it, and what it was before —
   * so "keep them as they are" can put it back.
   */
  stale?: { reason: string; since: string; was: StageStatus };
}

export interface WorkflowState {
  current_stage_id: string;
  stages: Record<string, StageState>;
  /** PM-14: finished by the user, not by ticking every stage. */
  project_status?: 'active' | 'finalized';
}

/** Both kinds of completed. */
export function isDone(status: StageStatus | undefined): boolean {
  return status === 'complete' || status === 'completed_with_artifact';
}

/**
 * Whether a stage's work is handed to later stages. Done stages, and a stage
 * the user moved past with something unticked: the work is still the work they
 * chose to build on, so dropping it would make it vanish from every later
 * prompt while the rail still shows it. Not a completion — exit criteria and
 * progress keep using `isDone`.
 */
export function carriesForward(state: StageState | undefined): boolean {
  return isDone(state?.status) || (state?.status === 'in_progress' && Boolean(state.left_open));
}

/**
 * Must stay in step with the workflow_events type CHECK constraint. A value
 * the database rejects fails at insert time, which is the worst place to find
 * out — see the seed-drift guard for the same problem solved for templates.
 */
export type WorkflowEventType =
  | 'project_created'
  | 'stage_entered'
  | 'stage_completed'
  | 'stage_skipped'
  | 'stage_returned'
  | 'outline_approved'
  | 'outline_version_created'
  | 'section_written'
  | 'section_regenerated'
  | 'job_enqueued'
  | 'job_failed'
  | 'generation_paused'
  | 'generation_resumed'
  | 'imported_from_session'
  | 'stage_marked_complete'
  | 'stage_advanced'
  | 'stage_blocked'
  | 'stage_unblocked'
  | 'project_finalized'
  | 'project_reopened'
  | 'template_upgraded'
  /**
   * The project moved to another workflow (Sean, 26 Oct: a quick answer taken
   * into the full process). payload: from_template_id, to_template_id,
   * deliverable_stage_id. The log before it is kept; stage state is projected
   * from the events after it (`liveEvents`).
   */
  | 'workflow_switched'
  /** C5: a done stage opened for editing without moving the cursor. Closing it again is stage_marked_complete. */
  | 'stage_reopened'
  /** A revision the commit check refused; moves no state (G1, 6 Oct). */
  | 'revision_refused'
  /** The user set "Routine decisions" (6 Oct); payload.routine_decisions. */
  | 'routine_policy_changed'
  | 'web_access_changed'
  /** Go committed a delegable approval under that policy; payload.criterion_id. */
  | 'criterion_committed'
  /**
   * A sign-off that does not apply to a version (18 Nov, Sean, Executive Search:
   * "I accept any new commitments this brief proposes" on a brief that proposes
   * none). payload: criterion_id, version_id, quote, applies. Recorded by a check
   * of the version (actor system, applies false, with the words that show it) or
   * by the user saying it does apply (actor user, applies true).
   */
  | 'criterion_not_applicable'
  /**
   * A reserved approval left to Go under "handle them for me" (19 Nov, Sean,
   * Equipment Replacement). payload: criterion_id, quote, source ('brief' |
   * 'answer'), undone. By the brief's own words (actor system, with the sentence
   * checked word for word) or the user's answer (actor user); the user takes it
   * back with a later event marked undone (`lib/workflow/left-to-go-approvals.ts`).
   */
  | 'approval_left_to_go'
  /**
   * Which of the project's facts were read against its folders' rules (24 Nov).
   * payload: rules_fp, fact_ids. Written by the browser, never by a run.
   */
  | 'inherited_checked'
  /**
   * Stages that wait on a mismatch between a folder's rule and something said
   * lower down, each with the stage's own words that show it; or a stage the
   * user released (24 Nov). payload: conflict_id, stages?, released?.
   */
  | 'inherited_hold'
  /** The user's record that a stage's version went to someone (26 Nov, L-289). Not stage state. */
  | 'version_shared'
  /**
   * A version a run saved from the brief and facts as they were when its step began, after the user
   * changed them (L-322). payload: made_before_change, affected [{stage_id, reason}] naming that stage
   * alone. Reopens it as a brief change would; written only by that run, and never a brief change.
   */
  | 'version_predates_change'
  /**
   * A reserved approval the user (or the reviewer they sent it to) declined, on the version it was
   * asked of (28 Nov, Sean's Northline; L-347). payload: criterion_id, version_id, version_number,
   * by, note, via ('project' | 'review'), review_id?; or criterion_id + undone. Actor user, never a run.
   * The criterion counts as decided (`declinedNow`), and the approval it replaced stays on its version.
   */
  | 'approval_declined'
  /**
   * A reviewer answered a review link (28 Nov, L-348), written by `review_respond`. payload:
   * review_id, version_id, version_number, decision ('approved' | 'declined' | 'commented'), by,
   * by_email, note, criterion_id. Actor user (the reviewer, a person); never a run.
   */
  | 'review_answered'
  /**
   * The user approved a version (30 Nov, L-377). payload: criterion_id, version_id, version_number,
   * label, by? (who, when the user named someone), note?. Actor user, never a run. The tick on the
   * project says what stands now; this says who approved which version, and when, for good.
   */
  | 'approval_given'
  /**
   * The brief changed (5 Oct). payload: field, kind ('fact' | 'intent' |
   * 'wording'), presentation_only, affected [{stage_id, reason}]. Marks only
   * the affected done stages for recheck.
   */
  | 'brief_changed'
  /** The user kept the stages a brief change reopened; payload.change_at names it. */
  | 'brief_change_dismissed'
  /**
   * Whether the objective is met, judged before Go may say so (7 Oct).
   * payload: outcome, reason, basis_quote, blockers, performed, proposed_next.
   * Moves no state; `objective.ts` reads the latest.
   */
  | 'objective_assessed'
  /**
   * A stage's saved work changed while later stages were done (8 Oct, H1b).
   * payload: version_id, version_number, prior_version_id. Marks every later
   * done stage for recheck, naming the change; written only when there is
   * such work (`laterDoneStages`).
   */
  | 'stage_version_saved'
  /**
   * A stage added while the project runs (25 Oct). payload.stage is its
   * design (`AddedStage`); `effectiveTemplate` puts it in place and the
   * projection enters it. By the user, or by an authorized autonomous run
   * with routine decisions handed to Go.
   */
  | 'stage_added';

export interface WorkflowEvent {
  type: WorkflowEventType;
  stage_id: string;
  /** Never 'model' — see the project_stage_events schema note. */
  actor: 'user' | 'system';
  reason?: string;
  to_stage_id?: string;
  /**
   * Event-specific detail. An outline_approved event carries the
   * outline_version_id it approved — without it the log would record that an
   * approval happened but not what was approved, and drafting could not bind
   * to a version.
   */
  payload?: Record<string, unknown>;
  /** The Go run that recorded it, when one did. */
  agent_run_id?: string;
  created_at: string;
}

/**
 * Everything the exit-criteria evaluator is allowed to look at. Assembled once
 * per render from data already loaded; nothing here triggers a fetch or a
 * model call.
 */
export interface StageContext {
  fields: Record<string, string>;
  /** Per criterion id: a sign-off recorded as not applying to its stage's current version, with the words that show it (18 Nov). */
  notApplicable?: Record<string, { versionId: string; quote: string }>;
  /** Per criterion id: a reserved approval declined on its stage's current text (28 Nov, L-347): decided, not approved. */
  declined?: Record<string, import('./declines').Decline>;
  /** Per stage id: how many items that stage's list artifact holds. */
  itemCounts: Record<string, number>;
  /** Per stage id: items still lacking a status value. */
  itemsMissingStatus: Record<string, number>;
  /** Per stage id: rows whose proposed status can be confirmed as it stands (3 Oct). */
  itemsProposed?: Record<string, number>;
  /** Per stage id, per status value: how many rows carry it. */
  itemStatusCounts?: Record<string, Record<string, number>>;
  /** Per stage id, per field key: rows that leave that field empty. */
  itemFieldGaps?: Record<string, Record<string, number>>;
  artifactNonEmpty: Record<string, boolean>;
  outlineApproved: boolean;
  /**
   * Per long-form stage id: sections in the manuscript it works on and how
   * many are written. Keyed by stage, not a single pair, so the same context
   * is right for whichever stage asks — Go evaluates the current stage while
   * the user may be viewing another.
   */
  sections: Record<string, {
    total: number;
    complete: number;
    /** Titles of written sections cut off at the length limit: written, but not finished (8 Nov). */
    cut?: string[];
  }>;
  /** Per review stage id: findings held and how many carry a status. */
  findings: Record<string, { total: number; triaged: number }>;
  /** Manual criteria the user has ticked, by criterion id. */
  manualChecks: Record<string, boolean>;
  /**
   * Per stage id: the measurable requirements (word ranges, question counts)
   * measured on its saved text (`measurable.ts`, C1). Each is an automatic,
   * blocking check on that stage.
   */
  measured?: Record<string, { id: string; label: string; satisfied: boolean; detail?: string; value?: string }[]>;
  /**
   * Per stage id: limits the stage answers for that code could not count on
   * its saved text — a named part with no heading of its own (4 Nov, Sean:
   * "If a measurement hasn't run, show the limit as unverified"). Shown, never
   * blocking; a model's estimate does not stand in for them.
   */
  unverified?: Record<string, { id: string; label: string; satisfied: boolean; value?: string }[]>;
  /**
   * Per review stage id: rows carried forward or deferred whose text says an
   * objective requirement is unmet (`carriedForwardUnmet`, C2). Each is open
   * work for "Objective met", whatever its row status.
   */
  carriedForward?: Record<string, string[]>;
  /** The same rows with their ids and the note recorded on each (`carriedRows`, 12 Nov). */
  carriedRows?: Record<string, import('./settled-rows').CarriedRow[]>;
  /** Per review stage id: deferred rows that do not block, with why each was deferred (`deferredNotBlocking`). */
  deferred?: Record<string, { row: string; reason: string; settled?: string; superseded?: string }[]>;
  /** Per review stage id: undecided or proposed rows that say a requirement is unmet (`openUnmet`). */
  openUnmet?: Record<string, number>;
  /**
   * Per review stage id: the rows nobody has decided, with their wording
   * (`openFindingRows`). A count alone left Go on a later stage saying "I
   * can't see the Check table, so I can't tell you the finding's number or
   * wording" while that finding was all that kept the project from finishing
   * (1 Nov, Sean, recruitment plan, i11).
   */
  openRows?: Record<string, OpenFindingRow[]>;
  /** Findings that only say a source has to be read in full (17 Nov): research to do, holding nothing up. */
  pendingResearch?: Record<string, OpenFindingRow[]>;
  /**
   * Per stage id: corrections a check accepted that the stage's text does not have yet (`pendingCorrections`, L-505,
   * the client's Cedar Span: "four weekdays" accepted as "four days", and Step dates v1 finished with the old words).
   */
  pendingCorrections?: Record<string, import('./pending-corrections').PendingCorrection[]>;
  /**
   * A change the user recorded with its impact shown first, neither taken up nor left yet (`proposedChange`, L-505,
   * the client's Oak Hall copy: Final handoff v13 was asked for approval while Lender clearance v4, which the change
   * named, still said both objects were pending).
   */
  changeWaiting?: { at: string; stageIds: string[]; now: string[] } | null;
}

/** One undecided review row, as every surface that names it shows it. */
export interface OpenFindingRow {
  /** The row's id in its table ("i11"). */
  id: string;
  /** Its first field: what is wrong. */
  text: string;
  severity?: string;
  suggested_change?: string;
  /** PromptMaster's proposed status, when there is one waiting to be confirmed. */
  proposed?: string;
}

export interface CriterionResult {
  id: string;
  label: string;
  satisfied: boolean;
  blocking: boolean;
  /** An approval the template marks routine: Go may commit it under the routine-decision policy. */
  authority?: 'delegable';
  /** Present when unmet: one line on what is missing. */
  detail?: string;
  /**
   * Evaluated as a box the user ticks, whether authored that way or degraded
   * to it (no rule, an unknown rule, or a count rule on a stage that holds no
   * items). The checklist draws a checkbox from this, not from the authored
   * `check` — otherwise a degraded criterion is a circle nobody can fill.
   */
  manual?: boolean;
  /**
   * Authored as an automatic check but evaluated as a box the user ticks,
   * because it cannot be computed here (no rule, an unknown rule, a count on
   * a stage with nothing to count). The checklist says so on the row (C1).
   */
  degraded?: boolean;
  /** The criterion's plain-language hint, carried through for display. */
  hint?: string;
  /** Met because it does not apply to this version: the words of the version that show it (18 Nov). */
  notApplicable?: string;
  /** Decided by a decline, not an approval: on which version, by whom and why (28 Nov, L-347). */
  declined?: { versionNumber: number; by: string; note: string; at: string; via: 'project' | 'review' };
  /** A reserved approval the user left to Go, and the words that did (19 Nov). */
  leftToGo?: { quote: string; source: 'brief' | 'answer' };
}

export interface StageEvaluation {
  stageId: string;
  criteria: CriterionResult[];
  /** True when nothing blocking is unmet. Advancing anyway is still allowed. */
  canAdvance: boolean;
  unmet: CriterionResult[];
}
