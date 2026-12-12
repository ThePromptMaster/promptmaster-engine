/**
 * Phase 2 relational domain: projects, artifacts, versions, evaluations.
 *
 * Kept separate from types/index.ts, which mirrors the backend's Pydantic
 * schemas by hand. These types mirror database tables instead, and the two
 * shapes diverge deliberately — a version row carries provenance the backend's
 * Iteration does not (parent pointers, restore lineage, per-row ownership).
 */

import type { ThirdPartyItem,
  ModeType,
  LongFormState,
  ContinuitySnapshot,
  WhyThisWorks,
  AuditFinding,
  CritiqueIntensity,
  CritiqueTone,
} from './index';
import type { OutlineDocument } from './outline';

export type ProjectStatus = 'active' | 'finalized' | 'archived';
export type ScoreValue = 'Low' | 'Medium' | 'High';

/** A data file attached to a project (`project_files`); read by code the project runs. */
export interface ProjectFile {
  id: string;
  project_id: string;
  user_id: string;
  name: string;
  path: string;
  content_type: string;
  bytes: number;
  preview: import('@/lib/data/preview').DataPreview;
  created_at: string;
}

/**
 * One accepted fact or requirement (F1, 7 Oct). Recorded once, with where it
 * came from; never edited — a change is a new row that supersedes it.
 */
export interface ProjectFact {
  id: string;
  project_id: string;
  user_id: string;
  statement: string;
  subject: string | null;
  kind: 'fact' | 'requirement';
  source_kind: 'brief' | 'file' | 'chat' | 'user_edit' | 'stage';
  source_ref: Record<string, unknown>;
  accepted_by: 'user' | 'policy';
  /**
   * Where the statement came from, apart from who accepted it: the user's own
   * words, PromptMaster's inference while drafting the brief, or Go's policy
   * (S2b, 18 Oct). Absent on rows read before the column existed.
   */
  origin?: 'user_stated' | 'model_assumed' | 'policy';
  agent_run_id: string | null;
  supersedes: string | null;
  /**
   * A default of one of the project's folders this fact replaces for this
   * project (Sean, 23 Nov). Never a required rule; absent on rows read before
   * the column existed.
   */
  overrides_folder_fact?: string | null;
  retired_at: string | null;
  retired_reason: string | null;
  created_at: string;
}

/** A web source the project saved (`project_sources`, 20 Oct). Never edited; only retired. */
export interface ProjectSource {
  id: string;
  /** Its place in the order sources were saved: [S n] counts in this order. */
  seq: number;
  project_id: string;
  user_id: string;
  url: string;
  title: string;
  /** What the search returned from the page, not the page itself. */
  excerpt: string;
  query: string;
  stage_id: string | null;
  provider: 'openrouter_web';
  origin: 'user' | 'agent';
  agent_run_id: string | null;
  retrieved_at: string;
  retired_at: string | null;
  created_at: string;
}

/** How hard the model is asked to think for a project (`projects.thinking`). */
export type Thinking = 'standard' | 'deep';

