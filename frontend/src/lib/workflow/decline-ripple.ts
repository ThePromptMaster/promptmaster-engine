/**
 * The records a decline makes untrue, found in code (28 Nov, a peer's acceptance pass on a Northline
 * rebuild; L-347 follow-up). Pure.
 *
 * Sean: "The memo should reflect the decline or be visibly flagged for review." The decline is the
 * user's fact, and the change check reads which records relied on it, but on the pass it reopened
 * none: Valuation v4 still said "The committee has approved the baseline recommendation …". And a
 * decline a reviewer gives through a link (L-348) is written by the database, so the page never sees
 * a change to the facts at all. A record that claims the declined approval, or still says the
 * decision is pending, is reopened by this, once per decline, with the words that show it.
 */

import { decisionClaims } from './decision-claims';
import { pendingWords } from './decision-status';
import type { Decline } from './declines';
import type { StageArtifactBundle } from './digest';
import type { WorkflowState, WorkflowTemplate } from './types';

export interface RippleInput {
  template: Pick<WorkflowTemplate, 'stages'>;
  bundles: Record<string, StageArtifactBundle> | null | undefined;
  state: Pick<WorkflowState, 'stages'>;
  decline: Decline;
  /** Whose decision it was ("the committee"). */
  approver: string;
  /** The version the approval was given on before, 0 when never: "approved v3" said of it is history. */
  givenOn: number;
  brief: string;
}

/** The key a ripple is recorded under, so it is written once per decline. */
export function rippleKey(d: Pick<Decline, 'criterionId' | 'versionId'>): string {
  return `${d.criterionId}@${d.versionId}`;
}

export function declineRipple(input: RippleInput): { stage_id: string; reason: string }[] {
  const { template, bundles, state, decline, approver, givenOn, brief } = input;
  const declinedStage = template.stages.find((s) => s.id === decline.stageId);
  const who = decline.by || approver || 'The approver';
  // "Shipping Schedule v1 v2": a name that carries its own number is said without it.
  const what = `${(declinedStage?.label ?? 'the record').replace(/\s+v\d+$/i, '')} v${decline.versionNumber}`;
  const pending = [{ stage: declinedStage?.label ?? '', approval: '', approver, given_on: givenOn, current: 0 }];
  const out: { stage_id: string; reason: string }[] = [];
  for (const stage of template.stages) {
    const status = state.stages[stage.id]?.status;
    if (status === 'stale' || status === 'not_started' || status === 'skipped') continue;
    const head = bundles?.[stage.id]?.versions.at(-1)?.content ?? '';
    if (!head.trim()) continue;
    const claim = decisionClaims(head, pending, brief)[0];
    if (claim) {
      out.push({ stage_id: stage.id, reason: `It says "${claim.quote.slice(0, 200)}", but ${who} declined ${what}.`.slice(0, 600) });
      continue;
    }
    // A decline made on the page writes the record's own status words itself (`decisionWritten`).
    if (stage.id === decline.stageId && decline.via === 'review' && head.toLowerCase().includes(pendingWords(approver).toLowerCase().replace(/\.$/, ''))) {
      out.push({ stage_id: stage.id, reason: `It still says "${pendingWords(approver)}", but ${who} declined v${decline.versionNumber}.`.slice(0, 600) });
    }
  }
  return out;
}
