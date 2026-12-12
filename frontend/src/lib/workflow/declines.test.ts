import { describe, expect, it } from 'vitest';

import { answerNamesOtherRecord, choosesBeyondApproval, approvesApproval, declinedNow, declineFact, declinePayload, declinesApproval, declinesOf, declineLine } from './declines';
import { decisionsPending } from './pending-decisions';
import { evaluateStage } from './engine';
import { recordStatus } from './record-status';
import { stageStatusSummary } from './stage-status';
import { latestUpdate } from './latest-update';
import type { Project } from '@/types/project';
import type { StageContext, StageDefinition, WorkflowEvent, WorkflowTemplate } from './types';

/**
 * 28 Nov, Sean's Northline acceptance test (L-347): "After the Northline committee declines the
 * $62M bid, someone who missed the update should open the project and see Declined. The valuation
 * should still show $64M. The memo should reflect the decline or be visibly flagged for review. The
 * original approval should stay on v1. The full packet should include all four records and show the
 * same decision."
 */

const CRITERION = 'committee_recommendation.approved';
const LABEL = 'I approve this baseline recommendation for internal planning only, while implied equity value covers the bid';
const STAGE = {
  id: 'committee_recommendation', label: 'Committee Recommendation', short_label: 'Committee', renderer: 'prose', transitions: {},
  exit_criteria: [
    { id: 'committee_recommendation.written', label: 'Committee Recommendation is written', check: 'auto', blocking: true, rule: { type: 'artifact_non_empty' } },
    { id: CRITERION, label: LABEL, check: 'manual', blocking: true, authority: 'reserved' },
  ],
} as unknown as StageDefinition;
const TEMPLATE = { id: 't', key: 'custom_x', version: 1, stages: [STAGE] } as unknown as WorkflowTemplate;

const v = (id: string, n: number, op: string, content = `v${n}`) => ({ id, version_number: n, content, source_operation: op, created_at: `2026-11-28T14:0${n}:00Z` });
const declineEvent = (over: Record<string, unknown> = {}, at = '2026-11-28T14:03:30Z') =>
  ({ type: 'approval_declined', stage_id: STAGE.id, actor: 'user', created_at: at,
     payload: declinePayload({ criterionId: CRITERION, versionId: 'v3', versionNumber: 3, by: 'Investment committee', note: 'No headroom for diligence risk', ...over }) }) as unknown as WorkflowEvent;