export interface Project {
  id: string;
  user_id: string;
  /**
   * The web sources the project saved, current and retired, oldest first.
   * Not a column: joined on in the browser like `facts`; prompts cite the
   * current ones as [S1], [S2], … (20 Oct).
   */
  sources?: ProjectSource[];
  /**
   * Every fact the project has accepted, current and retired, oldest first.
   * Not a column: joined on in the browser like `data_files`, so every prompt
   * built from the project carries the same current facts.
   */
  facts?: ProjectFact[];
  /**
   * The instructions the user applied with "Change it", oldest first. Not a
   * column: derived from the stage versions in the workspace, so every request
   * carries the user's later word (12 Oct; `lib/workflow/applied-instructions.ts`).
   */
  applied_instructions?: import('@/lib/workflow/applied-instructions').AppliedInstruction[];
  /** The sentences the user removed, so they stay out (28 Oct; `removed-text.ts`); not a column. */
  removed_text?: import('@/lib/workflow/removed-text').RemovedText[];
  /** The approvals the user gave, for prompts (`withApprovals`); not a column. */
  approvals?: import('@/lib/workflow/approvals').GivenApproval[];
  /** The reserved approvals not on record for their stage's current text, for prompts (`withApprovals`, L-346); not a column. */
  decisions_pending?: import('@/lib/workflow/pending-decisions').PendingDecision[];
  /** The stages the user left as they were when they took up a change, for prompts (`withLeftAsIs`, L-483); not a column. */
  left_as_is?: { stage: string; version: number; still_says: string; change: string; on: string }[];
  /**
   * The project's sandbox runs that exited cleanly, by id. Not a column:
   * joined on in the browser, so a result called "calculated" can be checked
   * against a run that happened (L-118).
   */
  code_runs?: string[];
  /** The runs that executed, numbered [X n], for every writer and check (L-508). Not a column. */
  runs?: import('@/lib/data/runs-for-request').RunRecord[];
  /**
   * The project's data files. Not a column: joined on in the browser when
   * the project is opened, so everything that is handed the project — stage
   * generation, the Go planner, the code writer — knows what data exists.
   */
  data_files?: ProjectFile[];
  /**
   * The user's other projects this one draws on, as read when it opened
   * (client, 21 Oct, email 5). Not a column: joined on in the browser like
   * `facts`; prompts cite them as [R1], [R2], ….
   */
  references?: import('@/lib/workflow/references').ReferenceMaterial[];
  /**
   * What the project's folders hand down: their rules in force here and their
   * documents (Sean, 23 Nov). Not a column: read in the browser when the
   * project opens, resolved with the project's own facts; undefined when the
   * folders could not be read yet.
   */
  inherited?: import('@/lib/folders/inheritance').Inherited;

  title: string;
  objective: string;
  audience: string;
  constraints: string;
  output_format: string;
  /**
   * Source material the user pasted: facts, figures, background. The
   * objective stays short and authoritative; this can be long (4 Oct: a
   * board-level brief overloaded the objective past its limit).
   */
  context?: string;
  /** A sample of what good looks like (4 Nov); a standard for depth and style, never a source. */
  sample_output?: string | null;
  /** The folder document the standard was taken from (24 Nov), so a newer one can be offered. */
  sample_source?: { document_id: string; name: string; folder: string; created_at: string } | null;
  /** The curated example this project is the sample of (`lib/projects/examples`); nothing drafts on its own there. */
  example_key?: string | null;
  /** What other people wrote, ticked by the user for a briefing. Web access stays off while any is held. */
  third_party?: ThirdPartyItem[];

  mode: ModeType;
  custom_name: string;
  custom_preamble: string;
  custom_tone: string;

  model: string;
  session_facts: string[];
  active_stack_id: string | null;
  constraint_presets: string[];
  format_presets: string[];

  workflow: string;
  /** Pins the exact template version this project started on. */
  workflow_template_id: string | null;
  stage: string;
  status: ProjectStatus;
  /** User-ticked exit criteria, keyed by criterion id. */
  manual_checks: Record<string, boolean>;
  /**
   * Who may decide a routine approval (5 Oct): 'handle' lets Go commit an
   * approval the template marks delegable once it has checked it; 'ask' leaves
   * every approval to the user. The database re-reads it on each commit.
   */
  routine_decisions?: RoutineDecisions;
  /** 20 Oct (Sean: "On and off button?"): whether PromptMaster may search the web for this project. On by default since 22 Oct. */
  web_access?: 'off' | 'on';
  /** May the side chat and a requested draft search the owner's connected accounts (8 Nov, L-203). */
  account_search?: 'off' | 'on';
  /** 14 Oct call ("increase the thinking level"): Deep asks the model to reason at high effort on every call. */
  thinking?: Thinking;
  /** Client, 21 Oct ("pick your language"): the language the work is written in, a two-letter code; English when unset. */
  language?: string;
  /** 14 Oct call: the project's own accent colour (an `ACCENTS` id); null follows the user's choice. */
  accent?: string | null;
  /** The folder it is filed in (client, 21 Oct, email 5); none is Unfiled. */
  folder_id?: string | null;
  /**
   * The stage version each ticked approval was given on, by criterion id
   * (19 Oct). Display only — "approved v3 · current v4".
   */
  manual_check_versions?: Record<string, string>;
  /**
   * 13 Oct: 'stage' — each stage is worked in its recommended mode (Critique
   * as Cold Critic); 'project' — the project's mode on every stage.
   */
  stage_modes?: 'stage' | 'project';
  /** PM-21: the project's critique dials. */
  critique_intensity?: CritiqueIntensity;
  critique_tone?: CritiqueTone;

