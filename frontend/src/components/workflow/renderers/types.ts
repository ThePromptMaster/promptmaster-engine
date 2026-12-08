import type { PanelStepReporter } from '@/lib/workflow/next-action';
import type { RevisionBrief } from '@/lib/workflow/revision';
import type { StageFailure } from '@/lib/errors/recovery';
import type { StageDefinition } from '@/lib/workflow/types';
import type { StageItem, StageItemSchema } from '@/lib/workflow/stage-artifact';
import type { AssessScale } from '@/lib/workflow/assess';
import type { Evaluation, ArtifactVersion, Project } from '@/types/project';
import type { NewVersion } from '@/lib/supabase/versions';
import type { LongFormState, PMInput } from '@/types';

/**
 * What the drafting renderer needs beyond the common props.
 *
 * It is a separate optional block rather than more top-level fields because
 * drafting is the one renderer whose work outlives the component: it enqueues
 * server jobs, so it needs the project row (for the model and the PMInput the
 * drain will use hours later) and the artifact to write into. Folding those
 * into the shared props would hand every renderer a project it has no business
 * touching.
 */
export interface LongFormContext {
  project: Project;
  artifactId: string | null;
  stageId: string;
  /** The stage artifact's long-form state — the authority on what is written. */
  state: LongFormState | null;
  /** FR-07: the outline version drafting is bound to. */
  approvedOutlineVersionId: string | null;
  /** Ask the workspace to reload the artifact after the server changed it. */
  onRefresh: () => void;
  /**
   * What to tell the user when there is nothing to draft from yet. Worded by
   * the workspace from the template's outline style — the renderer used to say
   * "approve an outline in the outline stage" to Research projects, which have
   * no outline stage.
   */
  emptyHint?: string;
  /**
   * The stage's `entry_prompt_hint` — how this workflow wants a section
   * written. Carried into every section job so the chapter prompt sees it.
   */
  stageHint?: string;
  /** The stage's way of thinking, for its chapter jobs. */
  mode?: PMInput['mode'];
  /**
   * Set on Revision and Editing: the stage rewrites the manuscript drafting
   * wrote, applying the findings accepted in the review stages before it.
   * Null on the drafting stage itself.
   */
  revise?: RevisionBrief | null;
  /** Report the panel's next step, so the stage bar's one primary button takes it (PM-06). */
  onPanelStep?: PanelStepReporter;
  /**
   * Save a snapshot of the manuscript as a version of the artifact that holds
   * it, through the project store — so the version bar and every other reader
   * see it at once rather than after the next reload.
   */
  appendManuscriptVersion?: (version: NewVersion) => Promise<unknown>;
}

/**
 * What an Outreach stage needs beyond the common props (26 Nov). Like the drafting renderer's
 * block: each part reads the others (the drafts are made from the contacts and the message),
 * and saves its own data as a version, through the store, without the fact offers a hand edit
 * of prose gets: this content is a list and a message, not the user's prose.
 */
export interface OutreachContext {
  project: Project;
  /** The latest saved content of each outreach part in the workflow, by part. */
  parts: Partial<Record<'contacts' | 'message' | 'drafts', { stageId: string; content: string | null }>>;
  /** The text of the stage before the first outreach part (the brief), for writing the message. */
  briefText: string;
  save: (stageId: string, content: string, operation: string, summary: string) => Promise<void>;
  /** Throws when the part was saved elsewhere since this page loaded (`save` checks it too). */
  ensureCurrent?: (stageId: string) => Promise<void>;
}

/**
 * The contract every stage renderer implements.
 *
 * Deliberately says nothing about which workflow the stage came from. A
 * renderer that could tell Book from Research would be the first crack in the
 * "one engine, two workflows" claim, so the props carry a stage definition, an
 * item schema and version history — all of which are data — and nothing else.
 *
 * The renderer never talks to Supabase or the API. It reports edits upward and
 * the workspace decides what becomes a version, which is what keeps
 * "generation, autosave and versioning" in one place rather than three.
 */
export interface StageRendererProps {
  stage: StageDefinition;
  /**
   * The chapters as they are now and the saved version that holds them (L-479): an accepted finding whose quoted
   * wording is no longer in them reads "Addressed in Editing v3" on a review that reads the manuscript.
   */
  manuscriptNow?: { label: string; text: string } | null;
  /** The workflow's key, so a system stage's name shows in the interface's language. */
  templateKey?: string;
  /**
   * The workspace draws the stage's actions in one bar with a single primary
   * button (PM-06). When set, renderers keep drafting status and errors but
   * not their own Draft / Regenerate / Evaluate buttons.
   */
  hideStageActions?: boolean;
  /**
   * Unsaved edits, reported upward so "Save changes" can be the primary action
   * and the checklist can say edits do not count yet. `save` performs the same
   * save as the renderer's own button.
   */
  onDirtyChange?: (state: { dirty: boolean; save: () => Promise<void> }) => void;
  /** The shape of one item, for list and review stages. */
  schema: StageItemSchema;

