import type { WebUse } from '@/lib/workflow/web-found';
export type ModeType = 'architect' | 'critic' | 'clarity' | 'coach' | 'therapist' | 'cold_critic' | 'analyst' | 'custom';
export type ScoreLevel = 'Low' | 'Medium' | 'High';
export type Phase = 'input' | 'review' | 'output' | 'realign' | 'summary';

export interface ThirdPartyItem {
  kind: 'calendar_event' | 'email' | 'file' | 'crm_record';
  source: string;
  title: string;
  text: string;
  /** When it was sent, happens or last changed, as the account gave it (7 Nov). */
  when?: string;
}

export interface PMInput {
  objective: string;
  audience: string;
  constraints: string;
  output_format: string;
  /** The user's source material — facts, figures, background — kept apart from the objective. */
  context?: string;
  /** A sample of what good looks like (4 Nov): matched for depth and style, never a source. */
  sample_output?: string;
  /** What other people wrote, ticked by the user: evidence, never their word (`project_context.third_party_block`). */
  third_party?: ThirdPartyItem[];
  /** Accepted facts and requirements, current only, each with its source (F1, 7 Oct). */
  /**
   * The project's own facts, then the rules its folders hand down (Sean, 23
   * Nov): `scope` names the folder, `required` marks a rule only an exception
   * gets round, `replaces_default` the folder default a fact replaces here.
   */
  facts?: { statement: string; subject: string; kind: 'fact' | 'requirement'; source: string; replaces?: string; origin?: string; scope?: string; required?: boolean; replaces_default?: string; exception?: string; unresolved_with?: string }[];
  /** Saved web sources, cited as [S1]… in this order (20 Oct). */
  /** What code PromptMaster ran for the project, cited [X n] (L-508). */
  runs?: import('@/lib/data/runs-for-request').RunBrief[];
  /** Buttons the page offers the user, by label (L-510). */
  page_controls?: string[];
  sources?: { url: string; title: string; excerpt: string; retrieved: string }[];
  /** Instructions the user applied with "Change it", oldest first (12 Oct): their later word. */
  user_instructions?: { stage: string; version: number; instruction: string }[];
  /** 28 Oct: sentences the user removed from the work, which must not come back. */
  removed_text?: { stage: string; sentence: string }[];
  /** 25 Oct: the approvals the user gave, so no stage or check calls them unresolved. */
  approvals?: { stage: string; approval: string; version: number; current: number; choice?: string; by_policy?: boolean }[];
  /** 28 Nov (L-346): the reserved approvals not on record for their stage's current text. */
  decisions_pending?: { stage: string; approval: string; approver: string; given_on: number; current: number; declined_on?: number; declined_by?: string; declined_note?: string }[];
  /** Stages the user left as they were when they took up a change (L-483). */
  left_as_is?: { stage: string; version: number; still_says: string; change: string; on: string }[];
  /** The stage this request writes or revises (6 Dec, L-451): only that stage states its own pending approval. */
  writing_stage?: string;
  /** The user's other projects this one draws on, cited as [R1]… (client, 21 Oct, email 5). */
  references?: ReferencedProject[];
  mode: ModeType;
  custom_name?: string;
  custom_preamble?: string;
  custom_tone?: string;
  session_facts?: string[];
  /** PM-21: how hard critique looks, and how it is worded — independent. */
  critique_intensity?: CritiqueIntensity;
  critique_tone?: CritiqueTone;
  /** The language the work is written in (client, 21 Oct); also sent as a header. Saved with background jobs. */
  language?: string;
}

/** Another project's material as a prompt receives it; mirrors `ReferencedProject` in schemas.py. */
export interface ReferencedProject {
  title: string;
  objective: string;
  deliverable: string;
  excerpt: string;
  facts: string[];
}

export type CritiqueIntensity = 'light' | 'standard' | 'rigorous';
export type CritiqueTone = 'gentle' | 'neutral' | 'direct';

export interface AssembledPrompt {
  system_prompt: string;
  user_prompt: string;
  scaffolding_notes: string;
}