  /** Bumped by a database trigger on every update; the FR-21 concurrency guard. */
  revision: number;

  archived_at: string | null;
  deleted_at: string | null;
  legacy_session_id: string | null;

  created_at: string;
  updated_at: string;
}

/** The shape the project list needs — deliberately not the whole row. */
export interface ProjectSummary {
  id: string;
  title: string;
  objective: string;
  mode: ModeType;
  workflow: string;
  /** The template version it pins; the list reads the workflow's name from it. */
  workflow_template_id?: string | null;
  /** The curated example this project is the sample of, if any. */
  example_key?: string | null;
  stage: string;
  status: ProjectStatus;
  /** The project's own accent colour, shown on its card. */
  accent?: string | null;
  /** The folder it is filed in, or none (Unfiled). */
  folder_id?: string | null;
  updated_at: string;
  created_at: string;
}

/** Another of the user's projects that a project draws on (client, 21 Oct, email 5). */
export interface ProjectReference {
  id: string;
  project_id: string;
  user_id: string;
  referenced_project_id: string;
  include_facts: boolean;
  position: number;
  created_at: string;
  /** What the reference brings, as it was when taken (31 Oct); null until the first is stored. */
  snapshot?: ReferenceSnapshot | null;
  snapshot_at?: string | null;
}

/** A referenced project's material as it was at `snapshot_at` (31 Oct). */
export interface ReferenceSnapshot {
  title: string;
  objective: string;
  deliverable: string;
  text: string;
  /** Every current fact then; the reference's own switch decides whether they are sent. */
  facts: string[];
  /** When the original was last changed, at the time of the snapshot. */
  updatedAt: string;
  /** The deliverable's version copied, and its approval then (L-368); absent on older snapshots. */
  version?: number | null;
  approval?: string | null;
}

/** One of a user's folders for projects (client, 21 Oct, email 5). */
/** What a folder stands for, used only in wording ("Apply exception to this search"). */
export type FolderKind = 'workspace' | 'client' | 'search' | 'folder';

/**
 * How a workspace lays out its folders (Sean, 26 Nov): `blank`, folders the user
 * names (by location, department, anything); `executive_search`, client › search.
 * Wording only, like `kind`; what carries down never reads it.
 */
export type WorkspaceLayout = 'blank' | 'executive_search';

export interface ProjectFolder {
  id: string;
  user_id: string;
  parent_id: string | null;
  name: string;
  position: number;
  /** Null on folders made before kinds existed: read as a plain folder. */
  kind?: FolderKind | null;
  /** On a workspace: its template. Null on one made before 26 Nov, read as executive search. */
  layout?: WorkspaceLayout | null;
  created_at: string;
  updated_at: string;
}

/**
 * A folder's fact or requirement (Sean, 23 Nov): it carries down to every
 * folder and project below. Append-only like `ProjectFact`.
 */
export interface FolderFact {
  id: string;
  folder_id: string;
  user_id: string;
  statement: string;
  subject: string | null;
  kind: 'fact' | 'requirement';
  /** Nothing below replaces it; only a recorded exception gets round it. */
  required: boolean;
  source_kind: 'typed' | 'note' | 'file';
  source_ref: Record<string, unknown>;
  origin: 'user_stated' | 'model_assumed';
  supersedes: string | null;
  /** An ancestor folder's default this one replaces, here and below. */
  overrides: string | null;
  retired_at: string | null;
  retired_reason: string | null;
  created_at: string;
}

