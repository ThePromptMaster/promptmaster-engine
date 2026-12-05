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

/**
 * Whether the version being approved needs a check of its own first: a restored version that no check has
 * read since, or whose last check failed to run. Only a restore (5 Dec, main CI after L-428 went live: a
 * check before every tick of a never-checked draft held approvals the user gives by hand on purpose, and
 * spent a model call on a press that spends nothing). A draft written now is written from the facts as
 * they stand; a restore is text written before them.
 */
export function needsCheckBeforeApproval(
  evaluation: Evaluation | null | undefined,
  version: { restored_from_version_id?: string | null } | null | undefined
): boolean {
  if (!version?.restored_from_version_id) return false;
  return !evaluation || isFailedEvaluation(evaluation);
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
  const substantive = (evaluation.findings ?? []).filter((f) => !WORDING_ONLY.test(String(f.category ?? '')));
  if (substantive.length) {
    const first = substantive[0].summary.trim().replace(/\.$/, '');
    said.push(`${substantive.length} problem${substantive.length === 1 ? '' : 's'}, for example: ${first}`);
  }
  return said.length ? said.join('; ') : null;
}