describe('a decline is the decision of record on its version', () => {
  it('reads the newest decline, and a take-back undoes it', () => {
    expect(declinesOf([declineEvent()]).get(CRITERION)).toMatchObject({ versionNumber: 3, by: 'Investment committee', via: 'project' });
    const undone = { type: 'approval_declined', stage_id: STAGE.id, payload: { criterion_id: CRITERION, undone: true } } as unknown as WorkflowEvent;
    expect(declinesOf([declineEvent(), undone]).size).toBe(0);
  });
  it('stands through Go writing the decline into the record, not through a version the user wrote', () => {
    const goWrote = { [STAGE.id]: { versions: [v('v1', 1, 'agent_draft'), v('v3', 3, 'agent_revise'), v('v4', 4, 'agent_revise')] } } as never;
    expect(declinedNow([declineEvent()], goWrote)[CRITERION]?.versionNumber).toBe(3);
    const userWrote = { [STAGE.id]: { versions: [v('v1', 1, 'agent_draft'), v('v3', 3, 'agent_revise'), v('v4', 4, 'user_edit')] } } as never;
    expect(declinedNow([declineEvent()], userWrote)).toEqual({});
  });
  it('reads a typed decline, never a condition', () => {
    expect(declinesApproval('New fictional committee decision: decline the $62m bid for internal planning.')).toBe(true);
    expect(declinesApproval('The committee rejects it.')).toBe(true);
    expect(declinesApproval('Not approved.')).toBe(true);
    expect(declinesApproval('Approve version 3 for internal planning only')).toBe(false);
    expect(declinesApproval('Approve it unless the committee declines later')).toBe(false);
  });
  it('reads an approval given at Go\u2019s question, never a conditional one (Cobalt hand pass)', () => {
    expect(approvesApproval('As operations director, I approve the Launch Sign-off for internal planning')).toBe(true);
    expect(approvesApproval('Yes, approved.')).toBe(true);
    // The approval's own words, even when they carry a condition of their own.
    expect(approvesApproval(LABEL, LABEL)).toBe(true);
    expect(approvesApproval('I approve it once the carrier confirms Dock 4')).toBe(false);
    expect(approvesApproval('Approve it, but move the launch to 18 Dec')).toBe(false);
    expect(approvesApproval('I decline the Launch Sign-off: the 12 Dec launch is not achievable')).toBe(false);
    expect(approvesApproval('Do I need to approve it?')).toBe(false);
    expect(approvesApproval('You choose')).toBe(false);
    // Cobalt pass, 30 Nov: Go offered both; only the second approves the version as it stands.
    expect(approvesApproval('As operations director, I approve the Launch Plan for internal planning, with the approval section corrected')).toBe(false);
    expect(approvesApproval('As operations director, I approve the Launch Plan as it stands')).toBe(true);
    expect(approvesApproval('I approve it with the 14 Dec date')).toBe(true);
  });
  it('an answer naming another record gives the asked one nothing', () => {
    const stages = [{ id: 'plan', label: 'Launch Plan' }, { id: 'signoff', label: 'Launch Sign-off', short_label: 'Sign-off' }];
    expect(answerNamesOtherRecord('Yes, as operations director I approve the Launch Sign-off for internal planning.', { id: 'plan' }, stages)).toBe(true);
    expect(answerNamesOtherRecord('Yes, I approve the Launch Plan for internal planning.', { id: 'plan' }, stages)).toBe(false);
    expect(answerNamesOtherRecord('Yes, approved.', { id: 'plan' }, stages)).toBe(false);
  });
  it('as a fact, it says the earlier approval stays where it was given', () => {
    const f = declineFact({ stage: 'Committee Recommendation', approval: LABEL, versionNumber: 3, by: 'Investment committee', note: 'No headroom', criterionId: CRITERION, versionId: 'v3', stageId: STAGE.id });
    expect(f.statement).toContain('Investment committee declined Committee Recommendation v3');
    // Juniper hand pass: "the operations lead declined Shipping Schedule v1 v2 (…): … yet.."
    const j = declineFact({ stage: 'Shipping Schedule v1', approval: 'As operations lead, I approve', versionNumber: 2, by: 'the operations lead', note: 'Not confirmed with the carrier yet.', criterionId: 'x', versionId: 'v2', stageId: 's' });
    expect(j.statement.startsWith('The operations lead declined Shipping Schedule v2 ("As operations lead, I approve"): Not confirmed with the carrier yet. The decision')).toBe(true);
    expect(f.statement).toContain('any approval given on an earlier version stays on that version only');
    expect(f.source_ref).toMatchObject({ via: 'decline', criterion_id: CRITERION });
    expect(declineLine({ versionNumber: 3, by: 'Investment committee', note: '' })).toBe('Declined on v3 by Investment committee');
  });
});