export interface DimensionScore {
  score: ScoreLevel;
  explanation: string;
}

export interface CompletenessResult {
  status: 'complete' | 'incomplete';
  reason: string;
}

export interface EvaluationResult {
  alignment: DimensionScore;
  drift: DimensionScore;
  clarity: DimensionScore;
  completeness?: CompletenessResult | null;
  interpretation?: WhyThisWorks | null;
  /** The check could not run; the scores are placeholders (2 Nov). Never recorded. */
  failed?: boolean;
  failure?: string | null;
  /**
   * FR-11: the specific defects this evaluation found.
   *
   * Same shape as AuditFinding on purpose — `evaluations.findings jsonb` was
   * pre-carved for it. Empty for the four-call iteration pipeline, which never
   * asks for findings; populated by `/api/evaluate-stage-artifact`.
   */
  findings?: AuditFinding[];
  /** PM-25: the evaluator's answer to "would another AI pass materially help?". Null = not asked. */
  further_pass_needed?: boolean | null;
  further_pass_reason?: string;
}

export type UserRating = 'positive' | 'negative';

export interface ContinuitySnapshot {
  completed_topics: string[];
  current_topic: string | null;
  key_definitions: string[];
  next_topic_hint: string | null;
}

export interface OutlineSection {
  id: string;
  title: string;
  abstract: string;
  status: 'pending' | 'writing' | 'complete' | 'error';
  content: string;
  revision: number;
  finish_reason: string | null;
  error: string | null;
  generated_at: string | null;
  /**
   * FR-07: the approved outline this section was written against.
   *
   * `write_long_form_section` has stamped it since the job writes landed; it
   * was simply absent from this type, which is why the outline editor could not
   * tell which prose was written against a superseded outline.
   */
  outline_version_id?: string | null;
}

export type LongFormStateName =
  | 'outlining'
  | 'review_outline'
  | 'writing'
  | 'paused'
  | 'complete';

export interface LongFormState {
  state: LongFormStateName;
  current_section_index: number;
  outline: OutlineSection[];
  continuity_snapshot: ContinuitySnapshot | null;
  started_at: string;
  completed_at: string | null;
  /** Written sections an approved plan dropped: kept, so "Put it back" returns their text (8 Nov). */
  retired?: OutlineSection[];
}

export interface DetectLongFormResponse {
  is_long_form: boolean;
  suggested_section_count: number;
  reason: string;
}

export interface GenerateOutlineResponse extends WebUse {
  outline: OutlineSection[];
}

export interface GenerateSectionResponse {
  content: string;
  finish_reason: string;
  new_snapshot: ContinuitySnapshot;
}

export interface Iteration {
  iteration_number: number;
  prompt_sent: string;
  system_prompt_used: string;
  output: string;
  mode: ModeType;
  evaluation: EvaluationResult | null;
  trigger_source?: string | null;
  user_rating?: UserRating | null;
  summary?: string | null;
  /** FR-10: the model that produced this iteration (mirrors schemas.Iteration). */
  model_used?: string;
  continuity_snapshot?: ContinuitySnapshot | null;
}

export interface PromptTemplate {
  template_id: string;
  name: string;
  created_at: string;
  mode: ModeType;
  audience: string;
  constraints: string;
  output_format: string;
  objective_hint: string;
  custom_name: string;
  custom_preamble: string;
  custom_tone: string;
}

export interface Session {
  session_id: string;
  created_at: string;
  objective: string;
  audience: string;
  constraints: string;
  output_format: string;
  mode: ModeType;
  model: string;
  iterations: Iteration[];
  finalized: boolean;
  long_form?: LongFormState | null;
}

export interface ModeConfig {
  display_name: string;
  tagline: string;
  tone: string;
}

export interface SessionSummary {
  session_id: string;
  objective: string;
  mode: string;
  iterations: number;
  created_at: string;
  finalized: boolean;
}

export interface TemplateSummary {
  template_id: string;
  name: string;
  mode: string;
  audience: string;
  created_at: string;
}

