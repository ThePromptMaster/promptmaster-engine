import { describe, expect, it } from 'vitest';

import { approvalInAnswer } from './answer-approval';
import { approvalsAskedFor, askableApprovals, choicesBesideTicks } from './needs';
import { reservedApprovalAsked } from '@/lib/workflow/left-to-go-approvals';
import type { StageDefinition, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';

/**
 * 7 Dec hand pass, a copy of a client's Alder Park project (L-468). Draft release packet was reopened by the user
 * with its approval taken back, the cursor stood on Final release packet, and Go (under "Handle them for me") asked
 * the question below with the two choices below. The card offered no tick: only the current stage's approvals were
 * offered. Pressing "I approve this draft …" was read against Final's reserved approval (already given), so it was
 * kept as a fact; the fact reopened Draft and Final, Go rewrote Draft, and no approval was recorded. The labels,
 * the question and the choices are the project's own, read from production.
 */
const stage = (id: string, label: string, approval: string, authority: 'reserved' | 'delegable', renderer: StageDefinition['renderer'] = 'prose') =>
  ({
    id, label, short_label: label, required: true, renderer, group: 'drafting', entry_guidance: '', expected_artifacts: [{ kind: 'output' }], recommended_modes: [], skip_reasons: [], transitions: {},
    exit_criteria: [
      { id: `${id}.written`, label: `${label} is written`, check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true },
      { id: `${id}.approved`, label: approval, check: 'manual', authority, blocking: true },
    ],
  }) as unknown as StageDefinition;
const ALDER = { stages: [
  stage('objective_and_success', 'Objective and success', 'I approve this objective and what success looks like', 'delegable'),
  stage('draft_release_packet', 'Draft release packet', 'I approve this draft of the inspection summary and provisional release notice', 'delegable'),
  stage('check_against_brief', 'Check against brief', "I approve the check's conclusion that the packet matches the brief once accepted fixes are applied", 'delegable', 'review'),
  stage('final_release_packet', 'Final release packet', 'I approve this release packet as it stands, with release blocked', 'reserved'),
] } as unknown as WorkflowTemplate;
const QUESTION = 'Do you approve the Draft release packet as it stands, so the project can be marked complete? Approving changes nothing in the final packet; it only closes the reopened draft. Leaving it open keeps the project open. Either way, warehouse release stays blocked until you supply the signed receiver acknowledgment.';
const CHOICES = ['I approve this draft of the inspection summary and provisional release notice', 'Leave the draft open for now'];
const CHECKS: Record<string, boolean> = { 'objective_and_success.approved': true, 'draft_release_packet.approved': false, 'check_against_brief.approved': true, 'final_release_packet.approved': true };
const state = (draft: 'in_progress' | 'complete') =>
  ({ current_stage_id: 'final_release_packet', stages: { objective_and_success: { status: 'complete' }, draft_release_packet: { status: draft }, check_against_brief: { status: 'complete' }, final_release_packet: { status: 'complete' } } }) as unknown as WorkflowState;
const written = () => true;

describe('an approval on an earlier, reopened stage is offered and read as that approval (L-468)', () => {
  it('the card offers Draft\'s approval as its tick, though the cursor is on Final', () => {
    const askable = askableApprovals(ALDER, state('in_progress'), CHECKS, written);
    expect(askable.map((a) => a.id)).toEqual(['draft_release_packet.approved']);
    expect(approvalsAskedFor(QUESTION, askable).map((a) => a.id)).toEqual(['draft_release_packet.approved']);
  });

  it('Go\'s choice that only repeats the tick\'s words is not offered beside it', () => {
    const askable = askableApprovals(ALDER, state('in_progress'), CHECKS, written);
    expect(choicesBesideTicks(CHOICES, approvalsAskedFor(QUESTION, askable))).toEqual(['Leave the draft open for now']);
    // The same approval in Go's words, pointing at "the current draft" (7 Dec, after #940 went live, L-473).
    expect(choicesBesideTicks(['I approve the current draft of the inspection summary and provisional release notice', 'Leave the draft open for now'], approvalsAskedFor(QUESTION, askable))).toEqual(['Leave the draft open for now']);
    // Another approval's words are not taken for this one.
    expect(choicesBesideTicks(['I approve this release packet as it stands, with release blocked'], approvalsAskedFor(QUESTION, askable))).toHaveLength(1);
    // With no tick offered, Go's choices stand as they are.
    expect(choicesBesideTicks(CHOICES, [])).toEqual(CHOICES);
  });

  it('a stage not reopened, or with nothing written, offers nothing', () => {
    expect(askableApprovals(ALDER, state('complete'), CHECKS, written)).toEqual([]);
    expect(askableApprovals(ALDER, state('in_progress'), CHECKS, (id) => id !== 'draft_release_packet')).toEqual([]);
  });

  it('the pressed or typed "I approve this draft …" is read as Draft\'s approval, not as a note', () => {
    expect(approvalInAnswer({
      template: ALDER, stageId: 'final_release_packet', question: QUESTION, answer: CHOICES[0], choices: CHOICES,
      // Every stage is written, as in the project (a stage with nothing written has no approval to give, L-480).
      open: (id) => !CHECKS[id], versions: () => [{ id: 'v1', version_number: 1 }],
    })).toEqual({ criterionId: 'draft_release_packet.approved', stageId: 'draft_release_packet', gives: 'approval' });
  });

  it('what Go may answer itself is unchanged: only reserved approvals are read from its own questions', () => {
    expect(reservedApprovalAsked(ALDER, QUESTION)?.criterion.id).not.toBe('draft_release_packet.approved');
  });
});
