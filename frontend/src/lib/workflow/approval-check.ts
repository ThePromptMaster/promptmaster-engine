/**
 * An approval is given on a version a check has read (4 Dec, L-428). Pure.
 *
 * A client's Harbor Lantern test: Crew handoff v1 was restored as v6 after an inspection fact
 * changed what it could say, and approved five seconds later. The restore had copied v1's
 * evaluation forward, so the page showed v6 as checked, and nothing checked it against the facts
 * as they stood. "Approval must be blocked until the restored version passes a check against
 * current facts."
 *
 * So a restore keeps the old check only when nothing it read has changed since it was made
 * (`evaluationStillHolds`), and a tick on a restore with no check of its own runs the check first:
 * what that check says stands in the way (`checkHoldsApproval`) holds the approval, which the user
 * may then give anyway, on purpose, or not yet.
 */
import { QUOTE_DIFFERS } from './cited-quotes';
import type { Evaluation } from '@/types/project';
import { checkVerdict, WORDING_ONLY } from './check-verdict';
import { isFailedEvaluation } from './evaluation-failure';
import type { StageDefinition } from './types';

const at = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

/**
 * The newest change a check of this stage would have read: the brief or the facts
 * (`lastBriefChangeAt`), or a version of an earlier stage.
 */
export function inputsChangedAt(
  stageIds: readonly string[],
  stageId: string,
  headCreatedAt: (id: string) => string | null | undefined,
  briefOrFactsAt: string | null | undefined
): string | undefined {
  const i = stageIds.indexOf(stageId);
  const times = [briefOrFactsAt, ...stageIds.slice(0, Math.max(0, i)).map(headCreatedAt)].filter((x): x is string => Boolean(x) && !Number.isNaN(at(x)));
  return times.sort((a, b) => at(a) - at(b)).at(-1);
}

/** Whether an earlier check still says something about the same text now: nothing it read has changed since. */
export function evaluationStillHolds(evaluationAt: string | null | undefined, changedAt: string | null | undefined): boolean {
  if (!changedAt) return true;
  const e = at(evaluationAt);
  return !Number.isNaN(e) && e > at(changedAt);
}

/** How the curated examples save their prepared first stage (`PREPARED_OPERATION` in `lib/projects/examples/cards.ts`). */
export const PREPARED_OPERATION = 'example_prewritten';

/**
 * Stages whose approval is of their decided rows, not of a text a check reads: a review, an assessment, the
 * chapters and the outline. A check reads a deferred row as missing work (3 Dec second pass, L-409).
 */
export const ROWS_DECIDED: ReadonlySet<string> = new Set(['review', 'assess', 'long_form', 'outline']);

/**
 * Whether the version being approved needs a check of its own first: one no check has read, or whose last
 * check failed to run (L-460).
 *
 * Until 7 Dec only a restored version did (L-428). A client's Maple fixture (6 Dec): Apply made Final handoff
 * v6, it was approved eight seconds later, and the page then read "Written v6 · checked v5 · approved v6".
 * "If accepting it as-is is allowed, the control should clearly record that exception. Otherwise, the
 * current-version check needs to gate the saved approval." So every version is checked before an approval is
 * saved on it, except the prepared text of an example, which is the user's own material and costs nothing.
 */
export function needsCheckBeforeApproval(
  evaluation: Evaluation | null | undefined,
  version: { source_operation?: string | null } | null | undefined
): boolean {
  if (!version || version.source_operation === PREPARED_OPERATION) return false;
  return !evaluation || isFailedEvaluation(evaluation);
}

/** An approval given without a passing check of its version, said on the record (L-461). */
export type ApprovalException = 'check_failed' | 'rows_decided' | 'prepared' | 'decision';

/** What an approval records about the check of the version it approves (L-461): `approval_given.payload`. */
export type ApprovalCheckRecord =
  | { check_id: string; over_check?: true }
  | { exception: ApprovalException };

/**
 * The check an approval rests on, or the exception it is given under; null when it may not be given yet
 * (no check of this version has run). The database refuses an `approval_given` without one of them
 * (`20261230000000_approval_needs_check.sql`), so a control that forgot the check cannot save the approval.
 */