// Flow Trigger types — book concepts from Ch1 S13-S14, Ch4 S10, Ch6 S3
export type FlowTriggerType =
  | 'challenge'
  | 'self_audit'
  | 'reframe'
  | 'drift_alert'
  | 'refine_shorter'
  | 'refine_technical'
  | 'refine_concrete'
  | 'refine_angle'
  | 'refine_cautious';

export type FlowInspectType =
  | 'check_intent'
  | 'confirm_understanding'
  | 'analyze_pattern'
  | 'ask_questions';

export type FlowInspectResult =
  | { kind: 'check_intent'; text: string }
  | { kind: 'confirm_understanding'; text: string }
  | { kind: 'analyze_pattern'; text: string }
  | { kind: 'ask_questions'; questions: string[] };

// --- Chat / conversation types ---

export type ChatRole = 'user' | 'assistant';

export interface ChatMessage {
  id: string;
  iteration_number: number;
  role: ChatRole;
  content: string;
  created_at: string;
}

/** Where the user is: mirrors `ChatContext` in backend/promptmaster/page_context.py. */
export interface ChatContext {
  stage_label: string;
  stage_instruction: string;
  workflow_label: string;
  workflow_stages: string[];
  /** Each stage's status in words, in the same order as `workflow_stages` (26 Nov). */
  workflow_stage_status?: string[];
  prior_stages: StageDigestEntry[];
  outline: string;
  manuscript: string;
  /** Which saved version the manuscript is ("Drafting v2"), or that it is newer than any (L-515). */
  manuscript_label?: string;
  /** null when not known; [] when the page has none. */
  buttons: { label: string; where: string; does?: string }[] | null;
  /** The latest Go run as recorded; null when there has been none (7 Oct). */
  go_run?: {
    status: string;
    policy: string;
    stop_reason: string;
    steps: { action: string; status: string; execution_label: string | null; block_kind: string | null; output: string; stage?: string; running_minutes?: number }[];
    objective: string;
    /** What Go is asking, one item per question (31 Oct). */
    questions?: string[];
    /** Read from the database when the user asked (5 Nov), with how far along it is and how recently it moved. */
    from_record?: boolean;
    moves?: number;
    cost_usd?: number | null;
    last_activity_minutes?: number | null;
    /** What Go says it is doing now, and on which stage, from the tab driving it (26 Nov). */
    progress?: string;
    current_stage?: string;
  } | null;
  /**
   * What the whole project has cost, read the way the piggy bank reads it (26 Nov, Sean:
   * "It reads the cost way less than what the piggy bank says"). Null when it could not be read.
   */
  project_cost?: { usd: number | null; calls: number; unpriced: number } | null;
  /** False when the run record could not be read for this reply, so `go_run: null` does not mean no run. */
  go_run_read?: boolean;
  /** The files in the project's Data panel (5 Nov: the chat said there were none). */
  /** `passages`: the parts of a document that bear on the question, "[name, lines 12–19]\ntext" (L-481). */
  files?: { name: string; note: string; passages?: string[] }[];
  /** The stage's status as the page shows it (31 Oct). */
  stage_status?: string;
  /** The stage's latest versions, oldest first, the one on screen marked (31 Oct). */
  versions?: { number: number; made_by: string; cut_off: boolean; shown: boolean }[];
  /** What code measured on the version on screen ("Email: at most 200 words: 170 words"). */
  measured?: string[];
  measured_version?: number;
  /** What changed on the page since the chat's last reply (31 Oct, `chat-changes.ts`). */
  changes?: string[];
}

export interface ChatMessageRequest {
  inputs: PMInput;
  active_iteration: Iteration;
  chat_history: ChatMessage[];
  user_message: string;
  iteration_history?: Iteration[];
  model?: string;
  context?: ChatContext;
  /** The project's Web access switch (22 Oct): on, the chat may search the web. */
  web_access?: 'on' | 'off';
  /** The project's "Search my accounts" switch (8 Nov, L-203). */
  account_search?: 'on' | 'off';
  /** What the user attached to this message (5 Nov). */
  attachments?: { name: string; text?: string; image?: string; not_read?: boolean }[];
}

