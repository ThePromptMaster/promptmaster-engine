/**
 * The audit Go makes before it interrupts the user (Q1b). Pure.
 *
 * Sean, 9 Oct: "Before interrupting the user, Go should assess: What
 * specifically prevents the next action? Can it resolve the issue using
 * available sources, tools, or checks? Can another useful part of the
 * investigation proceed independently? Does proceeding require a human
 * decision or expert judgment?"
 *
 * The work Go is required to do on a stage (`requiredWork`, `staleRepair`)
 * and the stops `needsUser` makes are already decided in code before the
 * planner is asked. What reaches this audit is the planner's own choice to
 * ask a question. When the stage it is on is already finished — its blocking
 * criteria met — the question does not hold the work up: under Autonomous
 * with routine decisions handed to Go, the question is set aside, recorded,
 * and the work moves on. It is asked once the work has nowhere further to go,
 * or at the end, in the run's account. A second question on the same stage
 * in the same window is asked: the audit overrides a planner once, not
 * forever.
 */

import type { ExecutionPolicy } from '@/types/agent';
import type { RoutineDecisions } from '@/types/project';

export interface StopAudit {
  /** What stops the next action, in the planner's words. */
  blocker: string;
  /** What was checked before deciding, one line each. */
  checked: string[];
  /** The work that goes on instead, when there is some. */
  proceedWith: string | null;
}

export interface AuditInput {
  question: string;
  stageLabel: string;
  nextStageLabel: string | null;
  allowed: readonly string[];
  /** The stage's blocking criteria are all met. */
  canAdvance: boolean;
  policy: ExecutionPolicy;
  routine: RoutineDecisions;
  /** A question was already set aside on this stage in this window. */
  setAsideBefore: boolean;
  /** The question is about the objective itself, or overturns something the user decided. */
  touchesObjective: boolean;
  /** The brief, to read whether it says to pause on this stage (L-510). */
  brief?: string;
}

export interface AuditResult {
  audit: StopAudit;
  /** The move made instead of asking, or null: ask. */
  instead: { key: string; rationale: string; expected: string } | null;
}

/**
 * Wording that marks a question about what the project is for, or about the
 * user's own decisions. "Approve this package" is not one: on production
 * (9 Oct) a routine choice of a pendulum's length, g and amplitudes was asked
 * of the user because it said "approve".
 */
const OBJECTIVE_WORDS = /\b(objective|goal|scope|requirements?|relax|change (?:the|your) (?:plan|aim)|which (?:one|option) do you (?:want|prefer)|approve (?:the|your) (?:objective|hypothes\w+|analysis plan|verdicts?)|your (?:own )?(?:decision|judgment))\b/i;

export function touchesObjective(question: string): boolean {
  return OBJECTIVE_WORDS.test(question);
}

/**
 * The default a question itself proposes ("If you want a default set, approve
 * this single package: L = 1.00 m, g = 9.81 m/s^2, …"), or null. Under
 * "handle them for me" a choice with a default the question already names is
 * routine: Go takes it, records it as a fact the user can change, and goes on.
 */
export function proposedDefault(question: string): string | null {
  const m = /\b(?:default|defaults|by default|I(?:'d| would) suggest|suggested values?)\b[^:]{0,80}:\s*([^\n]+)/i.exec(question);
  const value = m?.[1]?.trim().replace(/[.\s]+$/, '') ?? '';
  return value.length >= 3 ? value.slice(0, 600) : null;
}

/**
 * A question asking the user for a data file or an attachment (L-510). The client, 9–11 Dec (Aster Queue): "Please
 * attach the queue CSV…" at Experiment was set aside as routine because the stage's "not run" rows met its
 * requirement, and Go moved on to Analysis with no data. Only the user can attach a file: it is always asked.
 */
const ASKS_FOR_DATA = /\b(?:attach|upload|provide|send|share|supply|add)\b[^.?\n]{0,60}\b(?:data(?:set)?|files?|csv|spreadsheet|export|log|logs|records?|attachment|xlsx?|json)\b|\b(?:data(?:set)?|csv|file)\b[^.?\n]{0,40}\b(?:is|are)\s+(?:missing|needed|required|not attached)\b/i;

export function asksForData(question: string): boolean {
  return ASKS_FOR_DATA.test(question);
}

/** Whether the brief says to pause, stop or wait on this stage (L-510): its question is then always asked. */
export function briefPausesAt(brief: string | undefined, stageLabel: string): boolean {
  const label = stageLabel.trim();
  if (!brief || label.length < 3) return false;
  const name = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(String.raw`\b(?:pause|stop|wait|hold|check with me|ask me)\b[^.\n]{0,40}\b(?:at|on|after|before|in)\s+(?:the\s+)?${name}\b`, 'i').test(brief);
}

export function auditStop(input: AuditInput): AuditResult {
  const blocker = input.question.trim() || 'A question for you.';
  const checked: string[] = [
    'Required work on this stage (a draft to finish, sources to look up, runs PromptMaster can carry out, a repair): none left.',
  ];
  const canMoveOn = input.canAdvance && input.allowed.includes('advance_stage') && Boolean(input.nextStageLabel);
  checked.push(
    canMoveOn
      ? `${input.stageLabel} has every requirement met, so the next stage (${input.nextStageLabel}) can proceed without this answer.`
      : `${input.stageLabel} cannot be finished without an answer.`
  );

  const delegated = input.policy === 'autonomous' && input.routine === 'handle';
  if (!delegated) checked.push('Routine decisions are not handed to Go in this run, so the question is asked now.');
  if (input.touchesObjective) checked.push('The question is about the objective or a decision of yours, which is yours alone.');
  if (input.setAsideBefore) checked.push('A question on this stage was already set aside in this run; this one is asked.');
  const forData = asksForData(input.question);
  if (forData) checked.push('It asks you for a file or data, which only you can attach, so it is asked now.');
  const pause = briefPausesAt(input.brief, input.stageLabel);
  if (pause) checked.push(`Your brief says to pause at ${input.stageLabel}, so it is asked now.`);

  if (canMoveOn && delegated && !input.touchesObjective && !input.setAsideBefore && !forData && !pause) {
    return {
      audit: { blocker, checked, proceedWith: `Moving on to ${input.nextStageLabel}; the question is kept for you in the run's account.` },
      instead: {
        key: 'advance_stage',
        rationale: `Set aside, not dropped: "${blocker.slice(0, 200)}". ${input.stageLabel} has every requirement met, so the work moves on to ${input.nextStageLabel} and the question stays on record for you.`,
        expected: `${input.nextStageLabel} begins; the question is listed in the run's account.`,
      },
    };
  }
  return { audit: { blocker, checked, proceedWith: null }, instead: null };
}

/** The audit as the lines a stop shows under its question. */
export function describeAudit(audit: StopAudit): string {
  return ['Before asking, I checked:', ...audit.checked.map((c) => `- ${c}`)].join('\n');
}