  /** Every version of this stage's artifact, oldest first. */
  versions: ArtifactVersion[];
  /** Scores for the version being viewed, when one was ever stored. */
  evaluation?: Evaluation;
  /** Which version is being *displayed*. Never implies a restore. */
  activeVersionId: string | null;
  onSelectVersion: (versionId: string | null) => void;
  onRestore: (versionId: string) => Promise<void>;

  /** Prose stages: save edited markdown as a new version. */
  onSaveContent?: (content: string) => Promise<void>;
  /** List and review stages: save the whole item array as a new version. */
  onSaveItems?: (items: StageItem[]) => Promise<void>;
  /**
   * Look the rows up in a public index, for a stage whose schema says they can
   * be. Returns the rows as they would be and a sentence saying what was
   * found; the renderer shows them unsaved, for the user to review and save.
   */
  onLookupItems?: (items: StageItem[]) => Promise<{ items: StageItem[]; message: string }>;
  /** Proposals for the rows still without a status, from their own text (3 Oct). Nothing is saved. */
  onProposeStatuses?: (items: StageItem[]) => Promise<{ items: StageItem[]; message: string }>;

  /**
   * Assess stages: judge a pasted batch on the scale and save the table with
   * the new rows appended, as one version. Resolves to a sentence saying what
   * was added (and whether the paste should stay in the box, when a stop saved
   * nothing); rejects with the reason it was not. `batch` continues a paste's
   * leftovers in its own batch (26 Nov).
   */
  onAssessBatch?: (input: { text: string; scale: AssessScale; existing: StageItem[]; batch?: string }) => Promise<{ said: string; keepText: boolean }>;
  /** Who is judging this stage's paste now, and how far it has got (L-284); null when nobody. */
  assessRun?: import('@/lib/workflow/assess-lock').AssessRun | null;
  /** Remembers this viewer's batch view and sort for the stage (26 Nov). */
  assessRunKey?: string | null;
  /** Stops the page's run; what was saved stays. */
  onStopAssess?: () => void;
  /** Outreach stages: the other parts and a save (26 Nov). */
  outreach?: OutreachContext;
  /** A finished Assess stage: open it again for another batch (15 Nov). */
  onReopenForBatch?: () => void;
  /** "Done — summarize": the stage's own Continue, from the table (15 Nov). */
  onFinishAssessing?: () => void;
  /** The label of the stage that summarizes, for the button. */
  nextStageLabel?: string | null;

  /** True while a draft is being generated for this stage. */
  generating: boolean;
  generationError: string | null;
  /** Regenerate. `force` skips the "this would overwrite your edits" guard. */
  onGenerate: (options?: { force?: boolean }) => void;
  onCancelGeneration: () => void;

  /**
   * FR-11: score this stage's artifact. Absent when it cannot be evaluated —
   * an earlier stage being browsed, or a surface with no store behind it.
   *
   * Deliberately shaped like `onGenerate`: a renderer receives the ability to
   * evaluate as data and knows nothing about which workflow it is in.
   */
  onEvaluate?: () => void;
  evaluating?: boolean;
  evaluationError?: string | null;

  /**
   * FR-16: the failure, classified, with the recovery actions that apply to it.
   *
   * Additive rather than a replacement for `generationError`. The string is the
   * floor — a renderer with no classification still shows something — and the
   * classified failure is what carries the code, the action set, and the
   * sentence saying what survived.
   */
  generationFailure?: StageFailure | null;
  evaluationFailure?: StageFailure | null;
  /** Clear a failure without retrying: FR-16's "pause". */
  onDismissFailure?: () => void;
  /** FR-16's "switch configured model". Absent on surfaces with no store. */
  onSwitchModel?: (model: string) => void;
  /**
   * The project's configured model id, so the switcher can show what is set.
   *
   * The id alone rather than the project row: a renderer that could reach the
   * project could reach its workflow, and "no renderer branches on which
   * workflow it is" is a property worth keeping unreachable rather than merely
   * unexercised.
   */
  currentModel?: string;

  /**
   * Browsing an earlier stage. Everything stays readable; nothing is editable,
   * because editing a stage you are only looking at is how work gets lost.
   */
  readOnly: boolean;

  /**
   * The text as shown to read, never as saved or edited (L-364): "Committee decision pending." read
   * as the decision on record when it was made on this text. Absent: the saved text as it is.
   */
  shownText?: (version: { id: string; content: string }) => string;

  /**
   * A finished table whose proposed statuses the user may still confirm
   * without reopening it (L-66): confirming changes no row's text or status.
   */
  canConfirmWhenReadOnly?: boolean;

  /** Present only for `long_form` stages. */
  longForm?: LongFormContext;
}