export interface ChatMessageResponse {
  assistant_message: ChatMessage;
  /** What the chat searched the web for; "" when it did not search. */
  web_query?: string;
  /** The search's sources not yet on record, numbered after the saved ones: to be saved. */
  web_sources?: { url: string; title: string; excerpt: string }[];
  /** A search was wanted but failed; the reply used only the project. */
  web_note?: string;
  /** What the chat searched the person's accounts for, what it opened, or why it couldn't (8 Nov). */
  account_query?: string;
  account_items?: ThirdPartyItem[];
  account_note?: string;
}

export interface ApplyToAnswerRequest {
  /** The project's Web access switch: on, the work searches the web first when it needs outside facts (22 Oct). */
  web_access?: 'on' | 'off';
  inputs: PMInput;
  active_iteration: Iteration;
  chat_history: ChatMessage[];
  iteration_number: number;
  iteration_history?: Iteration[];
  model?: string;
}

export interface SaveAsNewVersionRequest {
  /** The project's Web access switch: on, the work searches the web first when it needs outside facts (22 Oct). */
  web_access?: 'on' | 'off';
  inputs: PMInput;
  active_iteration: Iteration;
  chat_history: ChatMessage[];
  iteration_number: number;
  iteration_history?: Iteration[];
  model?: string;
  context?: ChatContext;
}

export interface IterationFromConversationResponse extends WebUse {
  iteration: Iteration;
  suggestions: string[];
  /** Continue-document only: "length" when the text is still cut off. */
  finish_reason?: string | null;
}

export interface ContinueDocumentRequest {
  /** The project's Web access switch: on, the work searches the web first when it needs outside facts (22 Oct). */
  web_access?: 'on' | 'off';
  inputs: PMInput;
  incomplete_iteration: Iteration;
  iteration_number: number;
  iteration_history?: Iteration[];
  model?: string;
}

// --- Smart Setup types ---

export interface SetupRationale {
  mode: string;
  audience: string;
  constraints: string;
  output_format: string;
}

export type WorkflowKey = 'book' | 'research' | 'single_output' | 'exploration' | 'assessment' | 'email_outreach';

export interface SetupSuggestion {
  mode: ModeType;
  audience: string;
  constraints: string;
  output_format: string;
  rationale: SetupRationale;
  /** PM-09: the workflow that fits the objective, and why. */
  workflow: WorkflowKey;
  workflow_reason: string;
}

export interface GuideAnswer {
  question: string;
  answer: string;
}

export interface GuideQuestion {
  id: string;
  question: string;
  why: string;
  options: string[];
  /** The options are not mutually exclusive: several may apply at once. */
  multi?: boolean;
}

export interface GenerateSetupRequest {
  objective: string;
  model?: string;
  /** Answers from the "Guide me" path. */
  answers?: GuideAnswer[];
  /** What was attached on the start screen, as text. */
  material?: string;
  /** The new project's Web access: on, the setup never says there is no web (22 Oct). */
  web_access?: 'on' | 'off';
}

export interface GuideQuestionsResponse {
  questions: GuideQuestion[];
}

export interface GenerateSetupResponse {
  suggestion: SetupSuggestion;
}

// --- Output Polish types ---

export interface WhyThisWorks {
  label: 'Why this works' | 'What to improve';
  bullets: string[];
}

export interface AuditFinding {
  id: string;
  category: string;
  summary: string;
  suggested_change: string;
}

export interface AuditFindingsRequest {
  inputs: PMInput;
  current_output: string;
  iteration_history?: Iteration[];
  model?: string;
}

export interface AuditFindingsResponse {
  findings: AuditFinding[];
}

export interface ApplyAuditRequest {
  /** The project's Web access switch: on, the work searches the web first when it needs outside facts (22 Oct). */
  web_access?: 'on' | 'off';
  inputs: PMInput;
  source_iteration: Iteration;
  findings: AuditFinding[];
  iteration_number: number;
  iteration_history?: Iteration[];
  model?: string;
}