/**
 * A rule that does not apply in one place (a folder and everything below it,
 * or one project), with what applies there instead, who authorised it, how
 * that was confirmed and why (Sean, 23 Nov). Revoked by retiring; never edited.
 */
export interface FolderException {
  id: string;
  user_id: string;
  folder_id: string | null;
  project_id: string | null;
  rule_id: string;
  statement: string;
  authorised_by: string;
  how_confirmed: string;
  reason: string;
  from_note: Record<string, unknown>;
  retired_at: string | null;
  retired_reason: string | null;
  created_at: string;
}

/** A folder's rule and something said lower down that cannot both hold, each with its words. */
export interface FolderConflict {
  id: string;
  user_id: string;
  upper_fact_id: string;
  lower_folder_fact_id: string | null;
  lower_project_fact_id: string | null;
  upper_quote: string;
  lower_quote: string;
  explanation: string;
  dismissed_at: string | null;
  created_at: string;
}

/** A document kept on a folder (an agreement, a position spec), as its text. */
export interface FolderDocument {
  id: string;
  folder_id: string;
  user_id: string;
  name: string;
  text: string;
  /** Kept as a template (a contract, a report layout): offered below as a standard to match. */
  is_template?: boolean;
  source_ref: Record<string, unknown>;
  retired_at: string | null;
  retired_reason: string | null;
  created_at: string;
}

/**
 * A soft-deleted project, as the trash view needs it.
 *
 * `deleted_at` is not optional here: the whole point of the view is showing how
 * much of the retention window is left, and a summary that could omit it would
 * let a caller render "Deleted" with no clock beside it.
 */
export interface DeletedProjectSummary extends ProjectSummary {
  deleted_at: string;
}

export interface Artifact {
  id: string;
  user_id: string;
  project_id: string;
  kind: 'output' | 'outline' | 'long_form_document' | 'export';
  name: string;
  /**
   * Which stage owns this artifact. Free text with no FK, because stage ids
   * live inside a workflow template's JSONB. Nullable because the column
   * predates stages; in practice nothing writes null any more — the M1 import
   * filed all 65 legacy artifacts onto single output's `output` stage.
   */
  stage_id: string | null;
  /**
   * A few lines projecting what this stage concluded, written when the stage
   * completes. Feeds the digest that later stages generate against, so prompt
   * size grows with the number of stages rather than the length of the book.
   */
  summary: string | null;
  /** The figures this stage established, and the version they were read from (see lib/workflow/figures.ts). */
  key_figures?: { version_id?: string; figures?: { name: string; value: string; context: string; source?: 'sandbox' }[] } | null;
  current_version_id: string | null;
  version_count: number;
  long_form: LongFormState | null;
  /**
   * The outline's uncommitted working copy (FR-07). Mutable by design: a
   * version row can never be edited in place, so the draft cannot be one.
   */
  outline_draft: OutlineDocument | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface ArtifactVersion {
  id: string;
  user_id: string;
  project_id: string;
  artifact_id: string;

  version_number: number;
  parent_version_id: string | null;

  /** FR-10 provenance. */
  source_operation: string;
  instruction: string;
  system_prompt: string;
  content: string;
  model: string;
  mode: ModeType;
  change_summary: string | null;

  /** Set when this version was produced by restoring an earlier one. */
  restored_from_version_id: string | null;

  finish_reason: string | null;
  user_rating: 'positive' | 'negative' | null;
  continuity_snapshot: ContinuitySnapshot | null;
  /** The colour palette in force when it was made, "<starting>/<palette>"; null follows the current one. */
  colour_scheme?: string | null;
  /** The colour the user chose for this version (an id from VERSION_SWATCHES); null keeps the one it was made with. */
  colour?: string | null;
  /** The background colour the user chose (an id from VERSION_SWATCHES); null follows `colour`. */
  background_colour?: string | null;

  created_at: string;
  /** What it was made with (L-281). Not loaded with the list: read with `getInputsUsed` when asked for. */
  inputs_used?: import('@/lib/folders/inputs-used').InputsUsed | null;
}

export interface Evaluation {
  id: string;
  user_id: string;
  project_id: string;
  version_id: string;