describe('what reads a decline', () => {
  const bundles = { [STAGE.id]: { versions: [v('v1', 1, 'agent_draft'), v('v3', 3, 'agent_revise'), v('v4', 4, 'agent_revise')] } } as never;
  const declined = declinedNow([declineEvent()], bundles);
  const project = { objective: 'Committee approves the exact baseline recommendation', constraints: '', manual_checks: {}, manual_check_versions: { [CRITERION]: 'v1' }, routine_decisions: 'handle', facts: [] } as unknown as Project;

  it('the approval is decided, not approved, and nothing asks for it again', () => {
    const ctx = { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: { [STAGE.id]: true }, manualChecks: {}, declined } as unknown as StageContext;
    const result = evaluateStage(TEMPLATE, STAGE.id, ctx).criteria.find((c) => c.id === CRITERION)!;
    expect(result.satisfied).toBe(true);
    expect(result.declined).toMatchObject({ versionNumber: 3, by: 'Investment committee' });
    // Approving that version or a newer one afterwards outranks it.
    const outranked = declinedNow([declineEvent()], bundles, { manual_checks: { [CRITERION]: true }, manual_check_versions: { [CRITERION]: 'v4' } });
    const approved = evaluateStage(TEMPLATE, STAGE.id, { ...ctx, manualChecks: { [CRITERION]: true }, declined: outranked }).criteria.find((c) => c.id === CRITERION)!;
    expect(approved.declined).toBeUndefined();
  });
  it('an approval given later on an older version does not outrank a decline of a newer one (Northline pass, 29 Nov)', () => {
    // Declined on v3; a review link sent on v1 is then approved.
    const held = { manual_checks: { [CRITERION]: true }, manual_check_versions: { [CRITERION]: 'v1' } };
    const standing = declinedNow([declineEvent()], bundles, held);
    expect(standing[CRITERION]?.versionNumber).toBe(3);
    const ctx = { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: { [STAGE.id]: true }, manualChecks: { [CRITERION]: true }, declined: standing } as unknown as StageContext;
    expect(evaluateStage(TEMPLATE, STAGE.id, ctx).criteria.find((c) => c.id === CRITERION)!.declined).toMatchObject({ versionNumber: 3 });
    // The status line names the approval once, after the decline.
    const line = stageStatusSummary({
      stage: STAGE, versions: [v('v1', 1, 'x'), v('v3', 3, 'x'), v('v4', 4, 'x')], checkedVersionIds: new Set(), events: [],
      manualChecks: { [CRITERION]: true }, manualCheckVersions: { [CRITERION]: 'v1' }, actionable: [], declined: [standing[CRITERION]],
    });
    expect(line).toMatchObject({ approved: null, declined: { version: 3 }, approvedBefore: 1 });
  });
  it('writers are told it was declined, and on which version', () => {
    expect(decisionsPending(project, TEMPLATE, bundles, declined)[0]).toMatchObject({ given_on: 1, current: 4, declined_on: 3, declined_by: 'Investment committee' });
  });
  it('the status line: declined v3, and the approval stays on v1', () => {
    const line = stageStatusSummary({
      stage: STAGE, versions: [v('v1', 1, 'x'), v('v3', 3, 'x'), v('v4', 4, 'x')], checkedVersionIds: new Set(['v4']), events: [],
      manualChecks: {}, manualCheckVersions: { [CRITERION]: 'v1' }, actionable: [], declined: [declined[CRITERION]],
    });
    expect(line).toMatchObject({ written: 4, declined: { version: 3, by: 'Investment committee' }, approvedBefore: 1 });
  });
  it('the packet: v4 current · declined on v3 (Investment committee, 28 Nov) · approved on v1', () => {
    const status = recordStatus(STAGE, [v('v1', 1, 'agent_draft'), v('v3', 3, 'agent_revise'), v('v4', 4, 'agent_revise')] as never, project, declined);
    expect(status.kind).toBe('declined');
    expect(status.line).toBe('v4 current · declined on v3 (Investment committee, 28 Nov) · approved on v1 (an earlier version)');
  });
  it('the latest update names the declined record', () => {
    const change = { type: 'brief_changed', actor: 'user', stage_id: STAGE.id, created_at: '2026-11-28T14:04:00Z', payload: { field: 'facts', kind: 'fact', before: '', after: '- Investment committee declined Committee Recommendation v3.', affected: [] } } as unknown as WorkflowEvent;
    const update = latestUpdate({ events: [change], state: { stages: {} }, summary: null, steps: [], tasks: [], onHold: 0, declines: Object.values(declined) });
    expect(update?.records).toContainEqual(expect.objectContaining({ stageId: STAGE.id, state: 'declined', declined: { version: 3, by: 'Investment committee' } }));
  });
});

describe('an answer that chooses, on an approval worded as a choice (12 Dec hand pass)', () => {
  const label = 'I choose which reviewer changes to accept';
  it('reads the choice of one change as more than the approval', () => {
    expect(choosesBeyondApproval('Accept only the "Thank you for helping." ending', label)).toBe(true);
    expect(choosesBeyondApproval('Accept neither change', label)).toBe(true);
  });
  it('reads bare approval words, the label or a version as the approval alone', () => {
    expect(choosesBeyondApproval('I approve', label)).toBe(false);
    expect(choosesBeyondApproval(label, label)).toBe(false);
    expect(choosesBeyondApproval('Yes, I approve v3 as shown', label)).toBe(false);
  });
});