/**
 * FR-09: apply accepted recommendations to a stage's artifact. One LLM call.
 *
 * `findings` is the recommendation list cast to `AuditFinding` by
 * `asFinding()` in `lib/workflow/combine.ts` — which is why the backend needs
 * no new prompt text, and why the combined instruction shown in the preview
 * dialog is the one spliced into the prompt.
 */
export interface ApplyRecommendationsRequest {
  /** The earlier stages as the stage's writer saw them, read-only (6 Dec, L-452). */
  digest?: StageDigestRequest;
  /** One part of a long text that reports on the rest: the whole document, read-only (5 Nov). */
  whole_text?: string;
  /** The project's Web access switch: on, the work searches the web first when it needs outside facts (22 Oct). */
  web_access?: 'on' | 'off';
  inputs: PMInput;
  /** The artifact as stored — Markdown for prose, the item document otherwise. */
  content: string;
  findings: AuditFinding[];
  model?: string;
}

export interface ApplyRecommendationsResponse extends WebUse {
  content: string;
  /** What the writer said to the user, taken off the work by the backend (20 Nov); '' or absent when nothing. */
  note_to_user?: string;
  /** The findings block that was sent. Stored as the new version's FR-10 instruction. */
  instruction: string;
  finish_reason: string;
}

// --- Custom Modes ---

export interface CustomMode {
  id: string;
  user_id?: string;
  name: string;
  preamble: string;
  tone: string;
  created_at: string;
  updated_at: string;
}

export interface CustomModeInput {
  name: string;
  preamble: string;
  tone: string;
}

// --- Stage artifacts (POST /api/generate-stage-artifact) ---
//
// Mirrors backend/promptmaster/schemas.py. One request shape covers every
// stage of every workflow: the difference between an Audience stage and a
// fact-check stage is the descriptor and the item schema, both of which are
// template data.

export interface StageDigestEntry {
  stage_id: string;
  label: string;
  summary: string;
  /** The latest saved version in full, within the digest's budget (digest.ts). */
  text?: string;
  version?: number;
  truncated?: boolean;
}

export interface StageDigestRequest {
  /** This stage's own text holds the work now; the manuscript is the earlier draft (5 Nov). */
  manuscript_is_earlier?: boolean;
  objective: string;
  audience: string;
  prior_stages: StageDigestEntry[];
  /** Drafted chapters, for stages after drafting only. */
  manuscript?: string;
  /** Figures earlier stages established, each exactly as that stage wrote it. */
  figures?: { stage: string; name: string; value: string; context: string }[];
  /** The project's data files: name, shape and first rows. */
  data_files?: { name: string; kind: string; columns: string[]; sample: string[][]; rows: number }[];
}

export interface StageDescriptorRequest {
  id: string;
  label: string;
  renderer: 'prose' | 'list' | 'outline' | 'long_form' | 'review' | 'assess' | 'outreach';
  entry_prompt_hint: string;
  artifact_kind: string;
  /**
   * What would make this stage's artifact acceptable, sent for evaluation.
   *
   * The engine still decides transitions with pure predicates — this is the
   * bar the artifact was written to, told to a judge, not a gate handed to a
   * model. Optional so generation callers need not send it.
   */
  exit_criteria?: { id: string; label: string; blocking: boolean }[];
}

export interface StageItemSchemaRequest {
  item_label: string;
  fields: { key: string; label: string; hint?: string; max_chars?: number | null }[];
  min_items: number;
  max_items: number;
  /** Who may set which status; the server keeps a model's status only where this allows. */
  statuses?: { value: string; label: string; requires_reason: boolean; model_may_set: boolean; model_may_propose?: boolean; model_default: boolean; explain?: string }[];
}

/** One thing to do about a side-chat answer (POST /api/suggest-actions). */
export interface ReplyAction {
  label: string;
  kind: 'revise' | 'row_updates' | 'add_rows' | 'record_facts' | 'add_rows_to';
  /** `add_rows_to`: the other stage the new rows are for, by its name (L-481). */
  stage?: string;
  instruction?: string;
  updates?: { id: string; status?: string; reason?: string; fields?: Record<string, string> }[];
  rows?: Record<string, string>[];
  /** `record_facts`: facts the user supplied, recorded only on confirmation (F3, 7 Oct). */
  facts?: { statement: string; subject?: string; kind?: 'fact' | 'requirement'; replaces?: string; reported?: boolean }[];
}

