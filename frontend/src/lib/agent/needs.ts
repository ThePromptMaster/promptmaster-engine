/**
 * What Go mode needs from the user before it can go on (B4). Pure.
 *
 * Sean, 28 Sep, item 4: "If Resume cannot continue, I think the interface
 * should tell me very directly: I need you to do this before I can continue.
 * And ideally put that exact action right there." These are the things Go
 * never does itself — approving an outline, unblocking a stage, ticking a box
 * that is the user's to tick, spending another window — stated as data so
 * the panel can render the message and the one button that clears it.
 */

import type { OpenChoiceAsked } from './open-choice';
import { approvalWording } from '@/lib/workflow/left-to-go-approvals';
import type { FixToCarry } from './manuscript-fixes';
import { isLargeJob } from '@/components/workflow/large-job-warning';
import type { AgentStep, ExecutionPolicy } from '@/types/agent';
import type { ExitCriterion, StageDefinition, StageEvaluation, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import type { PendingCorrection } from '@/lib/workflow/pending-corrections';
import { isDone, type StageStatus } from '@/lib/workflow/types';
import { asksForDecision } from '@/lib/workflow/decision-options';
import type { ProjectFact, RoutineDecisions } from '@/types/project';
import { answerOf } from '@/lib/workflow/facts';
import { USER_ANSWER_STEP } from './actions';
import { asksForApproval } from './repeat-question';
import type { StageFacts } from './facts';
import type { InputsChange } from '@/lib/workflow/stage-inputs';
import { awaitsAttempt, confirmableProposals, producibleBy } from '@/lib/workflow/stage-artifact';
import { outstandingWork, rowsRequired, type OutstandingItem } from '@/lib/workflow/engine';
import { translate, type Vars } from '@/lib/i18n/translate';
import { itemPlural, templateWord } from '@/lib/i18n/templates';
import type { Locale } from '@/lib/i18n/locales';

type Need =
  | { kind: 'set_objective' }
  | { kind: 'unblock_stage'; stageId: string; reason: string; blockKind: string; blockKinds?: string[] }
  | { kind: 'approve_outline'; stageId: string; versionNumber: number | null; unsavedDraft: boolean }
  | {
      kind: 'tick_criterion'; stageId: string; criterionId: string; label: string; hint?: string;
      /**
       * Why the policy cannot cover it (Sean, 5 Oct: "say what decision is
       * needed, why it cannot resolve it under the current policy, and what
       * answering will unlock"). 'reserved': only the user decides it;
       * 'policy_ask': routine, but routine decisions are set to Ask me.
       */
      authority?: 'reserved' | 'policy_ask';
      /**
       * A routine approval Go's own check refused, and what the check said
       * (12 Nov, a client: Go called an approval routine, then asked for it
       * with no word of why).
       */
      checkReason?: string;
      /** The check of the version asked about says it does not meet the objective, in its first finding's words. */
      checkFailed?: string;
      /**
       * The check of the version asked about found problems Go has not fixed (its revisions of the stage are
       * used up): an approval is not asked as if the version were clean (1 Dec production pass, Alder Dock: the
       * Pack's sign-off was asked of v5 while its check named a wrong approval line, with nothing on the card).
       */
      checkFound?: { count: number; finding: string };
      /**
       * The approval was given on an earlier version, and only some sections changed since (L-342): the
       * card asks for those, and says the rest stand as approved.
       */
      sections?: { since: number; changed: string[]; unchanged: string[] };
      /**
       * The version the stop asks about (L-320; a peer's trace of Sean's 27 Nov Alder run: a refusal
       * written on v3 was shown on v4, which had different findings). A newer version ends the stop,
       * and it is asked again of what the stage holds now.
       */
      checkedVersionId?: string;
      /** The check of this version says it is incomplete (L-411): fix it first, or approve anyway on purpose. */
      checkIncomplete?: string;
      /**
       * The choice the user made on this stage before its approval (L-433, from the Marsh Point pass on
       * production: Source B was chosen and written in, and the approval still read "with the pickup left
       * unconfirmed"). The label is the workflow's, set before the choice; the card says what ticking means.
       */
      choiceMade?: string;
      /**
       * Undecided findings on other stages that block finishing (2 Nov, after
       * Sean's 1 Nov recruitment plan: Go asked "I approve this plan" while
       * Check's i11 was still open, and the request did not say so). They are
       * named on the card; one is decided from it before the approval.
       */
      openRows?: OpenRow[];
    }
  | {
      kind: 'answer_question'; question: string; /** Q3a: the expert review package, as markdown. */ expertPackage?: string;
      /** Each thing asked, when there is more than one (31 Oct); `question` lists them numbered. */
      questions?: string[];
      /** Answers the user can click (13 Oct); the text box stays for anything else. */
      choices?: string[];
      /** The control Go named beside the question (L-480): the approval an answer gives, when it is one. */
      control?: string;
      /**
       * The approvals the question asks for, each with the version it was asked of when Go knew it (L-488). The
       * question is over once each is given on its stage's current version (a client's Birch Hall: Summary v8
       * approved from the checklist, and Finish still listed Go's question asking for it), or once a stage moves
       * past the version asked of (Oak Hall: asked of v9, v10 saved and checked, the Tick saved v10).
       */
      asks?: QuestionAsk[];
      /** A pause on a question already answered: "do whatever is best" would only bring it back. */
      repeat?: boolean;
      /**
       * The open findings the question names (18 Nov): the answer decides them on
       * their own stage, as the user's, rather than reopening the stage it was asked on.
       */
      rows?: { id: string; stageId: string }[];
      /**
       * A stop on the user's choice between a folder rule and a note (L-280): the choice is
       * made on the mismatch card, shown with the question, never answered in words or left
       * to Go (24 Nov pass: "Do whatever is best" was offered and could only bring it back).
       */
      folderChoice?: string;
      /**
       * A choice the document leaves open that the user's own words keep for them (L-422): the
       * answer is recorded as their decision and written in, and the document's approval is asked
       * separately, of the version that records it. Never answered by "Do whatever is best".
       */
      openChoice?: OpenChoiceAsked;
    }
  | { kind: 'wait_for_jobs'; stageId: string; pending: number; complete: number; total: number }
  /**
   * A window used up, or (with `callCap`) the run's model-call ceiling reached.
   * `saved`: the stages this run saved a version on, so the pause says what is kept (4 Nov).
   */
  | { kind: 'continue_budget'; budgetSteps: number; callCap?: number; saved?: string[] }
  | { kind: 'large_job'; stageId: string; sections: number }
  /** An Assess stage with nothing to judge: only the user can paste what it judges (6 Nov). */
  | { kind: 'paste_batch'; stageId: string; noun: string | null }
  /** The brief keeps the original until reviewer comments arrive, and none have (L-522): the brief's sentence. */
  | { kind: 'await_reviewers'; stageId: string; quote: string }
  /** An outreach list with no contacts: only the user can bring the list (27 Nov). */
  | { kind: 'import_contacts'; stageId: string }
  | { kind: 'triage_findings'; stageId: string; count: number; changesFacts?: number }
  /**
   * A repair that did not settle (13 Oct, Sean: "The recovery should identify
   * the unresolved requirement, explain why the repair didn't resolve it, and
   * offer an actionable next step"). `why`: what reopened it and is still
   * unresolved; `last`: what the last attempt did, in the record's words.
   */
  | {
      kind: 'repair_stuck'; stageId: string; why: string; last: string; tries: number; saved: number;
      /** A reopened stage of a kind Go does not revise (a chapter plan): kept or opened by the user, never retried. */
      byHand?: boolean;
    }
  /**
   * A change the user recorded with its impact shown first, neither taken up nor left (L-505, the client's Oak Hall
   * copy: Go rewrote Final handoff three times over Lender clearance v4, which the change named and which still said
   * "pending for both"). The choice is the user's (L-483), under Handle too: Go never takes a change up by itself.
   */
  | { kind: 'offered_change'; stageId: string; at: string; stages: string[]; change: string }
  /** Go thinks this stage is not the best next move; skipping it is the user's call. */
  | { kind: 'skip_stage'; stageId: string; reason: string }
  /** Go's proposal to add the next task as a stage (25 Oct); the user adds it. */
  | { kind: 'add_stage'; stageId: string; title: string; stageKind: string; work: string; after?: string; asked?: boolean }
  /** Go's proposal to start another round of a looping workflow; the user starts it. */
  | { kind: 'next_round'; stageId: string; toStageId: string; reason: string }
  /** An outcome table's rows (claims, runs…) are all the user's to decide. */
  | { kind: 'decide_rows'; stageId: string; count: number; itemLabel: string; proposed?: number }
  /**
   * The objective check stopped the run (11 Oct, survey brief: "The objective
   * is not met yet" with nothing named, then "Your decision is needed" with no
   * decision). Every such stop says what it found and what each button does.
   *  - `unmet`: the requirements found unmet, by name;
   *  - `no_evidence`: called met, but no passage of the deliverable showed it;
   *  - `stages_left`: met, with the workflow still holding stages;
   *  - `work_open`: the deliverable is written, other work is still open;
   *  - `repair_limit`: unmet, after Go has tried to fix it twice since the user
   *    last changed anything (5 Nov): no further repair is offered.
   */
  | {
      kind: 'objective_check';
      stageId: string;
      finding: 'unmet' | 'no_evidence' | 'stages_left' | 'work_open' | 'repair_limit' | 'not_written';
      /** `repair_limit`: how many times Go has tried. */
      tried?: number;
      /** The unmet requirements, the open work, or the stages left — as the record names them. */
      items: string[];
      /** The stage Go moves to next, for `stages_left`. */
      next?: string;
      /** The stage the objective was met on, for `stages_left` when it is not the one the run is on. */
      metOn?: string;
      /**
       * `work_open`: undecided review rows on other stages, by id and wording
       * (1 Nov, Sean: "Some questions referred to the unresolved finding
       * without displaying its actual wording"). One row is decided from the
       * stop itself.
       */
      rows?: OpenRow[];
      /**
       * `work_open`: rows carried forward as unmet, each with the note recorded
       * on it (12 Nov: Go stopped on a deferred finding whose note was the
       * user's answer, and the stop offered no way to say it was settled).
       */
      carried?: CarriedOpenRow[];
      /**
       * `unmet`: the version the user approved that the check would change (L-505, the client's Marsh Point: v5 was
       * approved, the check called a missing coordination step unmet, and Go saved v6 over the approval). Go does not
       * revise it by itself: the card offers revising it or keeping it as approved.
       */
      approvedOn?: number;
      /** `approvedOn`: the user's answer to Go's question on the same wording, since that version (L-505). */
      keptByAnswer?: string;
    };

/** An undecided review row on some stage, by id and wording, for a request that names it. */
export interface OpenRow { stageId: string; stageLabel: string; id: string; text: string; severity?: string; suggested_change?: string }

/** A row carried forward as unmet, by id and wording, with the note on it. */
export interface CarriedOpenRow { stageId: string; stageLabel: string; id: string; text: string; note: string }

/** The carried rows the open work names, for a stop that shows them and lets one be settled. */
export function carriedRowsOf(template: WorkflowTemplate, open: readonly OutstandingItem[]): { carried?: CarriedOpenRow[] } {
  const carried = open.flatMap((item) => {
    if (item.kind !== 'carried_forward' || !item.items?.length) return [];
    const stage = template.stages.find((s) => s.id === item.stageId);
    const stageLabel = stage ? stage.short_label || stage.label : item.label;
    return item.items.map((r) => ({ stageId: item.stageId, stageLabel, id: r.id, text: r.text.slice(0, 600), note: r.note.slice(0, 600) }));
  });
  return carried.length ? { carried: carried.slice(0, 12) } : {};
}

/**
 * The undecided rows the open work names, for a stop that should show them
 * (1 Nov: "Tell me which finding it is first" — "I can't see the Check table").
 */
export function openRowsOf(template: WorkflowTemplate, open: readonly OutstandingItem[]): { rows?: OpenRow[] } {
  const rows = open.flatMap((item) => {
    if (item.kind !== 'open_findings' || !item.rows?.length) return [];
    const stage = template.stages.find((s) => s.id === item.stageId);
    const stageLabel = stage ? stage.short_label || stage.label : item.label;
    return item.rows.map((r) => ({
      stageId: item.stageId, stageLabel, id: r.id, text: r.text,
      ...(r.severity ? { severity: r.severity } : {}),
      ...(r.suggested_change ? { suggested_change: r.suggested_change } : {}),
    }));
  });
  return rows.length ? { rows: rows.slice(0, 12) } : {};
}

/**
 * Every undecided finding on a stage other than `stageId`, by id and wording —
 * whether or not its table blocks finishing — for a request that should name
 * it (2 Nov prod pass: Go asked "Do you approve version 14 …" with nine Check
 * rows undecided and did not say so).
 */
export function openRowsElsewhere(
  template: WorkflowTemplate, state: WorkflowState, context: Parameters<typeof outstandingWork>[2], stageId: string
): OpenRow[] {
  return openRowsOf(template, outstandingWork(template, state, context).filter((i) => i.kind === 'open_findings' && i.stageId !== stageId)).rows ?? [];
}

/** The open rows as one line: up to three by id, stage and wording, then how many more. */
export function listOpenRows(rows: readonly OpenRow[]): string {
  const shown = rows.slice(0, 3).map((r) => `${r.id} (${r.stageLabel}) — “${r.text.length > 160 ? `${r.text.slice(0, 159)}…` : r.text}”`).join('; ');
  return rows.length > 3 ? `${shown} (+${rows.length - 3})` : shown;
}

/**
 * `onStage` is the stage the project was on when the run stopped. A request
 * raised on a stage the project has since left is not shown (1 Oct, item 1:
 * "Go sometimes continued to display an old human request after the project
 * appeared to have advanced").
 */
export type NeedsUser = Need & {
  onStage?: string;
  /** When the run stopped with it; a change after this can overtake it (1 Nov). */
  raisedAt?: string;
};

/** What the run says once the user has done what it asked for, themselves. */
export const NEED_CLEARED = 'Ready to carry on — press Resume.';
/**
 * …and once the project has left the stage the request was about. Nothing
 * was done: "That is done" over findings the user chose to leave undecided
 * was simply untrue (production pass, 2026-10-01).
 */
export const NEED_MOVED_ON = 'The project has moved past that stage — press Resume to carry on from here.';
/**
 * …and when what the user did was the last thing anywhere (L-462, a client's Maple Reading Room, 6 Dec: "four
 * done and Go is waiting" after the last approval was given on the stage). With the objective's check standing
 * on the delivered version, the run ends here as finished.
 */
export const NEED_ALL_DONE = 'Objective met: every stage is done and approved, and nothing is waiting on you.';
/** …and with that check out of date, under a policy where Go asks before each move: only Go's check is left. */
export const NEED_ONLY_OBJECTIVE = 'Every stage is done and approved. Press Resume and Go checks the objective against the work as it stands.';

/**
 * What a cleared request leads to (L-462). `last` is that every stage is done or skipped, nothing is outstanding
 * and no stage the user asked for is missing: then the user is not waited on at all.
 */
export function afterCleared(input: { last: boolean; objectiveStands: boolean; autonomous: boolean; movedOn: boolean }):
  | { kind: 'finish'; note: string }
  | { kind: 'resume' }
  | { kind: 'note'; note: string } {
  if (input.last && input.objectiveStands) return { kind: 'finish', note: NEED_ALL_DONE };
  // What "Approve and resume" on the card does: the approval was given on the stage instead.
  if (input.last && input.autonomous) return { kind: 'resume' };
  if (input.last) return { kind: 'note', note: NEED_ONLY_OBJECTIVE };
  return { kind: 'note', note: input.movedOn ? NEED_MOVED_ON : NEED_CLEARED };
}

/** …and when the question asked of a version the stage has since moved past (L-488): asked again of the new one. */
export const needVersionMoved = (stage: string, n: number) => `${stage || 'The stage'} is now v${n}, written after Go asked — press Resume and Go asks about that version.`;

/** …and when a stage the user asked for is not in the workflow yet (L-401): the approval waits for it. */
export const needAskedStage = (title: string) => `You asked for a "${title}" stage, which the workflow does not have yet — press Resume and Go adds it before asking for this approval.`;

/** The button on a request that is settled row by row: it takes the user to the rows. */
export const SHOW_TABLE = 'Go to the table';

/**
 * Requests whose button shows the way rather than doing the thing: deciding a
 * row is several choices, each the user's, so no one click can stand for them.
 */
export function needIsDecidedOnStage(need: Pick<NeedsUser, 'kind'>): boolean {
  return need.kind === 'decide_rows' || need.kind === 'triage_findings';
}

/** Whether Go is waiting on this stage's table, so what the user chose there is what it waits for. */
export function waitingOnTable(need: NeedsUser | null | undefined, stageId: string): boolean {
  return Boolean(need && needIsDecidedOnStage(need) && 'stageId' in need && need.stageId === stageId);
}

/** Whether a stop reason is one of the "nothing is asked of you now" notes. */
export function isClearedNote(reason: string | null | undefined): boolean {
  return reason === NEED_CLEARED || reason === NEED_MOVED_ON || reason === NEED_ONLY_OBJECTIVE || VERSION_MOVED.test(reason ?? '');
}

/** `needVersionMoved`'s sentence: the question was about an earlier version, and Resume asks again (L-488). */
const VERSION_MOVED = /^.+ is now v\d+, written after Go asked — press Resume and Go asks about that version\.$/;

/**
 * Moves that produce the stage's own work. With none of these left and only
 * boxes the user ticks unmet, the next move is the user's.
 *
 * The research moves (Compare alternatives, Derive, …) are not here: they
 * reason about the work but cannot tick an approval. Counting them let a
 * custom workflow's Evidence stage, whose only open item was "I approve this
 * evidence base", run Compare alternatives three times and stop on the
 * repeat instead of at the approval (4 Oct). Revise is not here either:
 * revising cannot tick a box (Positioning, 2026-09-29).
 */
const STAGE_WORK_MOVES = new Set(['draft_stage', 'generate_outline', 'draft_sections', 'revise_sections', 'triage_findings', 'propose_statuses']);

/**
 * Everything still open on the stage is a box only the user ticks, and at
 * least one of them is required. An optional automatic item still open
 * ("three works verified") is work Go can do, so it is not the boundary yet.
 */
export function onlyApprovalLeft(stageEvaluation: StageEvaluation): boolean {
  const blockingUnmet = stageEvaluation.unmet.filter((c) => c.blocking);
  return blockingUnmet.length > 0 && stageEvaluation.unmet.every((c) => c.manual);
}

/** "Approve it as it stands", "approve as is", "no further changes". */
const AS_IT_STANDS_EN = /\b(?:as it stands|as is|without (?:further |more )?(?:changes|checks|checking)|no (?:further|more) changes)\b/i;
/** …and "tal como está", "tel quel", "como está", "sin más cambios" (client, 21 Oct: "pick your language"). */
const AS_IT_STANDS_X = /(?<![\p{L}])(?:tal (?:como|cual) est[aá]|como est[aá]|sin (?:m[aá]s )?(?:cambios|comprobaciones)|tel(?:le)? quel(?:le)?|en l['’][ée]tat|sans (?:autres? )?(?:changements?|modifications?|v[ée]rifications?)|sem (?:mais )?(?:altera[cç][õo]es|mudan[cç]as|verifica[cç][õo]es))(?![\p{L}])/iu;
const APPROVES_EN = /\b(?:approv|accept|keep)/i;
const APPROVES_X = /(?<![\p{L}])(?:aprob|aprue|acept|mant[eé]n|manten|approuv|accept|gard|aprov|aceit|mant)/iu;

/**
 * The user's latest answer on this stage, given since its latest saved
 * version, says to approve that version as it stands. Go then checks and
 * applies nothing more there: on production (19 Oct, Research › Method) it
 * checked again and applied a finding straight after "Approve the analysis
 * plan as it stands", and the user was asked to approve a version they had
 * not seen. Pure.
 */
export function approvedAsItStands(steps: readonly AgentStep[], stageId: string): boolean {
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.stage_id !== stageId) continue;
    if (s.changes?.version_ids?.length) return false;
    if (s.action_key === 'user_answer') {
      return (AS_IT_STANDS_EN.test(s.output) || AS_IT_STANDS_X.test(s.output)) && (APPROVES_EN.test(s.output) || APPROVES_X.test(s.output));
    }
  }
  return false;
}

function authorityOf(stage: StageDefinition, criterionId: string): 'delegable' | 'reserved' {
  return stage.exit_criteria.find((c) => c.id === criterionId)?.authority === 'delegable' ? 'delegable' : 'reserved';
}

/** Moves that reason about the work; they cannot tick an approval. */
const REASONING_MOVES = new Set([
  'derive', 'prove', 'simplify', 'limiting_case', 'try_contradiction', 'run_computation',
  'falsify_hypothesis', 'compare_alternatives', 'check_literature', 'update_assumptions', 'search_web',
]);

/** The first row awaiting an attempt, as the planner would name it (1-based), with what it is to compute. */
export function nextRunToAttempt(facts: StageFacts, hasData = false): { row: number; goal: string; why: string } | null {
  const review = facts.review;
  if (!review?.schema.execution) return null;
  const i = review.items.findIndex((item) => awaitsAttempt(item, review.schema, hasData));
  if (i < 0) return null;
  const item = review.items[i];
  const field = review.schema.execution.producibleField ?? '';
  // A row the draft left for want of data is run on the file the project now holds (L-508).
  const why = producibleBy(item, review.schema) === 'needs_data'
    ? 'the data file it needed is attached now'
    : (item[field] ?? '').replace(/^promptmaster\s*[—–:-]*\s*/i, '').trim() || 'no dataset is needed';
  const goal = (item[review.schema.fields[0]?.key ?? ''] ?? '').trim().slice(0, 1500) || `Row ${i + 1}`;
  return { row: i + 1, goal, why: why.slice(0, 160) };
}

export interface RequiredMove {
  key: string;
  rationale: string;
  expected: string;
  params?: Record<string, unknown>;
}

/**
 * A finished stage a change reopened, to repair before anything else (6 Oct).
 *
 * Sean: "revising Output changed the recommendation to B, and Summary was
 * correctly flagged for rechecking. But Summary still recommended A." A stage
 * marked for a recheck is outstanding work (`outstandingWork`); this makes it
 * Go's next move, earliest first, so a repair upstream is carried into the
 * stages after it. Prose, list and review stages only — a manuscript or an
 * outline is the user's editor. `tried`: stages this run already rechecked,
 * so one that still cannot be closed is not repaired again in a loop.
 *
 * In a workflow that loops, only up to the stage the project is on: going
 * back a round marks the whole round stale, and repairing its Analysis before
 * its Investigate was redone did the round backwards (7 Oct, E2E). Otherwise
 * every stale stage, through to the final bundle: a fact changed at
 * Consistency left the finished announcement saying the old date (8 Oct,
 * TeamNotes). A stage whose repair failed is tried once more, no more.
 */
export const REPAIR_TRIES = 2;

/**
 * The repairs already tried, one stage id per try, for `staleRepair`.
 *
 * A reopened stage counts the tries for its current reopening (each repair
 * step records it as `stale_since`), so a later change reopens it afresh
 * (8 Oct, production). A measured repair of a finished stage (L-63) counts
 * only measured repairs: on production, TaskBoard's Output had been repaired
 * three times after fact changes, and those used up the measured repair's
 * tries before it was ever made (9 Oct).
 */
export function repairTries(steps: readonly AgentStep[], state: WorkflowState, thisRun: ReadonlySet<string>): string[] {
  return steps
    .filter((s) => s.action_key === 'recheck_stage' && triedToTheEnd(s))
    // Carrying accepted review findings into the manuscript is not a repair try: each
    // finding is carried once (`carriedKeys`), so findings accepted later are carried
    // too (17 Nov hand pass: two carries used both tries, and the two major findings
    // the user then accepted were never carried; Go asked for the review's approval).
    .filter((s) => !s.params?.accepted_fixes)
    .filter((s) => {
      const since = state.stages[String(s.params?.stage_id ?? '')]?.stale?.since;
      if (!since) return otherRepair(s) !== null;
      // Unmarked (a step the planner chose): counted within this run. A repair made for
      // something else — what a check carried forward, a measurement, a cut — is not a
      // try at this reopening (21 Nov, Sean: two repairs of i19 used up Final's tries
      // before the change that reopened it was ever repaired, and Go stopped).
      return s.params?.stale_since === since || (!s.params?.stale_since && otherRepair(s) === null && thisRun.has(s.id));
    })
    .map((s) => String(s.params?.stage_id ?? ''));
}

/** What a repair was for, when it was not a reopening: a carried-forward finding, a measurement or a cut. */
function otherRepair(s: Pick<AgentStep, 'params'>): 'carried' | 'measured' | 'cut' | null {
  if (Array.isArray(s.params?.carried)) return 'carried';
  if (s.params?.measured) return 'measured';
  if (s.params?.cut) return 'cut';
  return null;
}

/**
 * A repair the user stopped, or that a closed or reloaded tab cut off, was not
 * a try that failed (26 Oct, production: a Stop and a reload made two of the
 * three "tries" that left Findings "stuck" before a third ever ran).
 */
function triedToTheEnd(s: Pick<AgentStep, 'status'>): boolean {
  return s.status !== 'cancelled' && s.status !== 'interrupted';
}

/**
 * A reopened stage whose repairs are used up and which is still reopened, or
 * null (13 Oct, Sean's screenplay: Continuity stayed "awaiting recheck" after
 * its two repairs, and nothing said so until the objective check, three
 * stages later). It is the user's next decision, said as one.
 */
export function exhaustedRepair(template: WorkflowTemplate, state: WorkflowState, tried: readonly string[]): string | null {
  // Not past a current stage still being written, as `staleRepair` is not: it is done first, and what it
  // says is what the later repair reads (L-444, 6 Dec hand pass: Label check, asked for between Handoff draft
  // and Handoff check, was never drafted; Go stopped on Check's repairs, made before Label check existed).
  const here = template.stages.findIndex((s) => s.id === state.current_stage_id);
  const writing = ['in_progress', 'not_started'].includes(state.stages[state.current_stage_id]?.status ?? 'not_started');
  for (const [index, stage] of template.stages.entries()) {
    if (state.stages[stage.id]?.status !== 'stale') continue;
    if (writing && here >= 0 && index > here) continue;
    if (tried.filter((id) => id === stage.id).length >= REPAIR_TRIES) return stage.id;
  }
  return null;
}

/**
 * Go's steps without the repairs of a stage made before a stage was added ahead of it (L-444). Those read a
 * workflow without the new stage; the inserted stage's work is new input, and the repair that reads it is a
 * first try, not a third. Other steps are kept as they are.
 */
export function withoutTriesBeforeInsertion<S extends Pick<AgentStep, 'action_key' | 'params' | 'stage_id' | 'started_at'>>(
  steps: readonly S[],
  template: Pick<WorkflowTemplate, 'stages'>,
  events: readonly { type: string; stage_id?: string | null; created_at?: string | null }[]
): S[] {
  const order = new Map(template.stages.map((s, i) => [s.id, i]));
  const added = events.flatMap((e) => (e.type === 'stage_added' && e.stage_id && order.has(e.stage_id) && e.created_at ? [{ at: order.get(e.stage_id)!, when: e.created_at }] : []));
  if (!added.length) return [...steps];
  return steps.filter((s) => {
    if (s.action_key !== 'recheck_stage') return true;
    const i = order.get(String(s.params?.stage_id ?? s.stage_id ?? ''));
    if (i === undefined || !s.started_at) return true;
    return !added.some((a) => a.at < i && s.started_at < a.when);
  });
}

/**
 * Reopened stages Go has tried to repair, with how many tries this reopening
 * has had and what the last one came to. Everywhere a reopened stage is listed
 * it is said, so a failed repair does not read as a stage nobody has looked at
 * (8 Nov: "failed repairs remain visibly unresolved").
 */
export function unsettledRepairs(state: WorkflowState, steps: readonly AgentStep[]): Record<string, { tries: number; last: string }> {
  const out: Record<string, { tries: number; last: string }> = {};
  for (const [id, st] of Object.entries(state.stages)) {
    if (st?.status !== 'stale') continue;
    const since = st.stale?.since;
    const tried = steps.filter(
      (s) =>
        s.action_key === 'recheck_stage' &&
        (s.status === 'succeeded' || s.status === 'failed') &&
        String(s.params?.stage_id ?? s.stage_id) === id &&
        (!since || !s.params?.stale_since || s.params.stale_since === since)
    );
    if (tried.length) out[id] = { tries: tried.length, last: tried.at(-1)!.output };
  }
  return out;
}

/**
 * The stop for a change the user recorded with its impact shown first and has not decided (L-505), or null: the
 * stages it would update that the workflow holds and that are not skipped, and the change in the user's words.
 */
export function offeredChangeNeed(
  template: Pick<WorkflowTemplate, 'stages'>,
  state: Pick<WorkflowState, 'stages'>,
  currentStageId: string,
  offered: { at: string; affected: readonly { stage_id: string }[]; was?: readonly string[]; now?: readonly string[] } | null | undefined
): Extract<NeedsUser, { kind: 'offered_change' }> | null {
  if (!offered) return null;
  const stages = [...new Set(offered.affected.map((a) => a.stage_id))]
    .filter((id) => template.stages.some((s) => s.id === id) && state.stages[id]?.status !== 'skipped');
  if (!stages.length) return null;
  const change = offered.now?.length ? offered.now.join('; ') : offered.was?.length ? `no longer: ${offered.was.join('; ')}` : '';
  return { kind: 'offered_change', stageId: currentStageId, at: offered.at, stages, change };
}

/**
 * What kind of stop this is, for the card's heading (8 Nov: "what is my
 * business decision and what is an internal repair"). A repair is
 * PromptMaster's own unfinished work; a decision is the user's to make.
 */
export function needHeading(need: NeedsUser): 'suggestion' | 'repair' | 'decision' | 'waiting' {
  switch (need.kind) {
    case 'add_stage':
      return need.asked ? 'waiting' : 'suggestion';
    case 'skip_stage':
    case 'next_round':
      return 'suggestion';
    case 'repair_stuck':
      return 'repair';
    case 'objective_check':
      if (need.approvedOn) return 'decision';
      return need.finding === 'unmet' || need.finding === 'repair_limit' || need.finding === 'no_evidence' ? 'repair' : 'decision';
    case 'offered_change':
      return 'decision';
    case 'wait_for_jobs':
    case 'continue_budget':
    case 'unblock_stage':
    case 'paste_batch':
    case 'await_reviewers':
    case 'import_contacts':
    case 'set_objective':
      return 'waiting';
    default:
      return 'decision';
  }
}

/**
 * The `repair_stuck` need for a stage, from the repair steps recorded for it. The
 * tries, what is unresolved and the last attempt are of the same repairs: those for
 * what the last one was for (21 Nov, Sean: "3 repairs" counted one for a reopening
 * and two for i19, and "what is still unresolved" named the reopening, not i19).
 */
export function repairStuckNeed(state: WorkflowState, stageId: string, steps: readonly AgentStep[], fallbackWhy = ''): Extract<NeedsUser, { kind: 'repair_stuck' }> {
  const all = steps.filter((s) => s.action_key === 'recheck_stage' && triedToTheEnd(s) && String(s.params?.stage_id ?? s.stage_id) === stageId);
  const latest = all.at(-1);
  const purpose = latest ? otherRepair(latest) : null;
  const since = latest?.params?.stale_since;
  const repairs = !latest ? [] : purpose
    ? all.filter((s) => otherRepair(s) === purpose)
    : all.filter((s) => otherRepair(s) === null && (!since || !s.params?.stale_since || s.params.stale_since === since));
  const recent = repairs.slice(-Math.max(REPAIR_TRIES, 3));
  // A repair that failed its check may still have saved its attempt, so it can be seen (9 Nov).
  const saved = recent.filter((s) => {
    const c = (s.changes ?? {}) as { version_ids?: unknown; sections_written?: unknown };
    return (Array.isArray(c.version_ids) && c.version_ids.length > 0) || (Array.isArray(c.sections_written) && c.sections_written.length > 0);
  }).length;
  const last = recent.at(-1);
  return {
    kind: 'repair_stuck',
    stageId,
    why: (purpose === 'carried' ? carriedWhy(latest?.params?.carried) : '') || state.stages[stageId]?.stale?.reason || fallbackWhy || 'something it relied on changed',
    last: last?.output ?? '',
    tries: recent.length,
    saved,
  };
}

/** What carried-forward repairs were for, said once: the first row, and how many more. */
function carriedWhy(rows: unknown): string {
  const list = Array.isArray(rows) ? rows.filter((r): r is string => typeof r === 'string' && r.trim().length > 0) : [];
  if (!list.length) return '';
  const first = list[0].replace(/\s+/g, ' ').trim();
  const head = first.length > 300 ? `${first.slice(0, 297).trimEnd()}…` : first;
  return list.length > 1 ? `${head} (and ${list.length - 1} more)` : head;
}

/** The renderers whose reopened stages Go repairs (`staleRepair`). */
// 27 Nov: a reopened outreach stage is settled in code (`perform-outreach.ts::recheckOutreach`).
const REPAIRABLE: ReadonlySet<string> = new Set(['prose', 'list', 'review', 'long_form', 'outreach']);

/**
 * A reopened stage Go does not revise itself — a chapter plan, an assessment
 * — that `staleRepair` would otherwise have reached, or null. It is the user's
 * next decision: keep it as it is, or open it (2 Nov, production: a change to
 * Sources reopened a designed report's chapter plan with the rest; Go repaired
 * the rest, then spent three steps re-finishing the last stage before it
 * asked). Checked only once nothing is left to repair.
 */
export function unrepairableStale(template: WorkflowTemplate, state: WorkflowState, outlineToo = false): string | null {
  const loops = template.stages.some((s) => s.transitions.loop_to);
  const here = template.stages.findIndex((s) => s.id === state.current_stage_id);
  const reworking = ['in_progress', 'not_started'].includes(state.stages[state.current_stage_id]?.status ?? 'not_started');
  const ahead = !loops && !reworking;
  for (const [index, stage] of template.stages.entries()) {
    if (state.stages[stage.id]?.status !== 'stale' || REPAIRABLE.has(stage.renderer) || (outlineToo && stage.renderer === 'outline')) continue;
    if (here >= 0 && index > here && !ahead) continue;
    return stage.id;
  }
  return null;
}

export function staleRepair(
  template: WorkflowTemplate,
  state: WorkflowState,
  tried: readonly string[] = [],
  /** Measured requirements per stage (C1): a finished stage failing one is repaired too (L-63). */
  measured: Readonly<Record<string, readonly { satisfied: boolean; label: string; detail?: string }[]>> = {},
  /**
   * Stages with a saved version. A stage still in progress that has one and
   * fails a measured requirement is repaired as well (11 Oct, survey brief:
   * "If length is the issue, I'd expect Go to shorten the brief … save it,
   * and recheck automatically").
   */
  drafted: ReadonlySet<string> = new Set(),
  /**
   * Under "handle them for me": review findings carried forward as still
   * unmet, and the finished deliverable they are about. Revised and rechecked
   * rather than waited on (12 Oct; Sean: "If it needs correcting, I'd expect
   * Go to revise and recheck automatically under these settings").
   */
  carried: { deliverableId: string; rows: readonly string[] } | null = null,
  /** Per long-form stage: sections cut off at the length limit (8 Nov). Finished before anything else. */
  cut: Readonly<Record<string, readonly string[]>> = {},
  /** Under "handle them for me" a reopened chapter plan is Go's too, keeping its chapters (8 Nov). */
  outlineToo = false,
  /**
   * Findings the reviews after a manuscript accepted, not yet in it (17 Nov,
   * Hidden Innovation): carried into the chapters they concern, under any policy,
   * because the user accepted them. Without this Go copied the manuscript.
   */
  fixes: { deliverableId: string; rows: readonly FixToCarry[] } | null = null,
  /**
   * Stages waiting on the user's choice between a folder rule and a note (L-280):
   * never revised meanwhile, even when a change before them reopened them (24 Nov
   * pass: Go rewrote a held report after the stages before it changed).
   */
  held: ReadonlySet<string> = new Set(),
  /**
   * Corrections a check accepted that the stage they correct does not have yet (L-505, the client's Cedar Span):
   * made in code exactly as accepted, then the check reads the text again. Those the user accepted are made under any
   * policy, as `fixes` are; the caller leaves out Go's own unless routine decisions are Go's.
   */
  corrections: readonly PendingCorrection[] = []
): RequiredMove | null {
  const loops = template.stages.some((s) => s.transitions.loop_to);
  const here = template.stages.findIndex((s) => s.id === state.current_stage_id);
  // Past the current stage only when the work up to it is settled — not while
  // the user has gone back to redo it — and only what a change reopened (a
  // stage reopened by going back carries no `stale` record).
  const reworking = ['in_progress', 'not_started'].includes(state.stages[state.current_stage_id]?.status ?? 'not_started');
  const ahead = !loops && !reworking;
  for (const [index, stage] of template.stages.entries()) {
    const st = state.stages[stage.id];
    if (held.has(stage.id)) continue;
    if (here >= 0 && index > here && !(ahead && st?.stale)) continue;
    if (tried.filter((id) => id === stage.id).length >= REPAIR_TRIES) {
      // Every stage after it reads this one. Repairing them against text that
      // could not be settled carries the problem on and pays for it twice
      // (9 Nov, production: Go skipped the Core plan and rewrote the chapter
      // plan and documents against it). `exhaustedRepair` then puts it to the user.
      if (st?.status === 'stale') return null;
      continue;
    }
    // 8 Nov (production): eight chapters of a book ended mid-sentence and every
    // stage was marked done. Finished here without touching what was written.
    const cutHere = stage.renderer === 'long_form' && st?.status !== 'stale' && (isDone(st?.status) || st?.status === 'in_progress') ? (cut[stage.id] ?? []) : [];
    if (cutHere.length && (here < 0 || index <= here || ahead)) {
      return {
        key: 'recheck_stage',
        rationale: `${stage.label} has text cut off mid-sentence: ${cutHere.join('; ')}. Finishing it comes before anything else; what is already written stays as it is.`,
        expected: `Each cut section carried on from where it stopped to a complete ending.`,
        params: { stage_id: stage.id, cut: true },
      };
    }
    // L-63 (9 Oct): "Announcement: 100–140 words — 74 words" on a finished
    // stage was reported and left; it is repaired, and the stage stays finished.
    const open = st?.status === 'in_progress' && drafted.has(stage.id);
    const failing = (isDone(st?.status) || open) && stage.renderer === 'prose' ? (measured[stage.id] ?? []).filter((m) => !m.satisfied) : [];
    if (failing.length && (here < 0 || index <= here || ahead)) {
      const list = failing.map((m) => `${m.label} — measured ${m.detail ?? 'not met'}`).join('; ');
      return {
        key: 'recheck_stage',
        rationale: `${stage.label} ${open ? 'is drafted' : 'is finished'}, but a requirement measured in code is not met: ${list}. This is routine: I revise it to meet ${failing.length === 1 ? 'it' : 'them'}, keep everything else it says, save it and measure again.`,
        expected: `A new version of ${stage.label} that meets ${failing.map((m) => m.label).join('; ')}, measured again in code.`,
        params: { stage_id: stage.id, measured: true },
      };
    }
    if (st?.status !== 'stale') {
      const mine = stage.renderer === 'prose' && (isDone(st?.status) || open) ? corrections.filter((c) => c.stageId === stage.id).slice(0, 8) : [];
      if (mine.length) {
        const from = [...new Set(mine.map((c) => `${c.fromLabel} v${c.fromVersion}`))].join(' and ');
        const said = mine.map((c) => (c.replacement !== null ? `"${c.old}" → "${c.replacement}"` : `take out "${c.old}"`)).join('; ');
        return {
          key: 'recheck_stage',
          rationale: `${from} accepted ${mine.length === 1 ? 'a correction' : `${mine.length} corrections`} that ${stage.label} does not have yet: ${said}. I make ${mine.length === 1 ? 'it' : 'them'} exactly as accepted, change nothing else, and save ${stage.label}.`,
          expected: `A new version of ${stage.label} with the accepted ${mine.length === 1 ? 'correction' : 'corrections'} in it, word for word.`,
          params: {
            stage_id: stage.id,
            corrections: mine.map((c) => ({ key: c.key, old: c.old, replacement: c.replacement, from: `${c.fromLabel} v${c.fromVersion}` })),
            // A wording the text holds more than once is left to a writer, told the rows as accepted findings.
            carried: mine.map((c) => (c.replacement !== null ? `Replace "${c.old}" with "${c.replacement}"` : `Take out "${c.old}"`)),
            accepted_fixes: true,
          },
        };
      }
      if (fixes?.rows.length && stage.id === fixes.deliverableId && stage.renderer === 'long_form' && (isDone(st?.status) || st?.status === 'in_progress')) {
        const rows = fixes.rows.slice(0, 8);
        return {
          key: 'recheck_stage',
          rationale: `The review accepted ${rows.length === 1 ? 'a finding' : `${rows.length} findings`} that ${rows.length === 1 ? 'is' : 'are'} not in ${stage.label} yet: ${rows.map((r) => `"${r.text.length > 160 ? `${r.text.slice(0, 157).trimEnd()}…` : r.text}"`).join('; ')}. I carry ${rows.length === 1 ? 'it' : 'them'} into the chapters ${rows.length === 1 ? 'it concerns' : 'they concern'}, keep everything else, save the manuscript and have the review read it again.`,
          expected: `A new version of ${stage.label} with the accepted findings in its chapters; the review is then rechecked against it.`,
          params: { stage_id: stage.id, carried: rows.map((r) => r.text), fix_keys: rows.map((r) => r.key), accepted_fixes: true },
        };
      }
      // A manuscript gets what a review carried forward too (17 Nov): until then only prose did.
      if (carried?.rows.length && stage.id === carried.deliverableId && (isDone(st?.status) || open || (stage.renderer === 'long_form' && st?.status === 'in_progress')) && (stage.renderer === 'prose' || stage.renderer === 'long_form')) {
        const rows = carried.rows.slice(0, 8);
        return {
          key: 'recheck_stage',
          rationale: `A review carried forward ${rows.length === 1 ? 'a finding' : `${rows.length} findings`} saying ${stage.label} is still not right: ${rows.map((r) => `"${r.length > 160 ? `${r.slice(0, 157).trimEnd()}…` : r}"`).join('; ')}. Under your routine-decision policy I revise ${stage.label} to address ${rows.length === 1 ? 'it' : 'them'}, keep everything else, save it and recheck.`,
          expected: `A new version of ${stage.label} that addresses the carried-forward findings; the review is then rechecked against it.`,
          params: { stage_id: stage.id, carried: rows },
        };
      }
      continue;
    }
    // L-64 (9 Oct): a reopened manuscript is repaired by revising its sections.
    if (!REPAIRABLE.has(stage.renderer) && !(outlineToo && stage.renderer === 'outline')) continue;
    return {
      key: 'recheck_stage',
      rationale: `${stage.label} was reopened: ${(st.stale?.reason ?? 'something it relied on changed').replace(/[.\s]+$/, '')}. Repairing it keeps the project consistent.`,
      expected: `A new version of ${stage.label} that keeps what still holds and replaces what the change superseded; then it is marked complete again.`,
      params: { stage_id: stage.id, ...(st.stale?.since ? { stale_since: st.stale.since } : {}) },
    };
  }
  return null;
}

/**
 * Rows whose proposed status Go may confirm under "handle them for me" (6 Oct:
 * "Autonomous stopped at three row-status decisions instead of preparing the
 * repairs"). Not on a stage with an approval reserved to the user and blocking
 * — Analysis's "I accept each verdict" — where the rows are that decision.
 */
export function policyConfirmable(
  stage: StageDefinition,
  facts: StageFacts,
  routine: RoutineDecisions | undefined
): number {
  if (routine !== 'handle' || !facts.review) return 0;
  const reserved = stage.exit_criteria.some((c) => c.check === 'manual' && c.blocking && c.authority !== 'delegable');
  if (reserved) return 0;
  return confirmableProposals(facts.review.items, facts.review.schema).length;
}

/**
 * The routine approval Go may commit on this stage now, or null (5 Oct).
 *
 * Only under "Routine decisions: handle them for me"; only a blocking box the
 * template marks delegable; and not one whose check already failed on the
 * current version (`tried`) — that is work to revise toward, not to re-check.
 */
export function delegableToCommit(
  stage: StageDefinition,
  stageEvaluation: StageEvaluation,
  routine: RoutineDecisions | undefined,
  tried: readonly string[] = []
): ExitCriterion | null {
  if (routine !== 'handle') return null;
  for (const unmet of stageEvaluation.unmet) {
    if (!unmet.blocking || !unmet.manual || tried.includes(unmet.id)) continue;
    const c = stage.exit_criteria.find((x) => x.id === unmet.id);
    if (c?.check === 'manual' && c.authority === 'delegable') return c;
  }
  return null;
}

/** Repairs Go makes, unasked, toward one refused routine approval since the user last gave a direction. */
export const COMMIT_REPAIRS = 1;

/** A routine approval whose check failed on the current version: what the check said, and the repairs it has had. */
export interface RefusedCommit {
  criterionId: string;
  reason: string;
  repairs: number;
}

const REFUSED_TAIL = / (?:I will revise toward it rather than ask you; it|It) is committed only once it holds\.$/;

/**
 * The routine approvals Go's check refused on the current version (12 Nov).
 *
 * A client, on an executive-search simulation: "Go marked a draft approval as
 * routine, then stopped and asked me to approve it". The check had refused it
 * over one line; two rounds of check-and-apply had used the stage's polishing
 * moves, so nothing was left to revise with and the approval went to the user.
 * A refusal names what to change, so it gets one repair of its own, counted
 * here from the steps: `repairs` since the user last gave a direction.
 *
 * A refusal is of the version it checked. The step says which one; a step
 * saved before it did is placed by when it started, which the database
 * stamped, like the version. Its finish was stamped by the browser: on a
 * device 31 seconds fast (13 Nov, production) the refusal read as newer than
 * the version the repair then made, so the repaired work was never checked.
 */
export function refusedCommits(
  steps: readonly Pick<AgentStep, 'action_key' | 'stage_id' | 'status' | 'params' | 'output' | 'changes' | 'started_at' | 'finished_at'>[],
  stageId: string,
  head: { id?: string | null; created_at?: string | null } | null | undefined
): RefusedCommit[] {
  const since = steps.map((s) => s.action_key).lastIndexOf(USER_ANSWER_STEP) + 1;
  const out: RefusedCommit[] = [];
  for (const s of steps) {
    if (s.action_key !== 'commit_delegated' || s.stage_id !== stageId || s.status !== 'failed') continue;
    const checked = s.changes?.checked_version_id;
    const ofHead = typeof checked === 'string' && head?.id ? checked === head.id : (s.started_at ?? s.finished_at ?? '') >= (head?.created_at ?? '');
    if (!ofHead) continue;
    const criterionId = String(s.params?.criterion_id ?? '');
    if (!criterionId || out.some((r) => r.criterionId === criterionId)) continue;
    const said = typeof s.changes?.check_reason === 'string' ? s.changes.check_reason : (s.output ?? '').split(': not met — ')[1]?.replace(REFUSED_TAIL, '') ?? '';
    const repairs = steps.slice(since).filter(
      (r) => r.action_key === 'revise_stage' && r.stage_id === stageId && r.params?.repairs_criterion === criterionId
    ).length;
    out.push({ criterionId, reason: said.trim(), repairs });
  }
  return out;
}

/** The refused routine approval Go may still repair on this stage, or null. Only under "handle them for me". */
export function refusalToRepair(
  stage: StageDefinition,
  stageEvaluation: StageEvaluation,
  routine: RoutineDecisions | undefined,
  refused: readonly RefusedCommit[] = []
): (RefusedCommit & { label: string }) | null {
  if (routine !== 'handle') return null;
  for (const unmet of stageEvaluation.unmet) {
    if (!unmet.blocking || !unmet.manual) continue;
    const r = refused.find((x) => x.criterionId === unmet.id);
    if (!r || !r.reason || r.repairs >= COMMIT_REPAIRS) continue;
    const c = stage.exit_criteria.find((x) => x.id === unmet.id);
    if (c?.check === 'manual' && c.authority === 'delegable') return { ...r, label: unmet.label };
  }
  return null;
}

/** What the repair is told: the one thing the check named, and nothing else. */
export function refusalInstruction(label: string, reason: string): string {
  return (
    `The approval "${label}" was checked against this version and did not hold. The check said: ${reason} ` +
    'Change only what that names, so the approval holds, and keep everything else exactly as it is. ' +
    'Where it is about who approved something the project states as approved and names nobody for, write "approver not specified": ' +
    'that is the complete record, never something to confirm.'
  );
}

/**
 * What the stage itself still requires, in order, before anything optional:
 * finish a cut-off draft; then — once only the user's approval is left —
 * apply the check's findings and check again, so the user is asked to approve
 * work that has had its fixes (Sean, 4 Oct: "finish the incomplete artifact;
 * apply the stage-check findings it can handle; re-check; if only a human
 * approval remains, stop and ask me; only then choose optional actions").
 *
 * Pure. Only moves in `allowed` are returned, so the polish cap still bounds
 * apply and check.
 */
export function requiredWork(input: {
  stage: StageDefinition;
  facts: StageFacts;
  stageEvaluation: StageEvaluation;
  allowed: readonly string[];
  /** The project's "Routine decisions", and approvals whose check failed on the current version. */
  routine?: RoutineDecisions;
  commitTried?: readonly string[];
  /** Those refusals with what the check said (`refusedCommits`): one of them may get a repair. */
  commitRefused?: readonly RefusedCommit[];
  /**
   * The stage's rows name sources Go has not yet looked up and read in this
   * run (5 Oct: verify what it legitimately can before asking).
   */
  lookupDue?: boolean;
  /**
   * A workflow that loops (Exploration): `staleDraft` when this stage still
   * holds last round's draft. Left to the planner, both moves below were
   * skipped on production (5 Oct) — it reasoned, or asked, instead of
   * drafting, and never proposed the next round.
   */
  round?: { staleDraft: boolean };
  /** Computations the run may still try against this table (`runAttemptsFor`). */
  runAttemptsLeft?: number;
  /** The project holds a data file (L-508): a row left for want of data is run on it. */
  hasData?: boolean;
  /** The user said to approve the current version as it stands (`approvedAsItStands`). */
  asItStands?: boolean;
}): RequiredMove | null {
  const { stage, facts, stageEvaluation, allowed, round } = input;
  const can = (k: string) => allowed.includes(k);

  if (can('extract_facts')) {
    return {
      key: 'extract_facts',
      rationale: 'The attached documents state facts that are not on record yet; recording them, each quoted from its file, means every stage and check reads the same evidence.',
      expected: 'The documents\' facts recorded as accepted facts under your routine-decision policy, each citing its file.',
    };
  }

  if (can('confirm_proposals')) {
    return {
      key: 'confirm_proposals',
      rationale: `${stage.label}'s proposed statuses stand as they are, and your routine decisions are mine to handle.`,
      expected: 'Each proposal confirmed, recorded as confirmed under your routine-decision policy.',
    };
  }

  if (can('research_contacts')) {
    const left = facts.outreach?.researchLeft ?? 0;
    return {
      key: 'research_contacts',
      rationale: facts.outreach?.running
        ? `You are filling in the blanks on ${stage.label}; Go waits for it.`
        : `${stage.label} has ${left} contact${left === 1 ? '' : 's'} missing a person, an address or a detail.`,
      expected: 'Each value found saved with the page it came from; an uncertain address or person left for you to decide.',
    };
  }
  if (can('draft_outreach')) {
    return {
      key: 'draft_outreach',
      rationale: facts.outreach?.messageEmpty
        ? `${stage.label} has no standard message yet.`
        : `${stage.label}'s emails do not match the contacts and the message yet.`,
      expected: facts.outreach?.messageEmpty
        ? 'The standard first email and a follow-up, written from the brief.'
        : 'An email per ready contact, made from the message; edits made by hand kept.',
    };
  }

  if (facts.batch?.offered && can('assess_batch')) {
    return {
      key: 'assess_batch',
      rationale: facts.batch.left
        ? `${stage.label} has items left from your paste that are not judged yet.`
        : `${stage.label} was given a sample batch and has judged nothing yet.`,
      expected: 'Each item in the batch judged against the earlier stages, in a table on this stage.',
    };
  }

  if (round?.staleDraft && can('draft_stage')) {
    return {
      key: 'draft_stage',
      rationale: `${stage.label} still holds last round's draft; this round needs its own.`,
      expected: `A new draft of ${stage.label} built on what this round found.`,
    };
  }
  if (round && stage.transitions.loop_to && stageEvaluation.canAdvance && can('propose_next_round')) {
    return {
      key: 'propose_next_round',
      rationale: `This round's question is written; the next round can take it on.`,
      expected: 'A proposal to start the next round, for you to accept.',
    };
  }

  if (facts.draft?.truncated && can('continue_writing')) {
    return {
      key: 'continue_writing',
      rationale: `The ${stage.label} draft was cut off before it finished; finishing it comes before anything else.`,
      expected: 'The draft continues from where it stopped, as a new version.',
    };
  }

  if (input.lookupDue && can('check_literature')) {
    return {
      key: 'check_literature',
      rationale: `${stage.label} names sources; looking them up and reading their abstracts comes before handing the rows to you.`,
      expected: 'Each source found in OpenAlex and checked against its row where the abstract allows; the rest left for you.',
    };
  }

  // A row PromptMaster can carry out from what the project states is
  // carried out, not handed to the user as "not run" (Q1a; Sean, 9 Oct).
  const attempt = (input.runAttemptsLeft ?? 0) > 0 && can('run_computation') ? nextRunToAttempt(facts, input.hasData) : null;
  if (attempt) {
    return {
      key: 'run_computation',
      rationale: `Row ${attempt.row} of ${stage.label} is work PromptMaster can carry out from what the project states (${attempt.why}); running it rather than leaving it "not run".`,
      expected: 'The computation run in the sandbox and its output recorded on the row, or the exact reason it could not run.',
      params: { row: attempt.row, goal: attempt.goal },
    };
  }

  // An approval given on an earlier version, the stage changed since: the current version is checked and its
  // findings applied before the user is asked again, as for a first approval (L-320, museum print job: v8, a
  // repair, was put to the user unchecked; once approved, a check of it made v9 and a second question).
  if (facts.reapprovalDue && !onlyApprovalLeft(stageEvaluation) && facts.draft && !input.asItStands) {
    const findings = facts.evaluationFindings;
    if (findings?.aboutHead && findings.count > 0 && can('apply_findings')) {
      return {
        key: 'apply_findings',
        rationale: `Your approval of ${stage.label} was given on an earlier version, and the check of this one raised ${findings.count} finding${findings.count === 1 ? '' : 's'} Go can fix before asking you again.`,
        expected: 'A new version with the findings applied.',
      };
    }
    if (!facts.draft.checked && can('evaluate_stage')) {
      return {
        key: 'evaluate_stage',
        rationale: `Your approval of ${stage.label} was given on an earlier version; checking this one first, so what you approve again has been checked.`,
        expected: 'A check of the current version against the objective.',
      };
    }
  }
  if (!onlyApprovalLeft(stageEvaluation)) return null;
  // A table (review, list) has no draft to check or apply findings to, but
  // its routine approval is still Go's to commit. Until 2 Nov it fell through
  // the draft guard below, so a requirements check whose nine findings Go had
  // just decided stopped for "I have accepted or rejected each finding" under
  // "Handle them for me" (Sean, tattoo test).
  if (!facts.draft) return commitRoutine(stage, stageEvaluation, input, can);

  const findings = facts.evaluationFindings;
  if (!input.asItStands && findings?.aboutHead && findings.count > 0 && can('apply_findings')) {
    return {
      key: 'apply_findings',
      rationale: `Only your approval is left on ${stage.label}, and the stage check raised ${findings.count} finding${findings.count === 1 ? '' : 's'} Go can fix first.`,
      expected: 'A new version with the findings applied.',
    };
  }
  if (!input.asItStands && !facts.draft.checked && can('evaluate_stage')) {
    return {
      key: 'evaluate_stage',
      rationale: `Only your approval is left on ${stage.label}; checking this version first, so you approve work that has been checked.`,
      expected: 'A check of the current version against the objective.',
    };
  }
  // A routine approval is not given over a check that found the version incomplete, or that found something
  // wrong with what it says, which Go could not fix here: that is put to the user (L-412, Oak Hall's Draft labels).
  if (!input.asItStands && findings?.aboutHead && (findings.incomplete || (findings.substantive ?? 0) > 0)) return null;
  return commitRoutine(stage, stageEvaluation, input, can) ?? (input.asItStands ? null : repairRefused(stage, stageEvaluation, input, can));
}

/**
 * A routine approval the check refused: revised for what the check named, once,
 * and checked again (12 Nov). Left to the planner this was a revision of its
 * own wording, or a question; with the polishing moves used up it was neither,
 * and the user was asked to approve what Go had just refused.
 */
function repairRefused(
  stage: StageDefinition,
  stageEvaluation: StageEvaluation,
  input: { routine?: RoutineDecisions; commitRefused?: readonly RefusedCommit[] },
  can: (k: string) => boolean
): RequiredMove | null {
  const refused = refusalToRepair(stage, stageEvaluation, input.routine, input.commitRefused);
  if (!refused || !can('revise_stage')) return null;
  return {
    key: 'revise_stage',
    rationale: `"${refused.label}" did not hold on this version: ${refused.reason} Changing ${stage.label} for that and nothing else, then checking the approval again.`,
    expected: 'A new version that changes only what the check named; the approval is then checked against it.',
    params: { instruction: refusalInstruction(refused.label, refused.reason), repairs_criterion: refused.criterionId },
  };
}

/** A routine approval, under "handle them for me": checked, then committed (5 Oct). */
function commitRoutine(
  stage: StageDefinition,
  stageEvaluation: StageEvaluation,
  input: { routine?: RoutineDecisions; commitTried?: readonly string[] },
  can: (k: string) => boolean
): RequiredMove | null {
  const routine = delegableToCommit(stage, stageEvaluation, input.routine, input.commitTried);
  if (routine && can('commit_delegated')) {
    return {
      key: 'commit_delegated',
      rationale: `"${routine.label}" is a routine approval, and your routine decisions are mine to handle; checking ${stage.label} against it before committing it.`,
      expected: 'The approval checked against the stage and, if it holds, committed under your routine-decision policy.',
      params: { criterion_id: routine.id },
    };
  }
  return null;
}

/** A choice an earlier stage still waits for the user to make. */
export interface EarlierChoice {
  stageId: string;
  criterionId: string;
  label: string;
}

/**
 * The first stage before `stageId` that is not finished and waits on a choice only the
 * user makes: a reserved approval worded as a choice, not given (L-277 follow-up).
 * 22 Nov, production pass on the vendor example: after a quote change set the choice
 * aside and Go updated the work, the run stopped on the final memo's sign-off, with the
 * choice it records listed second under "Also waiting on you".
 */
export function earlierChoiceWaiting(
  template: Pick<WorkflowTemplate, 'stages'>,
  state: Pick<WorkflowState, 'stages'>,
  manualChecks: Record<string, boolean> | null | undefined,
  stageId: string
): EarlierChoice | null {
  for (const stage of template.stages) {
    if (stage.id === stageId) return null;
    const status = state.stages[stage.id]?.status;
    if (!status || isDone(status) || status === 'skipped' || status === 'not_started') continue;
    const c = stage.exit_criteria.find(
      (x) => x.check === 'manual' && x.blocking && x.authority !== 'delegable' && !manualChecks?.[x.id] && asksForDecision(x.label)
    );
    if (c) return { stageId: stage.id, criterionId: c.id, label: c.label };
  }
  return null;
}

/**
 * Decide, before the planner is asked, whether the next move is the user's.
 *
 * `outlineStageId` is the stage that holds the outline (Book's Outline stage),
 * so a need raised on the approval or drafting stage points at where the
 * approval happens.
 */
export function needsUser(input: {
  state: WorkflowState;
  stage: StageDefinition;
  facts: StageFacts;
  stageEvaluation: StageEvaluation;
  allowed: readonly string[];
  policy: ExecutionPolicy;
  outlineStageId: string | null;
  /** The user already said "draft them anyway" for this many sections. */
  largeJobAcknowledged?: number | null;
  /** Sources on the rows Go has not yet looked up and read in this run. */
  lookupDue?: boolean;
  /** The project's "Routine decisions", and approvals whose check failed on the current version. */
  routine?: RoutineDecisions;
  commitTried?: readonly string[];
  /** Those refusals with what the check said (`refusedCommits`). */
  commitRefused?: readonly RefusedCommit[];
  /**
   * How many more computations the run may try against this stage's table:
   * above zero only when the table's rows are things a sandbox run can carry
   * out, the project holds data, and the run has not yet tried once per row.
   */
  runAttemptsLeft?: number;
  /** The project holds a data file (L-508). */
  hasData?: boolean;
  /** The user said to approve the current version as it stands (`approvedAsItStands`). */
  asItStands?: boolean;
  /** Undecided findings on other stages that block finishing (`openRowsOf`). */
  openElsewhere?: readonly OpenRow[];
  /** A choice an earlier stage still waits for (`earlierChoiceWaiting`): asked before this stage's own sign-off. */
  earlierChoice?: EarlierChoice | null;
  /** Records approved one by one: an approval left is held while later records are drafted (L-379). */
  holdApprovals?: boolean;
}): NeedsUser | null {
  const { state, stage, facts, stageEvaluation, allowed, policy, outlineStageId } = input;

  const current = state.stages[stage.id];
  if (current?.status === 'blocked') {
    return {
      kind: 'unblock_stage', stageId: stage.id, reason: current.blocked?.reason ?? '', blockKind: current.blocked?.kind ?? 'needs_decision',
      ...(current.blocked?.kinds?.length ? { blockKinds: current.blocked.kinds } : {}),
    };
  }

  // An outline exists but drafting is not bound to it: only the user approves.
  if (facts.outline && facts.outline.namedSections > 0 && !facts.outline.headApproved) {
    return {
      kind: 'approve_outline', stageId: stage.id,
      versionNumber: facts.outline.head?.version_number ?? null, unsavedDraft: facts.outline.unsavedDraft,
    };
  }
  const wantsApproval = stage.exit_criteria.some((c) => c.rule?.type === 'outline_approved');
  const approvalUnmet = stageEvaluation.unmet.some((c) => stage.exit_criteria.find((x) => x.id === c.id)?.rule?.type === 'outline_approved');
  // A stage that holds the outline and asks for it approved, with no outline
  // written yet, is Go's to generate, not the user's to approve (2 Nov,
  // production: a designed Chapter plan stage was empty and Go stopped on
  // "Approve the outline", which answered "There is no saved outline").
  const outlineEmptyHere = facts.outline !== undefined && facts.outline.namedSections === 0;
  if (wantsApproval && approvalUnmet && outlineStageId && !outlineEmptyHere) {
    return { kind: 'approve_outline', stageId: outlineStageId, versionNumber: null, unsavedDraft: false };
  }
  if (facts.manuscript && !facts.manuscript.approvedOutlineVersionId && outlineStageId) {
    return { kind: 'approve_outline', stageId: outlineStageId, versionNumber: null, unsavedDraft: false };
  }

  // Nothing to judge yet, and nothing Go can fetch: said plainly, before any planner
  // call. Left to the planner it told testers to "attach a data file" (6 Nov, production).
  // Not while another stage waits for a recheck (28 Nov, Sean, Helix Alder; L-336): the stop for
  // contacts stood while the brief before it was reopened, and Go never went back to it.
  const otherStale = Object.entries(state.stages).some(([id, s]) => id !== stage.id && s?.status === 'stale');
  if (!otherStale && facts.batch && !facts.batch.offered) return { kind: 'paste_batch', stageId: stage.id, noun: facts.batch.noun };
  // Reviewer comments are the user's to bring: nothing is drafted here, and no choice among changes is asked, before
  // one exists (L-522, Cobalt Replay: "I choose which reviewer changes to accept" was asked of rows Go wrote itself).
  if (!otherStale && facts.heldForReviewers?.role === 'reviewers') return { kind: 'await_reviewers', stageId: stage.id, quote: facts.heldForReviewers.quote };
  // The same for an outreach list with no contacts: left to the planner, it sent the user to the Data panel (26 Nov).
  if (!otherStale && facts.outreach?.part === 'contacts' && facts.outreach.empty && !facts.outreach.running) return { kind: 'import_contacts', stageId: stage.id };

  // FR-18: a large drafting run under Autonomous is a spend the user confirms.
  if (policy === 'autonomous' && allowed.includes('draft_sections') && facts.manuscript) {
    const unwritten = facts.manuscript.total - facts.manuscript.complete;
    if (isLargeJob(unwritten) && input.largeJobAcknowledged !== unwritten) {
      return { kind: 'large_job', stageId: stage.id, sections: unwritten };
    }
  }

  // The findings left are the ones that change the work: the user's call (B3).
  // …unless they are runs and the data to carry them out is here: then a
  // computation can settle a row, and stopping first would leave the data unused.
  const canRun = Boolean(facts.review?.outcome && facts.review.schema.execution && (input.runAttemptsLeft ?? 0) > 0);
  // …or rows still waiting for a proposal Go can make first (3 Oct).
  const canPropose = allowed.includes('propose_statuses') || allowed.includes('confirm_proposals');
  const canLookUp = Boolean(input.lookupDue && allowed.includes('check_literature'));
  // A table that says it does not block finishing never stops Go (C3, 8 Oct):
  // its rows are left as they are, listed as optional. Under "Handle them for
  // me" a required table's rows are Go's to propose and confirm first.
  // A status rule marked not blocking says so too (26 Oct, production:
  // Exploration's "Every test has a verdict" stopped an autonomous run for 8
  // tests the template itself calls optional).
  const optionalRows = Boolean(facts.review?.outcome) &&
    (!rowsRequired(stage) || !stage.exit_criteria.some((c) => c.blocking && c.rule?.type === 'every_item_has_status'));
  if (facts.review && !optionalRows && facts.review.material.length > 0 && facts.review.routine.length === 0 && !canRun && !canPropose && !canLookUp) {
    const proposed = confirmableProposals(facts.review.material, facts.review.schema).length;
    return facts.review.outcome
      ? {
          kind: 'decide_rows', stageId: stage.id, count: facts.review.material.length, itemLabel: facts.review.schema.itemLabel,
          // Rows PromptMaster already proposed a status for: one click confirms them (3 Oct).
          ...(proposed > 0 ? { proposed } : {}),
        }
      : {
          kind: 'triage_findings', stageId: stage.id, count: facts.review.material.length,
          // Why each is the user's, said as it is (30 Nov, Sean's Cedar Span: a minor finding that
          // changed a supplied fact was stopped on as "major or unrated").
          ...(facts.review.changesFacts ? { changesFacts: facts.review.changesFacts } : {}),
        };
  }

  // Everything left to do here is a box only the user ticks. A revise move
  // does not count as work left: revising cannot tick a box, and counting
  // it let an autonomous run move past Positioning with its one required
  // box unticked instead of stopping here (production pass, 2026-09-29).
  const blockingUnmet = stageEvaluation.unmet.filter((c) => c.blocking);
  const workLeft =
    allowed.some((k) => STAGE_WORK_MOVES.has(k)) ||
    // Computations the project's data can still carry out are work, not reasoning.
    (allowed.includes('run_computation') && (input.runAttemptsLeft ?? 0) > 0) ||
    // So is going back for the further work the saved analysis asks for (Q2).
    allowed.includes('return_to_stage') ||
    // An optional automatic item still open is something a lookup or a run may settle.
    (!onlyApprovalLeft(stageEvaluation) && allowed.some((k) => REASONING_MOVES.has(k))) ||
    requiredWork({ stage, facts, stageEvaluation, allowed, routine: input.routine, commitTried: input.commitTried, commitRefused: input.commitRefused, asItStands: input.asItStands, runAttemptsLeft: input.runAttemptsLeft, hasData: input.hasData }) !== null;
  // A routine approval whose check failed is repaired, not asked about: Go
  // revises toward it and checks again (Sean, 5 Oct: "'Ask the user' should
  // not be the default response to every failed check").
  const repairable =
    input.routine === 'handle' &&
    allowed.includes('revise_stage') &&
    blockingUnmet.some((c) => (input.commitTried ?? []).includes(c.id) && authorityOf(stage, c.id) === 'delegable');
  // A record whose only open item is its approval is held, not stopped at, while the records after it are
  // still to draft (L-379): the approval waits in the list of what waits on the user.
  if (input.holdApprovals && blockingUnmet.length > 0 && blockingUnmet.every((c) => c.manual) && allowed.includes('advance_stage')) return null;
  if (blockingUnmet.length > 0 && blockingUnmet.every((c) => c.manual) && !workLeft && !repairable) {
    // The user's own decisions first; a routine one is asked only when the policy says ask. Of the user's,
    // an approval worded as the choice comes before the stage's plain sign-off (L-422, 5 Dec, production pass
    // on Marsh Point: "I decide which source governs the dock and time" waited behind "I approve this final
    // handoff", so the choice was asked as an open question and its own approval was left to ask again).
    const rank = (x: { id: string; label: string }) => (authorityOf(stage, x.id) === 'delegable' ? 2 : asksForDecision(x.label) ? 0 : 1);
    const c = [...blockingUnmet].sort((a, b) => rank(a) - rank(b))[0];
    const authority = authorityOf(stage, c.id) === 'delegable' ? (input.routine === 'handle' ? undefined : 'policy_ask') : 'reserved';
    // A sign-off on later work waits for the choice it records: that is the question to ask.
    if (input.earlierChoice && authority === 'reserved') {
      const e = input.earlierChoice;
      return { kind: 'tick_criterion', stageId: e.stageId, criterionId: e.criterionId, label: e.label, authority: 'reserved' };
    }
    // A version that quotes a cited version in other values is repaired before its approval is asked (L-480, the
    // client's Willow Room: the final approval was asked of a handoff quoting 9:00 a.m. as Draft notice v3).
    if (facts.evaluationFindings?.quoteDiffers && (allowed.includes('apply_findings') || allowed.includes('revise_stage'))) return null;
    // A plan the check found blocked is not approved as it stands (L-413, a client's Willow Room: "approve
    // this seating plan as it stands" of a plan that seats 18 of 24). The decision is a constraint.
    if (facts.evaluationFindings?.blocked) {
      return {
        kind: 'answer_question',
        question: `${stage.label} finds that no plan can meet the requirements as they stand: ${facts.evaluationFindings.blocked.replace(/\.$/, '')}. Do you want to change a constraint (say which, and to what), or leave it blocked? Its approval is asked once a version meets every requirement.`,
      };
    }
    // A routine approval reaches the user under "handle them for me" only once
    // Go's check has refused it: the card says what the check said (12 Nov).
    const refusal = authority ? '' : (input.commitRefused ?? []).find((r) => r.criterionId === c.id)?.reason ?? '';
    return {
      kind: 'tick_criterion', stageId: stage.id, criterionId: c.id, label: c.label,
      ...(c.hint ? { hint: c.hint } : {}),
      ...(authority ? { authority } : {}),
      ...(refusal ? { checkReason: refusal } : {}),
      ...(facts.evaluationFindings?.offObjective
        ? { checkFailed: facts.evaluationFindings.offObjective.finding || '—' }
        : facts.evaluationFindings?.aboutHead && facts.evaluationFindings.count > 0 && facts.evaluationFindings.first
          ? { checkFound: { count: facts.evaluationFindings.count, finding: facts.evaluationFindings.first } }
          : {}),
      ...(facts.headVersionId ? { checkedVersionId: facts.headVersionId } : {}),
      ...(facts.evaluationFindings?.incomplete ? { checkIncomplete: facts.evaluationFindings.incomplete } : {}),
      ...(input.openElsewhere?.length ? { openRows: input.openElsewhere.slice(0, 12) } : {}),
      ...(authority === 'reserved' && facts.approvalSections ? { sections: facts.approvalSections } : {}),
    };
  }

  return null;
}

/** Requests asked of finished work, which a later change can leave asking about the wrong version. */
const ASKED_OF_FINISHED_WORK: ReadonlySet<Need['kind']> = new Set(['tick_criterion', 'objective_check', 'answer_question']);
/**
 * Requests for material a stage needs, raised while the stages before it stood: a change that
 * reopens another stage is worked first (28 Nov, Sean, Helix Alder; L-336: Go stopped for a
 * contact list 28 seconds before the brief was reopened, and never came back to recheck it).
 */
const ASKED_FOR_MATERIAL: ReadonlySet<Need['kind']> = new Set(['import_contacts', 'paste_batch', 'await_reviewers']);

/**
 * A request raised before a change reopened stages is outdated: the stages are
 * rechecked first, and anything still needed is asked of the rechecked work.
 * 1 Nov (Sean, tattoo memo): after the scope change the sidebar said Objective
 * was "Awaiting recheck", and the main button — "Answer Go's question" — led to
 * "I approve this memo for use", asked before the change. Only a stage marked
 * stale after the request was raised overtakes it, so a question Go asks
 * about a stale stage is not cleared as soon as it is asked.
 */
export function overtakenByChange(need: NeedsUser, state: WorkflowState): boolean {
  const material = ASKED_FOR_MATERIAL.has(need.kind);
  if (!need.raisedAt || (!ASKED_OF_FINISHED_WORK.has(need.kind) && !material)) return false;
  const raised = Date.parse(need.raisedAt);
  if (Number.isNaN(raised)) return false;
  const own = material && 'stageId' in need ? need.stageId : null;
  return Object.entries(state.stages).some(([id, s]) => {
    if (id === own) return false;
    const since = s?.status === 'stale' && s.stale?.since ? Date.parse(s.stale.since) : NaN;
    return !Number.isNaN(since) && since > raised;
  });
}

/** An approval a question of Go's asks for (L-488): the version it was asked of, when Go knew it. */
export interface QuestionAsk {
  criterionId: string;
  stageId: string;
  versionId?: string;
}

/** The approvals as they stand now: given on the current version (`effectiveManualChecks`), and each stage's head. */
export interface ApprovalsNow {
  given: Readonly<Record<string, boolean>>;
  head: (stageId: string) => string | null | undefined;
  /** Every approval, by stage, for a question asked before `asks` was recorded: found by its control's label. */
  criteria?: readonly { id: string; stageId: string; label: string; /** The user's alone, not a routine one Go may give. */ reserved?: boolean }[];
}

/** The approvals a question asks for: as recorded, or, for one asked before 9 Dec, the control it named. */
export function questionAsks(need: Extract<NeedsUser, { kind: 'answer_question' }>, now: ApprovalsNow): QuestionAsk[] {
  if (need.asks?.length) return need.asks;
  const control = need.control?.trim().toLowerCase();
  if (!control || !now.criteria) return [];
  return now.criteria.filter((c) => c.label.trim().toLowerCase() === control).map((c) => ({ criterionId: c.id, stageId: c.stageId }));
}

/**
 * Whether a question asking for approvals is over: each is given on its stage's current version, or a stage
 * now holds a later version than the one asked of, which Go asks about again (L-488). Pure.
 */
export function questionOutdated(need: Extract<NeedsUser, { kind: 'answer_question' }>, now: ApprovalsNow): 'given' | 'moved' | null {
  const asks = questionAsks(need, now);
  if (!asks.length) return null;
  if (asks.some((a) => a.versionId && now.head(a.stageId) && now.head(a.stageId) !== a.versionId && !now.given[a.criterionId])) return 'moved';
  if (asks.every((a) => now.given[a.criterionId])) return 'given';
  return null;
}

/**
 * Whether a stop the run recorded still describes the project. Pure.
 *
 * The request was written when the run stopped and never looked at again: the
 * user approved the outline, ticked the box or decided the rows on the stage
 * itself, and the card went on asking for it. Resume then re-read the project
 * and either carried on or stopped for something else — which is the
 * "sometimes it continues, sometimes nothing happens" of item 22.
 */
export function needStillHolds(
  need: NeedsUser,
  input: Parameters<typeof needsUser>[0] & {
    objective: string;
    currentStageId: string;
    /** A stage the user asked for by name that the workflow does not have yet (L-401). */
    askedStageMissing?: string | null;
    /** The project's approvals as they stand now, for a question that asks for some (L-488). */
    approvalsNow?: ApprovalsNow;
    /** When the change still offered and undecided was recorded (`proposedChange`), or null (L-505). */
    offeredChangeAt?: string | null;
  }
): boolean {
  // Another window is the user's click whatever stage the project is on.
  if (need.kind === 'continue_budget') return true;
  if (need.onStage && need.onStage !== input.currentStageId) return false;
  if (overtakenByChange(need, input.state)) return false;
  // A change the user recorded after a request about finished work was raised, offered and still undecided, makes it
  // ask about work that change has not reached: Go's next move is the change (L-505, 11 Dec hand pass on the Oak Hall
  // copy: an objective check of Final handoff v20 stayed on the card after OH-02's clearance was recorded).
  if (ASKED_OF_FINISHED_WORK.has(need.kind) && need.raisedAt && input.offeredChangeAt
    && Date.parse(input.offeredChangeAt) > Date.parse(need.raisedAt)) return false;
  switch (need.kind) {
    case 'set_objective':
      return !input.objective.trim();
    case 'answer_question':
      // An open choice asked of a version the stage no longer holds is asked again of the one it does (L-422).
      if (need.openChoice && input.facts.headVersionId && need.onStage === need.openChoice.stageId && need.openChoice.versionId !== input.facts.headVersionId) return false;
      if (input.approvalsNow && questionOutdated(need, input.approvalsNow)) return false;
      return true;
    case 'objective_check':
      // The user approved the version the stop would revise after it was raised (L-505, 11 Dec hand pass on the Oak
      // Hall copy: "Have Go fix Final handoff" stayed on the card after v20 was approved). Asked again, it says the
      // version is theirs and offers keeping it (`approvedOn`).
      if ((need.finding === 'unmet' || need.finding === 'repair_limit') && !need.approvedOn && input.approvalsNow?.criteria) {
        const now = input.approvalsNow;
        if (now.criteria!.some((c) => c.stageId === need.stageId && c.reserved !== false && now.given[c.id])) return false;
      }
      return true;
    case 'skip_stage':
    case 'next_round':
    case 'add_stage':
      return true;
    case 'offered_change':
      // Decided on the page (Update selected, Keep them as they are) or here: the card goes.
      return input.offeredChangeAt === need.at;
    case 'unblock_stage':
      return input.state.stages[need.stageId]?.status === 'blocked';
    case 'paste_batch':
      return Boolean(input.facts.batch);
    case 'await_reviewers':
      return input.facts.heldForReviewers?.role === 'reviewers';
    case 'import_contacts':
      return Boolean(input.facts.outreach?.empty);
    case 'wait_for_jobs':
      return (input.facts.manuscript?.pendingJobs.length ?? 0) > 0;
    case 'repair_stuck':
      // needsUser never raises this one, so asking it again always said "no":
      // the card was cleared to "That is done. Press Resume", Resume hit the
      // used-up repair again, and round it went (15 Oct, HARBOR). It holds
      // while the stage is still waiting for its recheck.
      return input.state.stages[need.stageId]?.status === 'stale';
    case 'tick_criterion': {
      // An approval is never asked over a stage the user asked for and the workflow does not have yet
      // (L-401, a client's Maple Room: a requirement for a Readiness check before the Final handoff was
      // recorded while Go waited for the handoff's approval, and the card went on asking for it).
      if (input.askedStageMissing) return false;
      // Asked of another stage than the one the project is on (L-472: an earlier stage's approval asked at the
      // completion step): read on that stage, its head and its approvals. Read against the stage the project is
      // on, the request was cleared at once to "Ready to carry on" (L-503, 10 Dec hand pass, Oak Hall).
      if (need.stageId !== input.currentStageId && input.approvalsNow) {
        const head = input.approvalsNow.head(need.stageId);
        if (need.checkedVersionId && head && need.checkedVersionId !== head) return false;
        return !input.approvalsNow.given[need.criterionId];
      }
      // Asked of a version the stage no longer holds: asked again of the one it does (L-320).
      if (need.checkedVersionId && input.facts.headVersionId && need.checkedVersionId !== input.facts.headVersionId) return false;
      // A check of the current version made after the stop found something: the approval is not asked
      // as it stood (a peer's trace of Sean's Morrow run: "Approve and resume" stayed after the user's own
      // check flagged a contradiction).
      const checked = input.facts.evaluationFindings;
      if (need.raisedAt && checked?.aboutHead && checked.count > 0 && checked.at && Date.parse(checked.at) > Date.parse(need.raisedAt)) return false;
      // Asked for directly: the box is either still unticked or it is not.
      // (Going back through needsUser would drop a request raised while other
      // moves were still on offer — see the 'complete' performer.)
      return input.stageEvaluation.unmet.some((c) => c.id === need.criterionId);
    }
    default: {
      const now = needsUser(input);
      return Boolean(now && now.kind === need.kind);
    }
  }
}

/**
 * What the card for a stuck stage can do. Each is a different thing. `clear`
 * lifts the block and leaves the user on the stage — what the More menu's
 * "Continue this stage" does — without Go resuming.
 */
export type StuckOption = 'resume' | 'add_data' | 'skip' | 'retry' | 'clear' | 'fix' | 'stop' | 'keep' | 'open' | 'finish' | 'accept_row' | 'reject_row' | 'settle_row' | 'approve_anyway' | 'take_change' | 'keep_change';

/** At most this many ways forward on a stuck card (2 Oct screenshots: five was too many). */
export const STUCK_OPTIONS_MAX = 3;

/** What is true of the project now, for a request whose wording depends on it. */
export interface NeedContext {
  /** Whether the stuck stage's inputs changed since it was marked stuck; null when that was not recorded. */
  blockInputs?: InputsChange | null;
  /** The stuck stage may be skipped. */
  canSkip?: boolean;
  /**
   * The exact label of the stage bar's own transition button, from the
   * controls registry (`stageControls`), so the card can point to it in the
   * words that are on the page. Null when there is none.
   */
  advanceControl?: string | null;
  /** The current stage's approvals the user has not given yet (manual criteria, unticked). */
  openApprovals?: { id: string; label: string }[];
  /**
   * The version an approval would be given on, by stage id (17 Nov, Sean: "make
   * the approval screen show the full conclusion with a link to that exact
   * version"): an approval is said with the version it is for.
   */
  versionOf?: Record<string, number>;
  /** The brief's objective and constraints: one that says nothing is sent words no approval as a send (L-450). */
  brief?: string;
  /**
   * By stage: the earlier stages whose required approval is not on their current version, said with
   * it ("Draft manuscript v4 (approved v1)"). An approval rests on them (L-409, a client's Ticket Stamp:
   * Fact-check's approval was asked while the Manuscript it checked still needed re-approval).
   */
  awaitingBefore?: Record<string, string[]>;
}

const norm = (text: string) =>
  text.toLowerCase().replace(/[\u2018\u2019\u201c\u201d"'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The approvals Go's question may offer a tick for (L-468): the current stage's still to be given, then those of
 * every earlier stage still in progress with a version written. 7 Dec hand pass, a client's Alder copy: with
 * Draft release packet reopened and the cursor on Final, Go asked "Do you approve the Draft release packet as it
 * stands …?" and the card offered no tick, only Go's own choice "I approve this draft …", kept as a note.
 */
export function askableApprovals(
  template: Pick<WorkflowTemplate, 'stages'>,
  state: Pick<WorkflowState, 'current_stage_id' | 'stages'>,
  manualChecks: Record<string, boolean> | undefined,
  written: (stageId: string) => boolean
): { id: string; label: string }[] {
  const open = (s: StageDefinition) => s.exit_criteria.filter((c) => c.check === 'manual' && !manualChecks?.[c.id]).map((c) => ({ id: c.id, label: c.label }));
  const at = template.stages.findIndex((s) => s.id === state.current_stage_id);
  const current = at >= 0 ? open(template.stages[at]) : [];
  const earlier = template.stages.slice(0, Math.max(at, 0)).filter((s) => state.stages[s.id]?.status === 'in_progress' && written(s.id)).flatMap(open);
  return [...current, ...earlier];
}

/**
 * The words of an approval, without the words that only point at the text ("this", "the current"): 7 Dec hand
 * pass, a client's Alder copy, Go offered "I approve the current draft of …" beside the tick for "I approve this
 * draft of …" (L-473).
 */
const POINTING = new Set(['this', 'that', 'these', 'those', 'the', 'a', 'an', 'current', 'latest', 'present']);
const approvalWords = (text: string) => norm(text).split(' ').filter((w) => w && !POINTING.has(w)).join(' ');

/** Go's choices, less any that only repeats the words of an approval the card offers as its tick (L-468). */
export function choicesBesideTicks(choices: readonly string[], approvals: readonly { label: string }[]): string[] {
  const ticks = new Set(approvals.map((a) => approvalWords(a.label)));
  return choices.filter((c) => !ticks.has(approvalWords(c)));
}

/**
 * The approvals a question from Go is asking the user to give.
 *
 * Go asks for an approval in its own words and quotes the requirement — on
 * production (4 Oct) it asked "If yes, use 'I agree this says what is not yet
 * known…'", and the card offered only a text box: the client's "it asks me to
 * tick something and there is no tick". A requirement whose label the question
 * contains is offered as the tick itself. Matched on the label, never guessed.
 */
export function approvalsAskedFor(
  question: string,
  approvals: readonly { id: string; label: string }[] = [],
  options: { openChoice?: boolean } = {}
): { id: string; label: string }[] {
  // A choice the document leaves open is never an approval of the document (L-422). 5 Dec, production
  // pass on Granite Quay: "Do you approve the $410 exception … or keep the $1,750 cap?" also offered
  // "Tick: I approve this installation plan as it stands" on the version before the choice.
  if (options.openChoice) return [];
  const q = norm(question);
  const named = approvals.filter((a) => {
    const label = norm(a.label);
    return label.length >= 12 && q.includes(label);
  });
  if (named.length) return named;
  // A question asking for the stage's one open approval in its own words is asking for that one
  // (L-363, 29 Nov, Sean's Copper Fern: "Do you approve this exact version of the Copper Fern memo
  // (v6 …)?" offered no Approve button, and the typed answer was kept as a note).
  return approvals.length === 1 && asksForApproval(question) ? [...approvals] : [];
}

/**
 * A stuck stage, described honestly (2 Oct, item 9), with at most three ways
 * forward (2 Oct screenshots: "Skip for now", "Try again without changes",
 * "Resume with what has changed", "Continue this stage" and "Override and
 * continue" were on one screen, and the client could not tell which to pick).
 *
 * The card says whether anything changed. One option leads by situation:
 * resuming when something changed, adding the data when data is what is
 * missing, trying again otherwise. Skipping is offered where the stage
 * allows it. The last is always the plain way out — clear the block and
 * carry on by hand. Overriding stays on the stage bar, and the footer names
 * that button in the words that are on the page.
 */
function describeStuck(
  need: Extract<NeedsUser, { kind: 'unblock_stage' }>,
  stage: string,
  ctx: NeedContext,
  locale: Locale
): { message: string; action: string; options: { id: StuckOption; label: string }[]; footer?: string } {
  const t = (key: string, vars?: Vars) => translate(locale, key, vars);
  const why = need.reason
    ? t('need.stuckWhyReason', { stage, reason: templateWord(locale, need.reason.replace(/[.\s]+$/, '')) })
    : t('need.stuckWhy', { stage });
  const skip = ctx.canSkip ? [{ id: 'skip' as const, label: t('need.skipForNow', { stage }) }] : [];
  const clear = { id: 'clear' as const, label: t('need.byHand') };
  const footer = ctx.advanceControl ? t('need.stuckFooter', { control: ctx.advanceControl }) : undefined;
  const lead = ctx.blockInputs?.changed
    ? { id: 'resume' as const, label: t('need.resumeChanged') }
    : need.blockKind === 'data_missing' || need.blockKinds?.includes('data_missing')
      ? { id: 'add_data' as const, label: t('need.addData') }
      : { id: 'retry' as const, label: t('need.tryAgain') };
  const options = [lead, ...skip, clear].slice(0, STUCK_OPTIONS_MAX);
  const since = ctx.blockInputs?.changed
    ? t('need.since', { what: ctx.blockInputs.what.join(t('need.and')) })
    : ctx.blockInputs
      ? t('need.unchanged')
      : t('need.clearFirst');
  return { message: `${why} ${since}`, action: options[0].label, options, footer };
}

/** A table's item noun, one or many, as `describeNeed` has always said it in English. */
function items(locale: Locale, noun: string, n: number): string {
  if (locale === 'en') return n === 1 ? noun : `${noun}s`;
  return n === 1 ? templateWord(locale, noun) : itemPlural(locale, noun);
}

/**
 * The sentence the card shows, and the label of the one button that clears it
 * (null: no button, just Resume). A stuck stage has several `options`; the
 * first is the one `action` names.
 *
 * In English (the default) this is the sentence a run's stop reason records
 * and the model is told; the card asks for it in the interface's language
 * (client, 21 Oct: "pick your language").
 */
/** "A, B and C". */
function listWords(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** Why a reserved approval is the user's, and what ticking it does not record (L-450). */
function reservedWhy(label: string, stage: string, brief: string | undefined, t: (key: string, vars?: Vars) => string): string {
  const w = approvalWording(label, stage, brief);
  const why = w.sends ? t('need.reservedOutgoing') : t('need.reserved');
  return w.party ? `${why} ${t('ap.outsideParty', { party: w.party })}` : why;
}

export function describeNeed(
  need: NeedsUser,
  stageLabel: (id: string) => string,
  ctx: NeedContext = {},
  locale: Locale = 'en'
): { message: string; action: string | null; options?: { id: StuckOption; label: string }[]; footer?: string; detail?: string } {
  const t = (key: string, vars?: Vars) => translate(locale, key, vars);
  const word = (text: string) => templateWord(locale, text);
  switch (need.kind) {
    case 'set_objective':
      return { message: t('need.setObjective'), action: null };
    case 'unblock_stage':
      return describeStuck(need, stageLabel(need.stageId), ctx, locale);
    case 'approve_outline':
      return need.unsavedDraft
        ? { message: t('need.outlineUnsaved', { stage: stageLabel(need.stageId) }), action: t('need.saveApproveOutline') }
        : {
            message: need.versionNumber ? t('need.outlineVersion', { n: need.versionNumber }) : t('need.outlinePlain'),
            action: t('need.approveOutline'),
          };
    case 'tick_criterion': {
      // What is needed, why the policy cannot cover it, and what answering unlocks (5 Oct).
      const why =
        // Why it is the user's (26 Nov, Sean: "what decision is needed, why it's theirs to make"):
        // something that goes out to other people is theirs to send.
        // Draft approval, permission to send and another party's approval are three things (L-450, North Pier).
        need.authority === 'reserved' ? reservedWhy(need.label, stageLabel(need.stageId), ctx.brief, t) : need.authority === 'policy_ask' ? t('need.policyAsk')
          : need.checkReason ? t('need.approvalRefused', { reason: need.checkReason }) : '';
      const on = ctx.versionOf?.[need.stageId];
      // A check of this version that says it misses the objective is said before the approval is given (28 Nov).
      const failed = need.checkFailed
        ? t('need.approvalCheckFailed', { finding: need.checkFailed })
        : need.checkFound ? t('need.approvalCheckFound', { count: need.checkFound.count, finding: need.checkFound.finding }) : '';
      // Only some sections changed since the approval (L-342): those are what to approve; the rest stand.
      const sections = need.sections
        ? t('need.approvalSections', { since: need.sections.since, changed: listWords(need.sections.changed), unchanged: listWords(need.sections.unchanged) })
        : '';
      const before = ctx.awaitingBefore?.[need.stageId] ?? [];
      const sources = before.length ? t('need.sourcesAwaiting', { list: listWords(before) }) : '';
      const incomplete = need.checkIncomplete ? t('need.approvalIncomplete', { says: need.checkIncomplete }) : '';
      const chosen = need.choiceMade ? t('need.choiceMade', { choice: need.choiceMade }) : '';
      const message = [t('need.approval', { label: word(need.label) }), on ? t('need.approvalOn', { stage: stageLabel(need.stageId), version: on }) : '', chosen, sources, sections, incomplete || failed, why, need.hint ? word(need.hint) : ''].filter(Boolean).join(' ');
      const open = need.openRows ?? [];
      // A required thing missing is fixed first, or the approval is given over it on purpose (L-411).
      if (need.checkIncomplete && open.length === 0) {
        const options = [
          { id: 'fix' as const, label: t('need.fixFirst') },
          { id: 'approve_anyway' as const, label: t('need.approveAnyway') },
        ];
        return { message, action: options[0].label, options };
      }
      if (open.length === 0) return { message, action: t('need.approveResume') };
      // A finding still undecided elsewhere is named before the approval, and
      // a single one is settled from here first: accepting it may change the
      // work being approved (2 Nov).
      const named = `${message} ${t('need.openFirst', { list: listOpenRows(open) })}`;
      if (open.length > 1) return { message: named, action: t('need.approveResume') };
      const only = open[0];
      const options = [
        { id: 'accept_row' as const, label: t('need.acceptRow', { id: only.id }) },
        { id: 'reject_row' as const, label: t('need.rejectRow', { id: only.id }) },
        { id: 'resume' as const, label: t('need.approveResume') },
      ];
      return { message: `${named} ${t('need.rowEffect', { id: only.id, where: only.stageLabel })}`, action: options[0].label, options };
    }
    case 'answer_question':
      return { message: need.question, action: null };
    case 'skip_stage':
      return {
        message: t('need.suggestSkip', { stage: stageLabel(need.stageId), reason: word(need.reason.replace(/\s+$/, '')) }),
        action: t('need.skipForNow', { stage: stageLabel(need.stageId) }),
      };
    case 'add_stage': {
      // A stage the user asked for is theirs, never Go's suggestion (L-441, a client's Sable Pier: "Go suggests a
      // next task", and Resume asked again): the card names it and where it goes, and nothing finishes without it.
      if (need.asked) {
        const where = need.after ? t('need.askedWhere', { stage: stageLabel(need.after) }) : '';
        return { message: t('need.askedStage', { title: need.title, where }), action: t('need.askedStageAction', { title: need.title, where }) };
      }
      return {
        message: t('need.addStage', { title: need.title, work: need.work.replace(/\s+$/, '') }),
        action: t('need.addStageAction', { title: need.title }),
      };
    }
    case 'next_round':
      return {
        message: t('need.roundDone', { reason: need.reason.replace(/\s+$/, ''), stage: stageLabel(need.toStageId) }),
        action: t('need.nextRound', { stage: stageLabel(need.toStageId) }),
      };
    case 'wait_for_jobs':
      return {
        message: t('need.waiting', { count: need.pending, complete: need.complete, total: need.total }),
        action: t('need.keepWaiting'),
      };
    case 'continue_budget': {
      // 4 Nov (Sean): "If a limit is reached, show what was saved, why Go paused, and whether Resume starts another run."
      // The reason is one sentence, as the stop reason records it; what is kept and what Continue does go under it.
      const why = need.callCap ? t('need.callCap', { n: need.callCap }) : t('need.budget', { n: need.budgetSteps });
      const saved = need.saved?.length ? `${t('need.budgetSaved', { stages: need.saved.map(word).join(', ') })} ` : '';
      return { message: why, detail: `${saved}${t('need.budgetNext', { n: need.budgetSteps })}`, action: t('need.budgetMore', { n: need.budgetSteps }) };
    }
    case 'large_job':
      return { message: t('need.large', { n: need.sections }), action: t('need.largeAnyway', { n: need.sections }) };
    case 'await_reviewers':
      return { message: t('need.awaitReviewers', { stage: stageLabel(need.stageId), quote: need.quote }), action: null };
    case 'paste_batch':
      return {
        message: t('need.pasteBatch', { items: need.noun ? word(need.noun) : t('need.pasteItems'), button: t('assess.run') }),
        action: t('need.showBox'),
      };
    case 'import_contacts':
      return { message: t('need.importContacts', { button: t('outreach.importNext') }), action: t('need.showImport') };
    case 'decide_rows':
      if (need.proposed) {
        const rest = need.count - need.proposed;
        const button = need.proposed === 1 ? t('controls.confirmOne') : t('controls.confirmMany', { count: need.proposed });
        return {
          message: [
            t('need.proposed', { n: need.proposed, items: items(locale, need.itemLabel, need.proposed), button }),
            rest > 0 ? t('need.restStatus', { count: rest }) : '',
          ].filter(Boolean).join(' '),
          action: t('need.showTable'),
        };
      }
      return {
        message: t('need.decideRows', { count: need.count, items: items(locale, need.itemLabel, need.count) }),
        action: t('need.showTable'),
      };
    case 'objective_check':
      return describeObjectiveCheck(need, stageLabel, locale);
    case 'offered_change': {
      const stages = listWords(need.stages.map(stageLabel));
      const options = [
        { id: 'take_change' as const, label: t('need.takeChange') },
        { id: 'keep_change' as const, label: t('need.keepChange') },
      ];
      return {
        message: t(need.change ? 'need.offeredChange' : 'need.offeredChangePlain', { change: need.change.slice(0, 300), stages }),
        action: options[0].label, options,
      };
    }
    case 'repair_stuck':
      return describeRepairStuck(need, stageLabel(need.stageId), locale);
    case 'triage_findings':
      // Why these were not handled under "Handle them for me" (Sean, 10 Oct,
      // email 7.1): the setting covers minor and moderate findings; these are
      // major, or have no severity, and change what the work says.
      // Every one is the user's because it would change a fact or requirement they supplied.
      if (need.changesFacts && need.changesFacts >= need.count) return { message: t('need.triageFacts', { count: need.count }), action: t('need.showTable') };
      return { message: t(need.changesFacts ? 'need.triageMixed' : 'need.triage', { count: need.count }), action: t('need.showTable') };
  }
}

/**
 * A repair that did not settle, said as what is still wrong, why the attempts
 * did not fix it, and three ways on (13 Oct): try once more from the current
 * version, keep the stage as it is, or open it and change it by hand.
 */
function describeRepairStuck(
  need: Extract<NeedsUser, { kind: 'repair_stuck' }>,
  stage: string,
  locale: Locale
): { message: string; action: string; options: { id: StuckOption; label: string }[] } {
  const t = (key: string, vars?: Vars) => translate(locale, key, vars);
  const why = need.why.replace(/[.\s]+$/, '');
  if (need.byHand) {
    const options = [
      { id: 'keep' as const, label: t('need.keepAsIs', { stage }) },
      { id: 'open' as const, label: t('need.openStage', { stage }) },
    ];
    return { message: t('need.notRevisedByGo', { stage, why }), action: options[0].label, options };
  }
  const last = need.last.replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  const attempts = t('need.repairs', { count: need.tries, stage });
  const saved = need.saved === 0
    ? t('need.savedNone')
    : need.saved === need.tries
      ? t('need.savedAll')
      : t('need.savedSome', { count: need.saved });
  const options = [
    { id: 'retry' as const, label: t('need.tryOnceMore') },
    { id: 'keep' as const, label: t('need.keepAsIs', { stage }) },
    { id: 'open' as const, label: t('need.openStage', { stage }) },
  ];
  return {
    message: [
      t('need.repairHead', { stage, attempts, saved }),
      t('need.repairWhy', { why }),
      last ? t('need.repairLast', { last: last.length > 400 ? `${last.slice(0, 400)}…` : last }) : '',
      t('need.repairChoose', { stage }),
    ].filter(Boolean).join(' '),
    action: options[0].label,
    options,
  };
}

/** Quoted wording of at least three words, without emphasis marks, lower-cased. */
function quotedPhrases(text: string): string[] {
  return [...text.matchAll(/["\u201c]([^"\u201d]{12,})["\u201d]/g)]
    .map((m) => m[1].replace(/[*_`]+/g, '').replace(/[.\s]+$/, '').trim().toLowerCase())
    .filter((q) => q.split(/\s+/).length >= 3);
}

/**
 * The user's answer to a question Go asked on a stage, recorded since `since`, when that question quotes wording an
 * unmet objective check names (L-505). 11 Dec hand pass on the Oak Hall copy: Go asked whether to remove "Both
 * labels are draft until approved." from the approved Final handoff v20, the user answered "No, keep v20 exactly as
 * I approved it", and the objective check, run again on the same version, put the same point as a new question.
 */
export function answeredOnApproved(
  items: readonly string[],
  facts: readonly Pick<ProjectFact, 'statement' | 'source_ref' | 'created_at'>[],
  stageId: string,
  since: string | null
): string | null {
  const quotes = items.flatMap(quotedPhrases);
  if (!quotes.length) return null;
  for (const f of [...facts].reverse()) {
    const ref = f.source_ref ?? {};
    if (ref.via !== 'go answer' || ref.stage_id !== stageId || typeof ref.question !== 'string') continue;
    if (since && f.created_at && f.created_at < since) continue;
    const asked = ref.question.replace(/[*_`]+/g, '').toLowerCase();
    if (quotes.some((q) => asked.includes(q))) return answerOf(f.statement);
  }
  return null;
}

/** The objective check's stop, with what it found and what each button does (11 Oct). */
function describeObjectiveCheck(
  need: Extract<NeedsUser, { kind: 'objective_check' }>,
  stageLabel: (id: string) => string,
  locale: Locale
): { message: string; action: string; options: { id: StuckOption; label: string }[] } {
  const t = (key: string, vars?: Vars) => translate(locale, key, vars);
  const stage = stageLabel(need.stageId);
  const list = need.items.map((i) => i.replace(/[.\s]+$/, '')).join('; ');
  switch (need.finding) {
    case 'unmet': {
      // On a version the user approved: revising it is theirs to ask for, and keeping it is a choice (L-505).
      if (need.approvedOn) {
        const n = need.approvedOn;
        // Already answered on this version: not asked again as a new question; keeping it leads (11 Dec hand pass).
        if (need.keptByAnswer) {
          const options = [
            { id: 'finish' as const, label: t('need.keepApproved', { n }) },
            { id: 'fix' as const, label: t('need.reviseApproved', { stage, n }) },
          ];
          return { message: t('need.unmetAnswered', { stage, n, answer: need.keptByAnswer.replace(/[.\s]+$/, ''), list: list || t('need.seeRecord') }), action: options[0].label, options };
        }
        const options = [
          { id: 'fix' as const, label: t('need.reviseApproved', { stage, n }) },
          { id: 'finish' as const, label: t('need.keepApproved', { n }) },
          { id: 'stop' as const, label: t('need.stopHere') },
        ];
        return { message: t('need.unmetApproved', { stage, n, list: list || t('need.seeRecord') }), action: options[0].label, options };
      }
      const options = [
        { id: 'fix' as const, label: t('need.fixAndCheck', { stage }) },
        { id: 'stop' as const, label: t('need.fixMyself') },
      ];
      return { message: t('need.unmet', { list: list || t('need.seeRecord'), stage }), action: options[0].label, options };
    }
    case 'repair_limit': {
      const options = [
        { id: 'open' as const, label: t('need.openStage', { stage }) },
        { id: 'finish' as const, label: t('need.finishLimitation') },
        { id: 'stop' as const, label: t('need.stopHere') },
      ];
      return { message: t('need.repairLimit', { count: need.tried ?? 2, stage, list: list || t('need.seeRecord') }), action: options[0].label, options };
    }
    case 'no_evidence': {
      const options = [
        { id: 'resume' as const, label: t('need.carryOn') },
        { id: 'stop' as const, label: t('need.stopHere') },
      ];
      return { message: t('need.noEvidence', { stage }), action: options[0].label, options };
    }
    case 'stages_left': {
      const next = need.next ?? need.items[0] ?? t('need.theNextStage');
      // Still on the stage the objective was met on: finishing it is the next move.
      const options = [
        { id: 'resume' as const, label: next === stage ? t('need.finishAndCarry', { stage }) : t('need.carryTo', { next }) },
        { id: 'stop' as const, label: t('need.stopHere') },
      ];
      return {
        message: `${t('need.metOn', { stage: need.metOn ?? stage, list })} ${next === stage ? t('need.marksComplete', { stage }) : t('need.takesMeTo', { next })}`,
        action: options[0].label, options,
      };
    }
    case 'not_written': {
      // 15 Nov: what is left is the deliverable itself, said as that.
      const next = need.next ?? need.items[0] ?? t('need.theNextStage');
      const options = [
        { id: 'resume' as const, label: t('need.carryTo', { next }) },
        { id: 'stop' as const, label: t('need.stopHere') },
      ];
      return { message: t('need.notWritten', { list }), action: options[0].label, options };
    }
    case 'work_open': {
      // One undecided row is all that is open: it is decided here, with what
      // each answer does said on the card, not by sending the user back to find it.
      const only = need.rows?.length === 1 && need.items.length === 1 ? need.rows[0] : null;
      if (only) {
        const options = [
          { id: 'accept_row' as const, label: t('need.acceptRow', { id: only.id }) },
          { id: 'reject_row' as const, label: t('need.rejectRow', { id: only.id }) },
          { id: 'stop' as const, label: t('need.stopHere') },
        ];
        return {
          message: `${t('need.workOpen', { stage, list })} ${t('need.rowEffect', { id: only.id, where: only.stageLabel })}`,
          action: options[0].label, options,
        };
      }
      // One row carried forward is all that is open (12 Nov): its note is
      // shown, and it is settled here — by saying so, or by answering it.
      const carried = need.carried?.length === 1 && need.items.length === 1 && !need.rows?.length ? need.carried[0] : null;
      if (carried) {
        const options = [
          { id: 'settle_row' as const, label: t('need.settleRow') },
          { id: 'resume' as const, label: t('need.goDealRow') },
          { id: 'stop' as const, label: t('need.stopHere') },
        ];
        const noted = carried.note ? ` ${t('need.rowNote', { id: carried.id, note: carried.note })}` : '';
        return {
          message: `${t('need.workOpen', { stage, list })}${noted} ${t('need.rowSettleEffect', { id: carried.id, where: carried.stageLabel })}`,
          action: options[0].label, options,
        };
      }
      const options = [
        { id: 'resume' as const, label: t('need.carryOpen') },
        { id: 'stop' as const, label: t('need.stopHere') },
      ];
      return { message: t('need.workOpen', { stage, list }), action: options[0].label, options };
    }
  }
}

/**
 * What a press of Go's approval card records (7 Dec production pass, L-460). A card that said what the check of
 * the version found, and that approving accepts it as it stands (`checkFound`), was pressed on purpose: the
 * approval is given over the check, with the finding as its reason. Asked with no word of the findings, the
 * tick holds on the stage as the box does, with Fix it first / Approve anyway.
 */
export function cardApproval(need: Extract<NeedsUser, { kind: 'tick_criterion' }>, note?: string): { reason?: string; overCheck: boolean } {
  const found = need.checkFound;
  if (!found) return { reason: note, overCheck: false };
  const problems = found.count === 1 ? '1 problem' : `${found.count} problems`;
  return { reason: (note ?? `Approved as it stands; its check found ${problems}: ${found.finding}`).slice(0, 300), overCheck: true };
}

/**
 * Every stage finished, counting one whose criteria the user has just met (7 Dec production pass, L-462): the
 * approval of Final handoff v13 cleared Go's need at 01:38:30, and the stage was marked complete a second later,
 * so a check of statuses alone read the last stage as open and wrote "Ready to carry on — press Resume." again.
 * A stage not started, reopened or marked stuck is never counted by its criteria.
 */
export function everyStageFinished(
  stageIds: readonly string[],
  status: (stageId: string) => StageStatus | undefined,
  allMet: (stageId: string) => boolean
): boolean {
  return stageIds.every((id) => {
    const st = status(id);
    if (isDone(st) || st === 'skipped') return true;
    return st !== undefined && st !== 'not_started' && st !== 'stale' && st !== 'blocked' && allMet(id);
  });
}