export function approvalCheckRecord(input: {
  evaluation: Evaluation | null | undefined;
  version: { id: string; source_operation?: string | null };
  stage: StageDefinition;
  /** The user approved over a check that could not run, on purpose ("Approve anyway"). */
  overCheck?: boolean;
  /** The approval records an option the user chose (`decideApproval`): the choice is the record, not the text. */
  decision?: boolean;
}): ApprovalCheckRecord | null {
  if (ROWS_DECIDED.has(input.stage.renderer)) return { exception: 'rows_decided' };
  if (input.version.source_operation === PREPARED_OPERATION) return { exception: 'prepared' };
  const e = input.evaluation;
  if (e?.id && e.version_id === input.version.id && !isFailedEvaluation(e)) {
    return checkHoldsApproval(e, input.stage, input.version.id) ? { check_id: e.id, over_check: true } : { check_id: e.id };
  }
  if (input.decision) return { exception: 'decision' };
  if (input.overCheck) return { exception: 'check_failed' };
  return null;
}

/**
 * How each standing approval of the user's stands against the check of its version, by criterion id (L-461):
 * 'over_check' (given over what its check found), 'unchecked' (no check of that version: given before the
 * rule, or with the check failed). Nothing for an approval resting on a passing check, a decision, rows or a
 * prepared example. Read by the status line and every export through `recordStatus`.
 */
export function approvalCheckNotes(
  stages: readonly Pick<StageDefinition, 'id' | 'renderer' | 'exit_criteria'>[],
  events: readonly { type: string; actor?: string | null; stage_id?: string | null; payload?: unknown }[],
  evaluations: Readonly<Record<string, Evaluation | null | undefined>> | null | undefined,
  versionsByCriterion: Readonly<Record<string, string>> | null | undefined,
  manualChecks: Readonly<Record<string, boolean>> | null | undefined,
  versions?: Readonly<Record<string, readonly { id: string; source_operation?: string | null }[]>>
): Record<string, 'over_check' | 'unchecked'> {
  const out: Record<string, 'over_check' | 'unchecked'> = {};
  const last = new Map<string, { user: boolean; version: unknown; payload: Record<string, unknown> }>();
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (typeof p.criterion_id !== 'string') continue;
    if (e.type === 'approval_given') last.set(p.criterion_id, { user: e.actor === 'user', version: p.version_id, payload: p });
    else if (e.type === 'criterion_committed') last.set(p.criterion_id, { user: false, version: p.evidence_version_id, payload: p });
  }
  for (const stage of stages) {
    if (ROWS_DECIDED.has(stage.renderer)) continue;
    for (const c of stage.exit_criteria) {
      const on = versionsByCriterion?.[c.id];
      if (c.check !== 'manual' || !manualChecks?.[c.id] || !on) continue;
      const given = last.get(c.id);
      // Only the user's own approval, on the version it stands on: Go's commits are checked before they are made.
      if (!given?.user || given.version !== on) continue;
      const p = given.payload;
      if (p.exception === 'decision' || p.exception === 'prepared' || p.exception === 'rows_decided') continue;
      if (p.over_check === true) {
        out[c.id] = 'over_check';
        continue;
      }
      if (p.exception === 'check_failed') {
        out[c.id] = 'unchecked';
        continue;
      }
      if (typeof p.check_id === 'string') continue;
      // Given before the rule: judged by what is on record for that version now.
      if (versions?.[stage.id]?.find((v) => v.id === on)?.source_operation === PREPARED_OPERATION) continue;
      const e = evaluations?.[on];
      if (!e || isFailedEvaluation(e)) out[c.id] = 'unchecked';
    }
  }
  return out;
}

/**
 * What a fresh check of the version being approved says stands in the way of approving it, in
 * words, or null when it passed. Wording-only findings never hold an approval.
 */