  alignment_score: ScoreValue;
  alignment_explanation: string;
  drift_score: ScoreValue;
  drift_explanation: string;
  clarity_score: ScoreValue;
  clarity_explanation: string;

  completeness_status: string | null;
  completeness_reason: string | null;
  interpretation: WhyThisWorks | null;
  /**
   * FR-11's findings, in the column M1 pre-carved for them.
   *
   * Typed as AuditFinding rather than `unknown[]`: the column has existed
   * since M1, defaulted to `'[]'`, been written empty by `saveEvaluation` and
   * read by nothing. `/api/evaluate-stage-artifact` is what finally fills it,
   * and a row written by an older build is simply an empty array.
   */
  findings: AuditFinding[];

  /** PM-25: null when the evaluator was not asked (older evaluations). */
  further_pass_needed?: boolean | null;
  further_pass_reason?: string | null;

  /** Generated column: alignment === 'Low' || drift === 'High'. */
  needs_realignment: boolean;

  evaluator_model: string;
  source: 'pipeline' | 'restored' | 'manual';
  created_at: string;
}

/** Fields a client may set when creating a project. */
export interface ProjectInput {
  title?: string;
  objective?: string;
  audience?: string;
  constraints?: string;
  output_format?: string;
  context?: string;
  sample_output?: string;
  mode?: ModeType;
  model?: string;
  workflow?: string;
  /** Client, 21 Oct: the language the work is written in. */
  language?: string;
  /** The folder it is filed in from the start, so it follows that folder's rules (Sean, 23 Nov). */
  folder_id?: string | null;
  /** 'project' when the user picked one way of thinking for every step (26 Nov); the column defaults to 'stage'. */
  stage_modes?: 'stage' | 'project';
}

/**
 * Fields a client may patch. Deliberately excludes revision, user_id and the
 * timestamps: revision is owned by a trigger, and letting a caller set it
 * would defeat the concurrency guard it exists to provide.
 */
export type RoutineDecisions = 'ask' | 'handle';

export type ProjectPatch = Partial<
  Pick<
    Project,
    | 'title'
    | 'objective'
    | 'audience'
    | 'constraints'
    | 'context'
    | 'sample_output'
    | 'sample_source'
    | 'output_format'
    | 'mode'
    | 'custom_name'
    | 'custom_preamble'
    | 'custom_tone'
    | 'model'
    | 'session_facts'
    | 'active_stack_id'
    | 'constraint_presets'
    | 'format_presets'
    | 'workflow'
    | 'workflow_template_id'
    | 'stage'
    | 'status'
    | 'manual_checks'
    | 'manual_check_versions'
    | 'routine_decisions'
    | 'web_access'
    | 'account_search'
    | 'third_party'
    | 'thinking'
    | 'language'
    | 'accent'
    | 'stage_modes'
    | 'critique_intensity'
    | 'critique_tone'
  >
>;

/**
 * Why a revision-guarded update returned no rows. Under RLS a zero-row result
 * is ambiguous — stale revision, row not visible, or row deleted — so the
 * caller re-reads to tell them apart. Getting this wrong shows "someone else
 * edited this" for a project that was actually deleted, and users click
 * Overwrite.
 */
export type ConflictReason = 'stale' | 'deleted';

export class ProjectConflictError extends Error {
  constructor(
    readonly reason: ConflictReason,
    /** The current server state, when the row still exists. */
    readonly current: Project | null
  ) {
    super(
      reason === 'deleted'
        ? 'This project was deleted elsewhere.'
        : 'This project was changed in another tab.'
    );
    this.name = 'ProjectConflictError';
  }
}