export interface SuggestActionsRequest {
  inputs: PMInput;
  stage_label: string;
  /** The workflow's other stages: an action changes this stage only (17 Nov). */
  other_stages?: string[];
  question: string;
  reply: string;
  table?: {
    item_label: string;
    fields: { key: string; label: string }[];
    statuses: { value: string; label: string; requires_reason: boolean }[];
    rows: Record<string, string>[];
  } | null;
  /** Tables of other stages the question names: entries may be proposed for them (L-481). */
  other_tables?: {
    stage: string;
    table: {
      item_label: string;
      fields: { key: string; label: string }[];
      statuses: { value: string; label: string; requires_reason: boolean }[];
      rows: Record<string, string>[];
    };
  }[];
  model?: string;
}

export interface GenerateStageArtifactRequest {
  /** The project's Web access switch: on, the work searches the web first when it needs outside facts (22 Oct). */
  web_access?: 'on' | 'off';
  /** The project's "Search my accounts" switch (8 Nov, L-203). A draft the person asked for only; never Go. */
  account_search?: 'on' | 'off';
  inputs: PMInput;
  stage: StageDescriptorRequest;
  digest: StageDigestRequest;
  item_schema?: StageItemSchemaRequest | null;
  existing_content?: string;
  /** What to change about the current draft (a revision), when there is one. */
  instruction?: string;
  /** On a check stage: what code counted on the written work it checks (4 Nov). */
  measured?: MeasuredLine[];
  /** One part of a long revision that reports on the rest: the whole document, read-only (5 Nov). */
  whole_text?: string;
  model?: string;
}

/** A count code made, as a check is told it; `met: null` when it could not count (4 Nov). */
export interface MeasuredLine {
  label: string;
  value: string;
  met: boolean | null;
  /** A plain count with no limit attached (12 Nov): told to a check so it never estimates one. */
  info?: boolean;
}

export interface GenerateStageArtifactResponse extends WebUse {
  /** What a search of the person's accounts looked for and opened (8 Nov). */
  account_query?: string;
  account_items?: ThirdPartyItem[];
  account_note?: string;
  content: string;
  /** Rows for list and review stages; the extra keys are schema-defined. */
  items: Record<string, string>[];
  finish_reason: string;
  /** The model the call actually ran on, resolved server-side (FR-10). */
  model_used: string;
  /**
   * What the writer said to the user rather than the reader, taken off the end
   * of `content` by the backend (4 Nov). The reply, never part of the work.
   */
  note_to_user?: string;
}

/**
 * FR-11's "corrective recommendation when warranted".
 *
 * Carries the four things FR-14 wants a rationale to identify, so M4.2's
 * recommendations surface can render one without re-running the evaluation.
 */
export interface StageRecommendation {
  id: string;
  title: string;
  triggering_issue: string;
  expected_benefit: string;
  scope: string;
  /** The revision instruction. Offered, never applied here — FR-12. */
  instruction: string;
}

export interface EvaluateStageArtifactRequest {
  inputs: PMInput;
  stage: StageDescriptorRequest;
  /** The artifact as stored: Markdown for prose, the item document otherwise. */
  content: string;
  digest: StageDigestRequest;
  /** FR-12's fourth drift axis. Empty when no outline has been approved. */
  approved_outline?: OutlineSection[];
  iterations?: Iteration[];
  /** What code counted on this text (4 Nov): the check reports these, never an estimate. */
  measured?: MeasuredLine[];
  /** A test account's simulated empty check (4 Nov); refused for anyone else. */
  simulate?: 'empty';
  /** The stage's versions, the approvals and declines on record, and the earlier text it cites (L-505). */
  history?: string[];
  model?: string;
}

export interface EvaluateStageArtifactResponse {
  evaluation: EvaluationResult;
  recommendation: StageRecommendation | null;
  /** The model that scored the artifact, resolved server-side (FR-10). */
  model_used: string;
}