export function checkHoldsApproval(
  evaluation: Evaluation | null | undefined,
  stage: StageDefinition,
  headId: string
): string | null {
  if (!evaluation || isFailedEvaluation(evaluation)) return 'the check could not run';
  if (evaluation.version_id !== headId) return null;
  const said: string[] = [];
  if ((evaluation.completeness_status ?? '').toLowerCase() === 'blocked') {
    said.push(`no version can meet the requirements as they stand${evaluation.completeness_reason ? ` (${evaluation.completeness_reason.trim().replace(/\.$/, '')})` : ''}`);
  }
  const verdict = checkVerdict(evaluation, headId, stage);
  if (verdict) said.push(verdict);
  // A quote that contradicts the version it cites is named first (L-480): it is the one that misstates the record.
  const substantive = (evaluation.findings ?? []).filter((f) => !WORDING_ONLY.test(String(f.category ?? ''))).sort((a, b) => Number(b.category === QUOTE_DIFFERS) - Number(a.category === QUOTE_DIFFERS));
  if (substantive.length) {
    const first = substantive[0].summary.trim().replace(/\.$/, '');
    said.push(`${substantive.length} problem${substantive.length === 1 ? '' : 's'}, for example: ${first}`);
  }
  return said.length ? said.join('; ') : null;
}

/**
 * What the check of a version already said that holds its approval, from any control (7 Dec production pass, L-460:
 * Go's "Approve and resume" on a Maple Room rebuild's Final handoff v8 was saved "over its check" with no choice
 * shown). Null when nothing holds it: the version is empty or approved by its rows, the approval is given over the
 * check on purpose or is a chosen option, the check did not run (a failed check is offered "approve without a
 * check" elsewhere), or the check found nothing substantive.
 */
export function heldByItsCheck(
  evaluation: Evaluation | null | undefined,
  stage: StageDefinition,
  version: { id: string; content: string },
  opts?: { overCheck?: boolean; decision?: boolean }
): string | null {
  if (!version.content.trim() || ROWS_DECIDED.has(stage.renderer) || opts?.overCheck || opts?.decision) return null;
  if (!evaluation || isFailedEvaluation(evaluation)) return null;
  return checkHoldsApproval(evaluation, stage, version.id);
}

/** The check an approval rests on, as the record shows it (L-519). */
export interface ResolvedApprovalCheck {
  criterion_id: string;
  stage_id: string | null;
  version_id: string;
  actor: string;
  given_at: string | null;
  /**
   * `recorded`: the approval names its check. `inferred`: given before approvals named one (7 Dec), so the newest check
   * of that version made before it. `exception`: given with a stated exception. `none`: no check of that version
   * before it.
   */
  how: 'recorded' | 'inferred' | 'exception' | 'none';
  check_id: string | null;
  exception: string | null;
}

/**
 * Each approval on record with the check it rests on (L-519, a client's Maple and Oak Hall, 10 Dec: the JSON gave no
 * evaluation ids, so "check_id" pointed at nothing, and an approval from before the rule read "given without a check"
 * in print although its version had a passing check made before it).
 */
export function resolvedApprovalChecks(
  events: readonly { type: string; actor?: string | null; stage_id?: string | null; created_at?: string | null; payload?: unknown }[],
  evaluations: readonly Pick<Evaluation, 'id' | 'version_id' | 'created_at' | 'completeness_status'>[]
): ResolvedApprovalCheck[] {
  const out: ResolvedApprovalCheck[] = [];
  for (const e of events) {
    if (e.type !== 'approval_given') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (typeof p.criterion_id !== 'string' || typeof p.version_id !== 'string') continue;
    const base = { criterion_id: p.criterion_id, stage_id: e.stage_id ?? null, version_id: p.version_id, actor: e.actor ?? 'user', given_at: e.created_at ?? null };
    if (typeof p.check_id === 'string') {
      out.push({ ...base, how: 'recorded', check_id: p.check_id, exception: typeof p.exception === 'string' ? p.exception : null });
      continue;
    }
    if (typeof p.exception === 'string') {
      out.push({ ...base, how: 'exception', check_id: null, exception: p.exception });
      continue;
    }
    const at = e.created_at ? Date.parse(e.created_at) : Number.POSITIVE_INFINITY;
    const before = evaluations
      .filter((x) => x.version_id === p.version_id && (!x.created_at || Date.parse(x.created_at) <= at))
      .sort((a, b) => Date.parse(b.created_at ?? '') - Date.parse(a.created_at ?? ''))[0];
    out.push({ ...base, how: before ? 'inferred' : 'none', check_id: before?.id ?? null, exception: null });
  }
  return out;
}
