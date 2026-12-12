/**
 * When the Go loop acts, pauses or stops (PM-17, PM-18, PM-25). Pure.
 *
 * Everything that must not depend on a model's judgement is decided here,
 * before or instead of asking one:
 *
 *   - which moves are even offered (the planner cannot choose outside them);
 *   - `preempt`, run before every planner call — budget, a finished or blocked
 *     project, a missing objective, a loop making no progress, repeated
 *     failure — so none of those costs a model call to notice;
 *   - `shouldPause`, which is the execution policy: Guided pauses before every
 *     move, Checkpoint before important ones, Autonomous only when the model
 *     itself asks the user something. The model can escalate a move to a
 *     decision (needs_user_decision) but never de-escalate one: importance
 *     comes from the registry, not from the response.
 */

import { awaitsAttempt, isTriaged, itemSchemaFor, stageDrafts, type StageItem, type StageItemSchema } from '@/lib/workflow/stage-artifact';
import { nextSuggestedStage } from '@/lib/workflow/engine';
import type { StageArtifactBundle } from '@/lib/workflow/digest';
import type { StageDefinition, StageEvaluation, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import type { AgentRunStatus, AgentStep, ExecutionPolicy } from '@/types/agent';
import type { RoutineDecisions } from '@/types/project';
import { actionFor, INTERPRET_STEP, USER_ANSWER_STEP } from './actions';
import type { StageFacts } from './facts';
import { proposeTargets } from '@/lib/workflow/proposals';
import { LOCALES } from '@/lib/i18n/locales';
import { stageText } from '@/lib/i18n/templates';

/**
 * The largest window by default (17 Oct, Sean: "Should we automatically have
 * it on maximum steps and windows if that is necessary?"). A window is a
 * ceiling, not a target: Go stops sooner whenever the work is done or needs
 * the user.
 */
export const DEFAULT_BUDGET_STEPS = 25;
/** The same move on the same stage this many times running is not progress. */
export const NO_PROGRESS_REPEATS = 3;
export const MAX_CONSECUTIVE_FAILURES = 2;
/**
 * Model calls one run may make before it pauses for the user's click (4 Nov,
 * Sean: "If we need a billing safeguard, please tell me what we can reliably
 * enforce when some calls have unknown pricing"). Calls are counted whatever
 * their price; windows Go starts on its own keep counting, and only the user's
 * Go, Resume or Continue starts a fresh allowance. A full memo run makes about
 * 60–120 calls, so this stops runaways, not work.
 */
export const MAX_MODEL_CALLS_PER_CHAIN = 400;
/** This many performed moves in a row that left the project exactly as it was is not progress either. */
export const NO_CHANGE_STEPS = 3;

/**
 * Moving past something a stage requires is an override, and an override is
 * the user's, with their reason (1 Oct, item 8). A run acting on its own
 * authority is not offered the move; under Guided and Checkpoint the user's
 * Approve on the proposed move is the override.
 *
 * The converse too: a stage whose every requirement is met is not stuck. Go
 * marked Critique stuck for "no draft content" while the page said "Nothing
 * on Critique is outstanding — move on to Fact-check", and the two cards sat
 * one above the other (2 Oct, screenshot 2). When the stage can advance the
 * planner moves on, asks, or finishes; the user can still mark it stuck by
 * hand.
 */
export function withoutOverride(allowed: readonly string[], canAdvance: boolean, policy: ExecutionPolicy): string[] {
  return allowed.filter((k) =>
    k === 'advance_stage' ? canAdvance || policy !== 'autonomous'
    : k === 'mark_blocked' ? !canAdvance || !allowed.includes('advance_stage')
    : true
  );
}

/** The automatic steps, in words, for anything that names a step to the user. */
const STEP_WORDS: Record<string, string> = { [INTERPRET_STEP]: 'Interpret the result', [USER_ANSWER_STEP]: 'Your answer' };

/**
 * No computation once every planned run has its result. On a production
 * Research run (3 Oct) one sandbox run settled all eight rows, and Go went on
 * running the computation again — eight tries were budgeted, one per row —
 * instead of moving on to Analysis.
 */
export function withoutSettledRuns(
  allowed: readonly string[],
  review: { items: StageItem[]; schema: StageItemSchema } | undefined,
  /** The project holds a data file: a row left for want of data is still to run (L-508). */
  hasData = false
): string[] {
  if (!review?.schema.execution) return [...allowed];
  const open = review.items.filter((i) => !isTriaged(i, review.schema, hasData)).length;
  return open > 0 ? [...allowed] : allowed.filter((k) => k !== 'run_computation');
}

/**
 * How many more computations a run may try against this table. With data,
 * one per row; without it, one per row PromptMaster can carry out from what
 * the project states and the draft left not run (Q1a, 9 Oct: Sean's research
 * test stopped on "Not run" rows no one had tried). Tries already made count
 * against either.
 */
export function runAttemptsFor(
  review: { items: StageItem[]; schema: StageItemSchema } | undefined,
  allowed: readonly string[],
  hasData: boolean,
  tried: number
): number {
  if (!review?.schema.execution || !allowed.includes('run_computation')) return 0;
  // Never more tries than rows, however the tries landed.
  const left = Math.max(0, review.items.length - tried);
  return hasData ? left : Math.min(left, review.items.filter((i) => awaitsAttempt(i, review.schema, hasData)).length);
}

/**
 * What the planner is told when the run reconsiders (Q2b; Sean, 9 Oct: "The
 * system should also recognize repeated attempts that aren't producing new
 * evidence and reconsider its approach"). The repeated moves are withdrawn
 * for the next choice.
 */
export function reconsiderNote(repeating: readonly string[]): string {
  const names = repeating.map((k) => `"${actionFor(k)?.label ?? STEP_WORDS[k] ?? k}"`).join(' and ');
  return `RECONSIDER: ${names} ${repeating.length > 1 ? 'were' : 'was'} tried repeatedly here and produced no new evidence. ` +
    'Do not try it again. Choose a different kind of move: go back to the stage that can produce what is missing, look a source up, ' +
    'run a computation, record what is established and move on, or — only if none of these can help — ask one specific question.';
}

/** Go-made returns per run chain: enough to follow up what an analysis found, not to circle. */
export const MAX_RETURNS = 3;

/**
 * The earlier stages Go may go back to from this one (Q2, 9 Oct), or none.
 * Only in an investigation (Research, or a template that says it inquires),
 * only under Autonomous with routine decisions handed to Go — the database
 * checks the same — only when the saved work here asks for more (an
 * inconclusive verdict, a run not made, further cases), and at most
 * MAX_RETURNS times in the run chain.
 */
const MORE_WORK = /\b(?:inconclusive|undetermined|missing (?:measurements?|values?|runs?|results?|data|cases?|computations?)|(?:measurement|value|run|result|computation)s? (?:is|are) missing|cannot (?:yet )?be (?:decided|determined|settled)|not (?:yet )?(?:run|tested|computed|measured|carried out)|further (?:investigation|runs?|work|tests?|data|computations?|analysis|cases?)|(?:more|another|additional) (?:runs?|cases?|data|tests?|investigation|computations?|sweeps?|sources?)|insufficient (?:evidence|data))\b/i;

/** The saved work says something is still to be investigated, run or obtained. */
export function asksForMoreWork(text: string): boolean {
  return MORE_WORK.test(text);
}

export function returnTargets(input: {
  template: WorkflowTemplate;
  stage: StageDefinition;
  policy: ExecutionPolicy;
  routine: RoutineDecisions;
  /** The stage's saved text: a return is offered only when it asks for more work. */
  stageText: string;
  steps: readonly { action_key: string; status: string }[];
  /**
   * Go's check of this stage's routine approval was refused on the current version, and the stage cannot
   * revise itself: a check whose own accepted findings need changes in the records it checks (30 Nov
   * production pass, Alder Dock: Go asked the user to confirm "the three documents are consistent" after
   * its check said they were not, and the handoff was never written). It goes back to the records.
   */
  refusedApproval?: boolean;
  /**
   * Stages whose current version the user approved: Go does not change them (L-320). 1 Dec production pass,
   * Alder Dock: going back for a refused check revised the Loading Schedule v2 the user had just approved.
   */
  approvedStageIds?: ReadonlySet<string>;
}): { id: string; label: string }[] {
  const { template, stage } = input;
  if (input.policy !== 'autonomous' || input.routine !== 'handle') return [];
  const investigation = template.key === 'research' || Boolean(template.inquiry);
  if (!(investigation && asksForMoreWork(input.stageText)) && !input.refusedApproval) return [];
  const made = input.steps.filter((s) => s.action_key === 'return_to_stage' && s.status === 'succeeded').length;
  if (made >= MAX_RETURNS) return [];
  return (stage.transitions.allow_return_to ?? [])
    .filter((id) => !input.approvedStageIds?.has(id))
    .map((id) => template.stages.find((s) => s.id === id))
    .filter((s): s is StageDefinition => Boolean(s))
    .map((s) => ({ id: s.id, label: s.label }));
}

/** "go back to Output…", "move back to the Revision stage", "return to Output". */
const BACK_TO_EN = /\b(?:(?:go|going|move|send it|take it)\s+back\s+to|return(?:ing)?\s+to)\s+(?:the\s+)?([A-Za-z][A-Za-z -]{1,60})/i;
/**
 * The same in Spanish, French and Portuguese (client, 21 Oct: "pick your
 * language"): "vuelve a Revisión", "retourne à la Révision", "volte para a
 * Revisão". Answers are read as typed, so a Spanish project's "sí, vuelve a
 * Resultado" is the same answer as "yes, go back to Output".
 */
const BACK_TO_X = /(?<![\p{L}])(?:vuelve|volver|volvamos|regresa|regresar|regresemos|retourne[rz]?|retournons|reviens|revenir|revenons|volte|voltar|voltemos|retorne|retornar)\s+(?:a|al|à|au|aux|ao|à|para|en)\s+(?:la\s+|el\s+|l['’]|le\s+|a\s+|o\s+)?(?:(?:etapa|étape|fase)\s+(?:de\s+|d['’]\s*)?)?(\p{L}[\p{L} -]{1,60})/iu;
const BACK_TO = { test: (t: string) => BACK_TO_EN.test(t) || BACK_TO_X.test(t), match: (t: string) => t.match(BACK_TO_EN) ?? t.match(BACK_TO_X) };
/** An answer agreeing to what was asked: "Yes, go back and remove them", "OK, do it" — or "Sí, hazlo", "Oui, vas-y", "Sim, pode". */
const AGREES_EN = /^\s*(?:yes|yeah|yep|ok(?:ay)?|sure|please|go ahead|do it|do that|go back|agreed|fine|right)\b/i;
const AGREES_X = /^\s*(?:s[ií]|claro|vale|de acuerdo|adelante|hazlo|por favor|oui|d['’]accord|vas-y|allez-y|bien s[uû]r|entendu|sim|pode|fa[cç]a|combinado|certo|beleza)(?![\p{L}])/iu;
const AGREES = { test: (t: string) => AGREES_EN.test(t) || AGREES_X.test(t) };
const DECLINES_EN = /\b(?:no|not|don't|do not|keep|leave|stay)\b/i;
const DECLINES_X = /(?<![\p{L}])(?:non|não|nao|pas|jamais|nunca|mant[eé]n|mantener|deja|dejar|qu[eé]date|garde[rz]?|laisse[rz]?|reste[rz]?|mantenha|manter|deixe|deixa|fique)(?![\p{L}])/iu;
const DECLINES = { test: (t: string) => DECLINES_EN.test(t) || DECLINES_X.test(t) };

/** The stage this one may go back to that `text` names in "go back to <stage>", or null. */
function namedReturn(template: WorkflowTemplate, stage: StageDefinition, text: string): { id: string; label: string } | null {
  const m = BACK_TO.match(text);
  if (!m) return null;
  const named = m[1].toLowerCase();
  for (const id of stage.transitions.allow_return_to ?? []) {
    const s = template.stages.find((x) => x.id === id);
    if (!s) continue;
    // The stage by any name the user may have seen: English, or the screen's own words.
    const shown = LOCALES.filter((l) => l.code !== 'en').flatMap((l) => [stageText(l.code, template.key, s, 'label'), stageText(l.code, template.key, s, 'short')]);
    const names = [s.label, s.short_label ?? '', s.id, ...shown].map((n) => n.toLowerCase()).filter(Boolean);
    if (names.some((n) => named.startsWith(n))) return { id: s.id, label: s.label };
  }
  return null;
}

/**
 * The earlier stage the user's latest answer sends the work back to, or null
 * (13 Oct, production pass: the user clicked "Go back to Revision and fix the
 * screenplay first", and Go asked again whether to use "Go back to Revision").
 * An explicit answer naming the move is the user's own return, carried out by
 * Go — only to a stage this one may go back to, and only once per answer.
 *
 * A plain yes to Go's own question counts too, when that question named the
 * stage (18 Oct, pilot: asked "Shall we go back to Output and evaluation and
 * remove them?", the user answered "Yes, go back and remove the revision
 * notes", and Go asked them to press "Go back to Output" themselves).
 */
export function answeredReturn(
  template: WorkflowTemplate,
  stage: StageDefinition,
  steps: readonly { action_key: string; status: string; output?: string | null; decision_question?: string | null }[]
): { id: string; label: string; answer: string } | null {
  const at = steps.map((s) => s.action_key).lastIndexOf(USER_ANSWER_STEP);
  if (at < 0) return null;
  // Already carried out since that answer.
  if (steps.slice(at + 1).some((s) => s.action_key === 'return_to_stage' && s.status === 'succeeded')) return null;
  const answer = (steps[at].output ?? '').trim();
  const named = namedReturn(template, stage, answer);
  if (named) return { ...named, answer };
  if (BACK_TO.test(answer) || !AGREES.test(answer) || DECLINES.test(answer)) return null;
  // The question this answers: the last one Go asked before it.
  const asked = steps.slice(0, at).reverse().find((s) => s.action_key === 'request_user_decision');
  const question = (asked?.decision_question || (asked?.output ?? '').split('\n')[0] || '').trim();
  const proposed = question ? namedReturn(template, stage, question) : null;
  return proposed ? { ...proposed, answer } : null;
}

/** Moves that record what an answer settled, rather than act on it. */
const RECORDS_ONLY = new Set(['confirm_proposals', 'extract_facts']);

/**
 * The user's latest answer has not been acted on yet: only records followed it. The planner reads it first; nothing
 * planned in code (the objective judged first, L-489) takes that move (main's E2E, 9 Dec: "Keep every word at seven
 * letters …" was answered, the objective was judged at once, and Go never went back to Output).
 */
export function answerNotActedOn(steps: readonly { action_key: string }[]): boolean {
  const at = steps.map((s) => s.action_key).lastIndexOf(USER_ANSWER_STEP);
  return at >= 0 && !steps.slice(at + 1).some((s) => !RECORDS_ONLY.has(s.action_key));
}

/**
 * The stages the user's latest answer may send the work back to when it does
 * not say so in words, or null when no answer is waiting to be acted on.
 *
 * 6 Nov, production pass: asked on Final review whether to allow two phrases
 * or "keep every word at seven letters and leave the venue and finish time
 * out", the user chose the second, and the note to change was on Output. Going
 * back was offered only in an investigation or on an answer saying "go back
 * to…", so all the planner could do was ask how to do it and point at a
 * button. Whether an answer needs earlier work changed is a reading of what it
 * means, so that stays the planner's; this decides only that it may.
 *
 * Under Autonomous with routine decisions handed to Go, and within
 * MAX_RETURNS, Go goes back itself (`mayGo`; the database checks the same) and
 * the return is recorded as Go's. Otherwise going back is the user's, and the
 * planner asks a yes or no that `answeredReturn` acts on. Only for the move
 * straight after the answer: one already acted on is no reason to go back.
 */
export function returnsForAnswer(input: {
  template: WorkflowTemplate;
  stage: StageDefinition;
  policy: ExecutionPolicy;
  routine: RoutineDecisions;
  steps: readonly { action_key: string; status: string }[];
}): { stages: { id: string; label: string }[]; mayGo: boolean } | null {
  const { template, stage, steps } = input;
  if (!answerNotActedOn(steps)) return null;
  const stages = (stage.transitions.allow_return_to ?? [])
    .map((id) => template.stages.find((s) => s.id === id))
    .filter((s): s is StageDefinition => Boolean(s))
    .map((s) => ({ id: s.id, label: s.label }));
  if (!stages.length) return null;
  const made = steps.filter((s) => s.action_key === 'return_to_stage' && s.status === 'succeeded').length;
  return { stages, mayGo: input.policy === 'autonomous' && input.routine === 'handle' && made < MAX_RETURNS };
}

/** Moves that polish a stage rather than move the work on. */
export const POLISH_MOVES = ['evaluate_stage', 'apply_findings', 'revise_stage'] as const;
/** Polishing moves on one stage in one run, once it could move on — and at most, whatever. */
export const POLISH_WHEN_READY = 2;
export const POLISH_MAX = 4;

/**
 * Stop polishing a stage that is good enough. On a production Research run
 * (3 Oct) Go spent its whole window on Literature — check, apply, check,
 * revise, check — every step producing a version, so the no-change stop never
 * fired. Once the stage can move on, two polishing moves are enough; four
 * are the most it gets either way. The planner is then left to move on, or
 * to ask.
 */
/**
 * Polishing moves on this stage since the user last gave a direction.
 *
 * The cap is for Go deciding on its own to polish again. A user who answers
 * "revise it so that…" has asked for exactly that move: on production (5 Oct)
 * the cap counted the whole run chain, so after that answer Revise was no
 * longer allowed and Go replied it could not settle on a next step.
 */
export function polishSinceDirection(
  steps: readonly { action_key: string; stage_id?: string | null; started_at?: string | null }[],
  stageId: string,
  /**
   * When the user last wrote this stage's text themselves (their edit, their instruction in the chat, a restore):
   * that is direction too, and Go's polishing before it does not count against what it brought (8 Dec, production
   * pass on a copy of the notice: a hand edit quoted 9:00 a.m. as Draft notice v2, the repairs Go had made to v1–v3
   * had used the cap, and Go asked for the final approval over the misquote instead of copying the approved words).
   */
  userWroteAt?: string | null
): number {
  const lastAnswer = steps.map((s) => s.action_key).lastIndexOf(USER_ANSWER_STEP);
  return steps
    .slice(lastAnswer + 1)
    .filter((s) => !(userWroteAt && s.started_at && s.started_at < userWroteAt))
    .filter((s) => s.stage_id === stageId && (POLISH_MOVES as readonly string[]).includes(s.action_key)).length;
}

/** Version operations that are the user's own writing (their edit, their chat instruction, a restore they chose). */
export const USER_WRITTEN_OPERATIONS: ReadonlySet<string> = new Set(['stage_edit', 'chat_instruct', 'chat_save', 'restore', 'outline_edit']);

/** When the stage's current text was written by the user, its time; otherwise nothing. */
export function userWroteHeadAt(head: { source_operation?: string | null; created_at?: string | null } | undefined | null): string | null {
  return head && head.created_at && USER_WRITTEN_OPERATIONS.has(head.source_operation ?? '') ? head.created_at : null;
}

/**
 * A stage that sets the project up from what the user supplied: the one whose
 * exit criteria ask for the setup fields (every template's first stage). It
 * restates the user's own words, so it gets one check, and one round on what
 * the check found while it cannot move on (18 Nov, Sean, Executive Search: four
 * checks and four apply rounds on the objective before any candidate, and 32
 * calls, $1.04, before the first paste).
 */
export function isSetupStage(stage: Pick<StageDefinition, 'exit_criteria'>): boolean {
  return stage.exit_criteria.some((c) => c.check === 'auto' && c.rule?.type === 'field_non_empty');
}
export const SETUP_POLISH_MAX = 2;
export const SETUP_POLISH_WHEN_READY = 1;

/** Whether the cap has taken the polishing moves away on this stage. */
export function polishCapped(polishedHere: number, canAdvance: boolean, setup = false): boolean {
  const most = setup ? SETUP_POLISH_MAX : POLISH_MAX;
  const ready = setup ? SETUP_POLISH_WHEN_READY : POLISH_WHEN_READY;
  return polishedHere >= most || (canAdvance && polishedHere >= ready);
}

export function withoutEndlessPolish(
  allowed: readonly string[],
  polishedHere: number,
  canAdvance: boolean,
  /**
   * A reasoning result on this stage is not saved yet. Saving it is new work,
   * not polish: on production (9 Oct) the cap had taken "Revise" away on
   * Analysis, the stage could not advance before the user's approval, and Go
   * chose "Derive" again and again with nothing reaching the document.
   */
  unsavedReasoning = false,
  setup = false,
  /**
   * The current version has not been checked. Checking it is not polish: each version is checked at most once,
   * so this cannot loop (28 Nov, production pass: after a change, Final pack's repair was put to the user for
   * approval unchecked, because earlier checks of earlier versions had used up the cap; L-320).
   */
  headUnchecked = false,
  /**
   * The head quotes a cited version in other values (L-480): one repair past the cap, since the repair copies the
   * cited words in code and cannot loop.
   */
  quoteDiffers = false
): string[] {
  if (!polishCapped(polishedHere, canAdvance, setup)) return [...allowed];
  const oneMore = quoteDiffers && !polishCapped(polishedHere - 1, false, setup);
  return allowed.filter((k) => !(POLISH_MOVES as readonly string[]).includes(k) || (unsavedReasoning && k === 'revise_stage') || (headUnchecked && k === 'evaluate_stage') || (oneMore && (k === 'apply_findings' || k === 'revise_stage')));
}

/** Which tools a run can actually call. */
export interface AgentTools {
  literature: boolean;
  /** The project's Web access is on (20 Oct): Go may search the web. */
  web?: boolean;
  /** The project has data files the sandbox can read. */
  datasets?: boolean;
}

export const NO_TOOLS: AgentTools = { literature: false };
/** What a run can call today: a literature lookup (OpenAlex) is connected since 2026-10-01, and a topic search of it since 2026-10-02. */
export const LIVE_TOOLS: AgentTools = { literature: true };

/** What a run on this project can call: the web, too, while its Web access is on (20 Oct). */
export function toolsFor(project: { web_access?: 'off' | 'on' }): AgentTools {
  return project.web_access === 'on' ? { ...LIVE_TOOLS, web: true } : LIVE_TOOLS;
}

/**
 * Whether the stage holds a draft for the work now in hand. Ordinarily any
 * draft; in a workflow that loops, only one written since the stage was last
 * entered — last round's Explore is not this round's, and Go should draft the
 * new round rather than revise the old one.
 */
export function stageHasCurrentDraft(
  template: WorkflowTemplate,
  state: WorkflowState,
  stageId: string,
  head: { content?: string | null; created_at?: string } | undefined,
  /**
   * The stages' versions and when the brief or facts last changed: a draft made
   * before that change and older than the work before it is not current (L-328).
   */
  since?: { bundles: Readonly<Record<string, { versions: readonly { created_at: string }[] } | undefined>>; changedAt?: string }
): boolean {
  if (!(head?.content ?? '').trim()) return false;
  if (since && draftPredatesInputs(template, state, stageId, head, since.bundles, since.changedAt)) return false;
  if (!template.stages.some((s) => s.transitions.loop_to)) return true;
  const entered = state.stages[stageId]?.entered_at;
  return !entered || !head?.created_at || head.created_at >= entered;
}

/**
 * When the user last changed the brief or the facts: not a wording edit, nor
 * Go's own record (L-322). A fact added counts by its own time too: one added
 * while the first stage was still being drafted recorded no event (27 Nov,
 * production rerun of Alder).
 */
export function lastBriefChangeAt(
  events: readonly { type: string; created_at: string; payload?: Record<string, unknown> | null }[],
  facts: readonly { created_at: string; retired_at?: string | null }[] = []
): string | undefined {
  const event = [...events].reverse().find((e) => e.type === 'brief_changed' && !e.payload?.presentation_only && !e.payload?.made_before_change)?.created_at;
  const fact = facts.filter((f) => !f.retired_at).map((f) => f.created_at).sort().at(-1);
  return [event, fact].filter((x): x is string => !!x).sort().at(-1);
}

/**
 * A draft the stage held before it was entered and before the brief or facts
 * last changed, older than the latest version of a stage before it (28 Nov,
 * Sean, Alder Quay; L-328). "Final packet was
 * still on the original v1 … Go tried to fix it, saw that cutting the packet to
 * 95 words would drop a required section, and stopped without saving a new
 * Final version." Final v1 was the quick answer carried into the full process;
 * Draft and Check were redone after two dated updates, but Final had never been
 * entered, so nothing reopened it, and Go treated the old answer as Final's
 * draft and repaired it toward a limit with "add nothing new". Such a draft is
 * not the stage's own: Go writes the stage from the work before it. With no
 * change since, a carried answer is still what the later stages build on (L-123)
 * and stays the draft. A stage the projection reopened, or one finished, is left
 * to the recheck that handles it.
 */
export function draftPredatesInputs(
  template: WorkflowTemplate,
  state: WorkflowState,
  stageId: string,
  head: { created_at?: string } | undefined,
  bundles: Readonly<Record<string, { versions: readonly { created_at: string }[] } | undefined>>,
  changedAt: string | undefined
): boolean {
  const at = head?.created_at;
  const st = state.stages[stageId];
  if (!at || !changedAt || at >= changedAt || !st?.entered_at || at >= st.entered_at) return false;
  if (st.status !== 'in_progress' && st.status !== 'not_started') return false;
  const idx = template.stages.findIndex((s) => s.id === stageId);
  return idx > 0 && template.stages.slice(0, idx).some((s) => (bundles[s.id]?.versions.at(-1)?.created_at ?? '') > at);
}

export function allowedActions(
  template: WorkflowTemplate,
  state: WorkflowState,
  stage: StageDefinition,
  stageHasDraft: boolean,
  tools: AgentTools = NO_TOOLS,
  facts: StageFacts = {},
  /**
   * The stage that writes the deliverable has nothing yet (15 Nov, Sean's
   * workshop run: Go "declared the objective complete" on Schedule & budget with
   * Email, Check and Revision unwritten, and stopped saying "Revision is written
   * … Revision is not written yet"). Nothing is judged finished before it is
   * written, so while a later stage can still be worked the move is not offered.
   */
  deliverableUnwritten = false
): string[] {
  const keys: string[] = [];
  // Research predates the flag; anything else says so on the template.
  if (template.key === 'research' || template.inquiry) {
    keys.push(
      'derive', 'prove', 'simplify', 'limiting_case', 'try_contradiction', 'run_computation',
      'falsify_hypothesis', 'compare_alternatives', 'update_assumptions'
    );
    // A move the run cannot perform is not offered: every Research run used to
    // be able to walk into "no search tool is connected" and stop there
    // (Sean, 28 Sep, Research note).
    // Nor on the works table the user approved as it stands: a lookup saves a new version over it, and the approval
    // is asked again (12 Dec production pass, a research project: Literature v2 approved, Go looked the works up
    // into v3 and asked for the approval a third time). L-320, for the lookup.
    if (tools.literature && !(facts.approvedHead && itemSchemaFor(stage).lookup)) keys.push('check_literature');
  } else if (facts.code) {
    // M3 (8 Oct): code the objective asks to have checked is run, in any
    // workflow; until then only research could run code (email 3).
    keys.push('run_computation');
  } else if (tools.literature && itemSchemaFor(stage).lookup && facts.review?.items.length && !facts.approvedHead) {
    // 5 Oct: on any stage whose rows name sources (Book's Fact-check), Go looks
    // them up and reads their abstracts before handing the table to the user.
    keys.push('check_literature');
  }
  // 20 Oct: with the project's Web access on, any stage that writes may look
  // public facts up; the sources are saved and cited.
  if (tools.web && stageDrafts(stage) && facts.heldForReviewers?.role !== 'reviewers') keys.push('search_web');
  // Nothing is written on the reviewer stage before a reviewer comment exists (L-522, Cobalt Replay: Go drafted
  // "Reviewer changes to accept" from no comments, then asked the user to choose among them).
  const waitsForReviewers = facts.heldForReviewers?.role === 'reviewers';
  if (stageDrafts(stage) && !waitsForReviewers) {
    if (!stageHasDraft) keys.push('draft_stage');
    // A review table, once drafted, is decided row by row — never checked
    // as prose, and never regenerated by Go: on the end-to-end pass of
    // 2026-09-29 an autonomous run checked a fully decided critique table,
    // revised it (wiping every decision) and triaged it again.
    // Nor is what an example prepared for the reader to approve: on production (6 Nov)
    // Go paid to check and rewrite it, and its rewrite ruled every sample deal out.
    // Nor is a version the user approved themselves polished afterwards: wording findings on it made a
    // new version and a new approval question (L-320). A change that reopens it is repaired (recheck_stage).
    else if (stage.renderer !== 'review' && !facts.prepared && !facts.approvedHead) {
      // A version already checked is not checked again (19 Oct: the same
      // stale Realign version was checked twice and the run stalled).
      if (!facts.draft?.checked) keys.push('evaluate_stage');
      // The original the brief keeps as it is until reviewer comments arrive is checked and reported on only
      // (L-522, Cobalt Workshop: v2 and v3 were "Applied from the stage check" over the user's original).
      if (facts.heldForReviewers?.role !== 'original') {
        keys.push('revise_stage');
        if (facts.draft?.truncated) keys.push('continue_writing');
        if (facts.evaluationFindings?.aboutHead && facts.evaluationFindings.count > 0) keys.push('apply_findings');
      }
    }
  }
  // B2b: the stage's own work, offered only while its preconditions hold —
  // and never over an existing outline, which is the user's editor.
  if (facts.outline && facts.outline.namedSections === 0) keys.push('generate_outline');
  if (facts.batch?.offered) keys.push('assess_batch');
  // 27 Nov: an outreach round's own work. Research only with the web on, and waits on the page's run.
  const outreach = facts.outreach;
  if (outreach?.part === 'contacts' && outreach.webOn && ((outreach.researchLeft ?? 0) > 0 || outreach.running)) keys.push('research_contacts');
  if (outreach?.messageEmpty || (outreach?.draftsBehind ?? 0) > 0) keys.push('draft_outreach');
  // B3: only the routine rows; a table with none left is the user's.
  if (facts.review && facts.review.routine.length > 0) keys.push('triage_findings');
  // 3 Oct: rows the draft left without a status get a proposal from their own
  // text before the table is handed over; the user confirms.
  if (facts.review?.outcome && proposeTargets(facts.review.items, facts.review.schema).length > 0) keys.push('propose_statuses');
  if (stage.renderer === 'long_form' && facts.manuscript && facts.manuscript.pendingJobs.length === 0) {
    const m = facts.manuscript;
    if (!m.brief && m.approvedOutlineVersionId && m.total > 0 && m.complete < m.total) keys.push('draft_sections');
    if (m.brief && m.complete > 0 && m.revisedInStage < m.complete) keys.push('revise_sections');
  }
  // The order is the template's default; a stage that may be skipped can be
  // proposed for skipping (the user decides). Offered once per stage per run
  // — the loop removes it after a proposal.
  // Never a stage the user asked for (L-476, 7 Dec regression pass on a fresh Oak Hall rebuild): the user added
  // Lender clearance from the rail after setup, and Go proposed skipping it because the setup asked for "exactly
  // three stages". The user's later act is the requirement, and the stage is required (L-443); the user can still
  // skip it from the stage bar.
  if (stage.transitions.allow_skip && stage.transitions.default_next && !stage.asked) keys.push('propose_skip');
  // A round that has produced its question can propose the next one (the user starts it).
  // Not in work that keeps records and waits for updates, when nothing new came in since the round
  // began: another round would redo every stage with nothing to take in. The work moves on to the
  // write-up instead, and the next update reopens what it concerns (L-323). Research keeps its rounds:
  // a round there finds things of its own.
  const idleRound = Boolean(stage.transitions.loop_to) && template.key !== 'research' && !template.inquiry && Boolean(facts.roundNothingNew);
  if (stage.transitions.loop_to && stageHasDraft && !idleRound) keys.push('propose_next_round');
  // The stage that closes a round does not move on to the write-up by Go's
  // choice: open-ended work "is going to go on forever" (3 Oct call), and on
  // production Go took the write-up after one round. It proposes the next
  // round; ending the exploration is the user's, from the stage bar.
  // In a workflow that loops, a stage entered again holds last round's draft,
  // which still satisfies its requirements; moving on would carry it into the
  // new round unchanged (production, 4 Oct: Findings and Next question were
  // passed through, and the round could not be proposed). Draft it first.
  const staleRoundDraft =
    template.stages.some((s) => s.transitions.loop_to) && stageDrafts(stage) && !stageHasDraft;
  // 17 Nov (Sean, Hidden Innovation): on the last stage, already complete, an advance
  // moves nothing ("It is the last stage; nothing follows it"), and each try set the
  // same question aside again in new words. What is left there is the objective check.
  const lastAndDone = !stage.transitions.default_next && ['complete', 'completed_with_artifact'].includes(state.stages[stage.id]?.status ?? '');
  if (nextSuggestedStage(template, state) && (!stage.transitions.loop_to || (idleRound && stageHasDraft)) && !staleRoundDraft && !lastAndDone) keys.push('advance_stage');
  // Nothing is stuck before it has been tried: a stage that drafts and has no
  // draft yet is drafted first. Offered both, the planner on an empty review
  // stage chose "stuck — no draft text" over drafting the review from the
  // manuscript (2 Oct screenshots). Missing data shows itself once the draft
  // exists (rows that cannot be run, a check that cannot be made).
  if (!keys.includes('draft_stage')) keys.push('mark_blocked');
  keys.push('request_user_decision');
  // Nor is open-ended work declared complete by Go at the end of a round: on
  // production, with the write-up no longer offered, it proposed "Objective
  // complete" instead of the next round (4 Oct). Ending it is the user's.
  if (!stage.transitions.loop_to && !(deliverableUnwritten && nextSuggestedStage(template, state))) keys.push('declare_objective_complete');
  // A round's stages stay on their task (production, 5 Oct): offered the
  // reasoning moves, Go spent a whole window deriving and comparing on Next
  // question instead of writing it, so the next round was never proposed.
  // A stage still holding last round's draft is drafted, or the user asked;
  // the stage that closes a round chooses the question, it does not reason.
  if (staleRoundDraft) return keys.filter((k) => k === 'draft_stage' || k === 'request_user_decision');
  if (stage.transitions.loop_to) return keys.filter((k) => !REASONING_MOVES.has(k));
  return keys;
}

/** The inquiry moves (derive, compare, look up…): offered where a stage investigates. */
const REASONING_MOVES = new Set([
  'derive', 'prove', 'simplify', 'limiting_case', 'try_contradiction', 'run_computation',
  'falsify_hypothesis', 'compare_alternatives', 'update_assumptions', 'check_literature', 'search_web',
]);

export interface Preemption {
  status: Exclude<AgentRunStatus, 'running'>;
  reason: string;
  /**
   * The run is going round in circles (Q2b): the moves named were tried and
   * produced nothing new. The loop reconsiders once before it stops.
   */
  repeating?: string[];
  /**
   * The last failures were all repairs of this one stage: the user's card, with
   * what failed and a way to say what to fix, rather than a finished run.
   */
  repairsFailedOn?: string;
}

export function preempt(input: {
  state: WorkflowState;
  objective: string;
  stepsUsed: number;
  budgetSteps: number;
  steps: readonly AgentStep[];
}): Preemption | null {
  const { state, objective, stepsUsed, budgetSteps, steps } = input;
  if (state.project_status === 'finalized') {
    return { status: 'completed', reason: 'The project is finished.' };
  }
  if (!objective.trim()) {
    return { status: 'awaiting_decision', reason: 'The project has no objective yet. Set one, then press Go.' };
  }
  const current = state.stages[state.current_stage_id];
  if (current?.status === 'blocked') {
    const why = (current.blocked?.reason ?? 'no reason given').replace(/[.\s]+$/, '');
    return { status: 'blocked', reason: `This stage is marked stuck: ${why}. Clear that, or skip it, to let Go continue.` };
  }
  if (stepsUsed >= budgetSteps) {
    return { status: 'budget_exhausted', reason: `Used all ${budgetSteps} steps of this run's budget.` };
  }
  const finished = steps.filter((s) => s.status !== 'running' && s.status !== 'awaiting_decision');
  // A failure recorded where it applies (a run that timed out, on its row) is
  // set aside, not a reason to stop: the next row is different work.
  const tail = finished.filter((s) => !(s.status === 'failed' && s.changes?.set_aside)).slice(-MAX_CONSECUTIVE_FAILURES);
  if (tail.length === MAX_CONSECUTIVE_FAILURES && tail.every((s) => s.status === 'failed')) {
    // Two failed repairs of one stage ended the run, with no way to say what
    // to fix (9 Nov, production: a correct figure refused twice).
    const repaired = new Set(tail.map((s) => (s.action_key === 'recheck_stage' ? String(s.params?.stage_id ?? s.stage_id ?? '') : '')));
    const [stageId] = repaired;
    if (repaired.size === 1 && stageId) {
      return { status: 'blocked', reason: `The last ${MAX_CONSECUTIVE_FAILURES} repairs of this stage failed.`, repairsFailedOn: stageId };
    }
    return { status: 'failed', reason: `The last ${MAX_CONSECUTIVE_FAILURES} steps failed. Stopping rather than retrying blind.` };
  }
  const pair = alternating(finished);
  if (pair) {
    const name = (k: string) => actionFor(k)?.label ?? STEP_WORDS[k] ?? k;
    return {
      status: 'blocked',
      reason: `Going round in circles: "${name(pair[0])}" and "${name(pair[1])}" have been taking turns on this stage without it moving on. It needs your direction.`,
      repeating: [pair[0], pair[1]],
    };
  }
  const repaired = repairedTooOften(finished);
  if (repaired) {
    return {
      status: 'blocked',
      reason: `Going round in circles: ${repaired.stage} was repaired ${repaired.times} times in this run, and each new version reopened work again. Each repair is saved as its own version; look at the latest before Go goes on. It needs your direction.`,
      repeating: ['recheck_stage'],
    };
  }
  if (noProgress(finished)) {
    const tail = finished.slice(-NO_PROGRESS_REPEATS);
    const last = tail.at(-1)!;
    // Said as it was (13 Oct, Sean: the stop said "none of it was saved" over
    // a run whose record showed a new version from one of the three).
    const saved = tail.filter(savedSomething).length;
    const result = saved === 0 ? 'none of them saved anything' : `only ${saved} of them saved a new version`;
    return {
      status: 'blocked',
      reason: `Going round in circles: "${actionFor(last.action_key)?.label ?? last.action_key}" was chosen ${NO_PROGRESS_REPEATS} times in a row for the same stage, and ${result}. What each produced is in the run log.`,
      repeating: [last.action_key],
    };
  }
  return null;
}

/**
 * Repairs of one stage in a run before Go stops and asks (Sean, 10 Oct,
 * email 7.6: "Resume should not repeat an ineffective repair indefinitely").
 * Each repair saves a version and reopens what read the old one, so a
 * cascade looks like progress to `noProgress`; this bounds it per stage.
 */
export const REPAIRS_PER_STAGE_PER_RUN = 3;

/** The stage repaired more than the cap allows in this run, or null. */
export function repairedTooOften(finished: readonly AgentStep[]): { stage: string; times: number } | null {
  const counts = new Map<string, number>();
  for (const s of finished) {
    if (actionFor(s.action_key)?.performer !== 'recheck') continue;
    const stage = String((s.params as { stage_id?: unknown } | null)?.stage_id ?? s.stage_id ?? '');
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }
  for (const [stage, times] of counts) if (times > REPAIRS_PER_STAGE_PER_RUN) return { stage, times };
  return null;
}

/** Performers whose step saves a new version when it succeeds. */
// A repair and a policy confirmation save versions too: three repairs of three
// reopened stages are progress, not a loop (production, 7 Oct).
const SAVING = new Set(['draft', 'revise', 'continue', 'outline', 'apply', 'triage', 'recheck', 'confirm']);

/** The step saved something new to the project. */
function savedSomething(s: AgentStep): boolean {
  if (s.status !== 'succeeded') return false;
  const changes = (s.changes ?? {}) as { version_ids?: unknown; sections_written?: unknown; source_ids?: unknown };
  // Sections written into a manuscript are saved work too: a manuscript
  // repair records its sections, not a version (13 Oct).
  if (Array.isArray(changes.sections_written) && changes.sections_written.length > 0) return true;
  // So are new sources a search saved to the project (2 Nov, production: three
  // searches on a Sources stage saved 1, 5 and 3 new sources, and Go stopped
  // with "none of them saved anything"). A search that found only what was
  // already saved records none, and three of those still stop.
  if (s.action_key === 'search_web' && Array.isArray(changes.source_ids) && changes.source_ids.length > 0) return true;
  if (!SAVING.has(actionFor(s.action_key)?.performer ?? '')) return false;
  return Array.isArray(changes.version_ids) && changes.version_ids.length > 0;
}

/** The stage a step worked on: a repair names its target, every other move works where it ran. */
export function stepTarget(s: AgentStep): string {
  const target = (s.params as { stage_id?: unknown } | null)?.stage_id;
  return typeof target === 'string' && target ? target : s.stage_id;
}

/**
 * The work a reasoning move (Derive, Prove, …) produced on this stage since
 * anything was last saved there, or null (C4, 8 Oct). Sean's sequence test:
 * Go saw that Results needed replacing, chose "Derive" three times, and the
 * correction never reached the document — a derivation is only text in the
 * run. The next revision of the stage is handed it, to put into the document
 * in full; a run that keeps reasoning without saving is stopped by
 * `noProgress`, saying nothing was saved.
 */
export function unsavedDerivation(steps: readonly AgentStep[], stageId: string): { label: string; output: string; action_key: string } | null {
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const s = steps[i];
    if (s.stage_id !== stageId) continue;
    if (savedSomething(s)) return null;
    if (s.status === 'succeeded' && actionFor(s.action_key)?.performer === 'reason' && (s.output ?? '').trim()) {
      return { label: actionFor(s.action_key)?.label ?? s.action_key, output: s.output.trim(), action_key: s.action_key };
    }
  }
  return null;
}

/**
 * The planner chose a reasoning move whose last result on this stage is not
 * saved yet: repeating it would change nothing, so the result is saved into
 * the document instead (9 Oct, production replay of Sean's sequence test:
 * "Derive" three times on Analysis, nothing reached the report). Different
 * reasoning moves in a row (derive, prove, simplify) are left alone. Null
 * when the choice stands.
 */
export function saveInsteadOfRepeating(
  choice: { action_key: string },
  steps: readonly AgentStep[],
  stageId: string,
  allowed: readonly string[],
  hasDraft: boolean,
  /** The stage's own requirements are met: it can move on. */
  canAdvance = false
): { action_key: 'revise_stage' | 'advance_stage'; params: Record<string, unknown>; rationale: string; expected_outcome: string } | null {
  const unsaved = unsavedDerivation(steps, stageId);
  if (!unsaved || unsaved.action_key !== choice.action_key) return null;
  // A table stage (Experiment's runs) cannot take a revision; when its own
  // work is done, the repeat is moved on from rather than repeated (9 Oct,
  // production replay: Derive ×6 on a finished Experiment table).
  if (!(hasDraft && allowed.includes('revise_stage'))) {
    if (!canAdvance || !allowed.includes('advance_stage')) return null;
    return {
      action_key: 'advance_stage',
      params: {},
      rationale: `"${unsaved.label}" already produced its result, and this stage's own work is done; repeating it would change nothing here, so the work moves on to the next stage, where that reasoning belongs.`,
      expected_outcome: 'This stage marked complete, and the next one started.',
    };
  }
  return {
    action_key: 'revise_stage',
    params: {
      instruction: `Put the result of the "${unsaved.label}" step into this stage's document in full — every step, equation and check — replacing what it corrects. Keep everything else.`,
    },
    rationale: `"${unsaved.label}" already produced its result on this stage and it is not saved yet; repeating it would change nothing, so the result is saved into the document instead.`,
    expected_outcome: `A new version of this stage that holds the "${unsaved.label}" result.`,
  };
}


/**
 * The planner chose to check the objective again on a stage where the last
 * check said "not met" and nothing has been saved since: the same text would
 * get the same verdict. When the stage's own work is done, the work moves on
 * to the stages after it — Revision and Final review are where the report is
 * revised — instead (9 Oct, production replay of the sequence test: judged
 * not met at Drafting, answered, then judged again on the unchanged report).
 * Null when the choice stands.
 */
export function moveOnInsteadOfRejudging(
  choice: { action_key: string },
  steps: readonly AgentStep[],
  stageId: string,
  allowed: readonly string[],
  canAdvance: boolean
): { action_key: 'advance_stage'; params: Record<string, unknown>; rationale: string; expected_outcome: string } | null {
  if (choice.action_key !== 'declare_objective_complete' || !canAdvance || !allowed.includes('advance_stage')) return null;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const s = steps[i];
    if (savedSomething(s)) return null;
    if (s.stage_id !== stageId || s.action_key !== 'declare_objective_complete' || s.status !== 'succeeded') continue;
    // Met, with the workflow still holding stages (10 Oct, email 2): judging it
    // again says the same; the workflow moves on to what is left.
    if (!/^(Paused — the objective is not met|The objective is not met|The objective is met on .+ but the workflow is not finished)/.test((s.output ?? '').trim())) return null;
    return {
      action_key: 'advance_stage',
      params: {},
      rationale: 'The objective was judged not met on this stage and nothing has been saved since, so judging it again would say the same. This stage\'s own work is done; the stages after it revise the work, so it moves on to them.',
      expected_outcome: 'This stage marked complete, and the next one started.',
    };
  }
  return null;
}

/**
 * The same move three times on one stage with nothing to show for it.
 *
 * A repeated name alone is not a loop (Sean, 4 Oct): three "Revise this
 * stage" steps with different reasons that each saved a new version are
 * three revisions, and the polish cap bounds them. Three that saved nothing
 * — or three of a reasoning move, which never saves — are a run going round.
 */
export function noProgress(finished: readonly AgentStep[]): boolean {
  const tail = finished.slice(-NO_PROGRESS_REPEATS);
  if (
    tail.length >= NO_PROGRESS_REPEATS &&
    // The same move on the same stage — the repair's target, not the stage the
    // run stood on (13 Oct: three repairs of Continuity, Revision and
    // Continuity again, all run from Critique, were read as one stage).
    tail.every((s) => s.action_key === tail[0].action_key && stepTarget(s) === stepTarget(tail[0])) &&
    !tail.every(savedSomething)
  ) {
    return true;
  }
  return alternating(finished) !== null;
}

/** Two moves taking turns this many times over is a loop, not a second pass. */
export const ALTERNATING_ROUNDS = 3;

/**
 * Two moves taking turns on one stage — check, apply, check, apply, check,
 * apply — is the loop the client's execution log showed (2 Oct, screenshot 7:
 * "Check this stage", "Apply the findings", over and over, then "Mark this
 * stage stuck"). The same-move guard never saw it. Three rounds, not two: a
 * check followed by a revision and a second check is ordinary work. Returns
 * the pair, or null.
 */
export function alternating(finished: readonly AgentStep[]): [string, string] | null {
  const n = ALTERNATING_ROUNDS * 2;
  // A computation and its interpretation are one move in two steps; counted
  // apart they looked like two moves taking turns (production Research pass).
  const tail = finished.filter((s) => s.action_key !== INTERPRET_STEP).slice(-n);
  if (tail.length < n) return null;
  const [a, b] = tail;
  if (a.action_key === b.action_key || !tail.every((s) => s.stage_id === a.stage_id)) return null;
  const holds = tail.every((s, i) => s.action_key === (i % 2 === 0 ? a.action_key : b.action_key));
  return holds ? [a.action_key, b.action_key] : null;
}

/**
 * What the project is, in one string, so two reads can be compared (2 Oct,
 * screenshot 7). Pure. Changes when a stage moves, a version lands, an event
 * is recorded, a blocking requirement is met, a chapter is written, a row is
 * decided, the outline is approved or a web source is saved (23 Oct) — and
 * not otherwise.
 */
export function stateFingerprint(input: {
  state: WorkflowState;
  bundles: Record<string, StageArtifactBundle>;
  events: readonly unknown[];
  facts: StageFacts;
  stageEvaluation: StageEvaluation;
  /** The project's live (unretired) web sources. */
  sources?: number;
  /**
   * Code runs that executed (exit 0) so far (25 Oct, Sean: "keep trying until
   * it figures it out … try new things n tweak"). A run that worked is
   * progress in an investigation even before its results are written up; a
   * run that failed is not.
   */
  runsOk?: number;
}): string {
  const { state, bundles, events, facts, stageEvaluation } = input;
  const heads = Object.keys(bundles)
    .sort()
    .map((id) => `${id}=${bundles[id]?.versions.at(-1)?.id ?? ''}`)
    .join(',');
  const met = stageEvaluation.criteria.filter((c) => c.blocking && c.satisfied).map((c) => c.id).sort().join(',');
  return [
    state.current_stage_id,
    heads,
    `events:${events.length}`,
    `met:${met}`,
    `chapters:${facts.manuscript?.complete ?? ''}`,
    `decided:${facts.review ? facts.review.items.length - facts.review.routine.length - facts.review.material.length : ''}`,
    `outline:${facts.outline?.approved ?? ''}`,
    `sources:${input.sources ?? ''}`,
    `runs:${input.runsOk ?? ''}`,
  ].join('|');
}

/**
 * The last NO_CHANGE_STEPS performed moves left the project exactly as it
 * was: the stop, said as what the user can do about it. Null while the run
 * is changing something.
 *
 * `fingerprints` starts with the project as it was before the first move,
 * then one after each move, so N moves that changed nothing are N + 1 equal
 * reads. Comparing only N stopped after two idle moves — the third "move"
 * was the one that had last changed something (Sean, 23 Oct: a move to
 * Literature, a refused search, a search that saved five sources).
 */
export function noChange(fingerprints: readonly string[]): string | null {
  const tail = fingerprints.slice(-(NO_CHANGE_STEPS + 1));
  if (tail.length < NO_CHANGE_STEPS + 1 || !tail.every((f) => f === tail[0])) return null;
  return (
    `The last ${NO_CHANGE_STEPS} moves changed nothing on this stage — no new version, no decision recorded, ` +
    'no requirement met. Tell me what to do differently, or do the next part yourself and press Resume.'
  );
}

/**
 * Steps a move will use. A computation is two — the run and the
 * interpretation that follows it without a planner call — and is only started
 * when both fit, so the budget is a cap rather than a suggestion (a real run
 * ended at 26 of 25 before this).
 */
export function stepCost(actionKey: string): number {
  return actionKey === 'run_computation' ? 2 : 1;
}

export function fitsBudget(actionKey: string, stepsUsed: number, budgetSteps: number): boolean {
  return stepsUsed + stepCost(actionKey) <= budgetSteps;
}

export function isImportant(actionKey: string, needsUserDecision: boolean): boolean {
  return needsUserDecision || Boolean(actionFor(actionKey)?.important);
}

/**
 * The level a project's Go panel opens at, and the level choosing a routine
 * setting implies (8 Nov, a client: "Autonomous with 'Handle them for me' is
 * pausing for routine approvals, like moving to the next stage after checks
 * have passed" — the run was Guided: the panel opened there, he chose Handle
 * and pressed Go, and every move waited for a press). Handing routine
 * decisions to Go is asking it to carry on, so Handle means Autonomous unless
 * the user then picks another level themselves.
 */
export function levelFor(routine: RoutineDecisions | null | undefined, current: ExecutionPolicy = 'guided'): ExecutionPolicy {
  return routine === 'handle' && current === 'guided' ? 'autonomous' : current;
}

/** Stop for the user's approval before performing this move? */
export function shouldPause(
  policy: ExecutionPolicy, actionKey: string, needsUserDecision: boolean,
  /** The project's routine setting, and whether the stage's own requirements all hold. */
  stage?: { routine?: RoutineDecisions | null; canAdvance?: boolean }
): boolean {
  if (policy === 'guided') return true;
  if (policy === 'checkpoint') return isImportant(actionKey, needsUserDecision);
  // Moving on from a stage whose requirements all hold is decided by those
  // requirements, which are rules, not by a model's flag on the move (8 Nov,
  // a client: "pausing for routine approvals, like moving to the next stage after
  // checks have passed").
  if (stage?.routine === 'handle' && stage.canAdvance && actionKey === 'advance_stage') return false;
  return needsUserDecision;
}

/**
 * Stage moves an approved or autonomous run records. Under Guided and
 * Checkpoint the user approved the move, so it is theirs (actor 'user'); only
 * Autonomous records it as the run acting, which the database then checks
 * against the run's accepted authorization.
 */
export function stageMoveActor(policy: ExecutionPolicy, approvedByUser: boolean): 'user' | 'system' {
  return approvedByUser || policy !== 'autonomous' ? 'user' : 'system';
}

/**
 * A move proposed before the stage last changed — a newer version, or a newer
 * check — was reasoned about a state that no longer exists. Its "why" may now
 * be false ("the current issue is stage drift", after the drift was fixed), so
 * it is shown as outdated rather than offered as the next move (PM-23).
 */
export function plannedBeforeLatestChange(
  step: Pick<AgentStep, 'started_at'>,
  changedAt: readonly (string | null | undefined)[],
): boolean {
  const planned = Date.parse(step.started_at);
  if (Number.isNaN(planned)) return false;
  return changedAt.some((t) => {
    const at = t ? Date.parse(t) : NaN;
    return !Number.isNaN(at) && at > planned;
  });
}

/**
 * The move to make when the planner's reply could not be used, twice, and
 * nothing is waiting on the user. A stage with no draft has one obvious next
 * step; asking "what would you like to do next?" was the only thing Go could
 * say (8 Nov, production, on the last stage of a package). Null otherwise.
 */
export function unplannedMove(hasDraft: boolean, allowed: readonly string[]) {
  if (hasDraft || !allowed.includes('draft_stage')) return null;
  return {
    action_key: 'draft_stage', params: {},
    rationale: 'This stage has no draft yet, so writing it is the next step.',
    expected_outcome: 'A first draft of this stage.',
    needs_user_decision: false, decision_question: null,
  };
}

/** How long Go waits for a change the user just made to be judged before planning without it. */
export const CHANGE_JUDGE_WAIT_MS = 30_000;

/**
 * Waits while a change the user just made is still being judged (`useBriefChange`), so the next move
 * is planned against the stages it reopens. 8 Dec, production pass on a two-scene book: the answer
 * "replace Callow Street with Wrenhaven Row" reopened Editing one second after the planner, which had not
 * seen it, asked "Shall I go back to Editing and replace it?". Returns whether the judge finished.
 */
export async function untilChangeJudged(
  judging: () => boolean,
  signal: AbortSignal,
  opts: { tickMs?: number; maxMs?: number } = {}
): Promise<boolean> {
  const tick = opts.tickMs ?? 500;
  const max = opts.maxMs ?? CHANGE_JUDGE_WAIT_MS;
  for (let waited = 0; judging(); waited += tick) {
    if (signal.aborted || waited >= max) return false;
    await new Promise((r) => setTimeout(r, tick));
  }
  return true;
}
