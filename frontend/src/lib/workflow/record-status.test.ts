import { describe, expect, it } from 'vitest';

import { approvalsGivenByUser, earlierUserApprovals, recordStatus } from './record-status';

// 5 Dec, hand pass on Willow Room: a routine approval Go stopped to ask about, given on Go's card, was
// exported as "approved by Go (a routine approval left to it)".
describe('a routine approval the user gave is said as theirs', () => {
  const stage = { exit_criteria: [{ id: 'feasibility_review.approved', label: 'I approve this capacity calculation and shortfall record', check: 'manual', blocking: true, authority: 'delegable' }] } as never;
  const versions = [{ id: 'v2', version_number: 2, content: 'x', source_operation: 'revise' }] as never;
  const project = { manual_checks: { 'feasibility_review.approved': true }, manual_check_versions: { 'feasibility_review.approved': 'v2' }, routine_decisions: 'handle' } as never;
  const given = [{ type: 'approval_given', actor: 'user', payload: { criterion_id: 'feasibility_review.approved', version_id: 'v2' } }];
  it('the user ticked it on the version it stands on', () => {
    const byUser = approvalsGivenByUser(given, { 'feasibility_review.approved': 'v2' });
    expect(recordStatus(stage, versions, project, {}, false, undefined, byUser).approval).toBe('approved by you');
  });
  it('Go committed it, or committed it again after the user', () => {
    const go = [...given, { type: 'criterion_committed', actor: 'system', payload: { criterion_id: 'feasibility_review.approved', evidence_version_id: 'v2' } }];
    expect(recordStatus(stage, versions, project, {}, false, undefined, approvalsGivenByUser(go, { 'feasibility_review.approved': 'v2' })).approval).toBe('approved by Go (a routine approval left to it)');
    expect(recordStatus(stage, versions, project).approval).toBe('approved by Go (a routine approval left to it)');
  });
});

/** L-520, the client's Cedar Span (9 Dec): you approved Step dates v1, Go's routine approval moved it to v3. */
describe("the user's earlier approval and Go's routine one are each said", () => {
  const stage = { label: 'Step dates', exit_criteria: [{ id: 'step_dates.approved', label: 'I approve the step dates', check: 'manual', authority: 'delegable' }] } as never;
  const versions = [1, 2, 3].map((n) => ({ id: `s${n}`, version_number: n, content: `v${n}`, source_operation: 'stage_draft' }));
  const project = { routine_decisions: 'handle' as const, manual_checks: { 'step_dates.approved': true }, manual_check_versions: { 'step_dates.approved': 's3' } };
  const events = [
    { type: 'approval_given', actor: 'user', payload: { criterion_id: 'step_dates.approved', version_id: 's1' } },
    { type: 'criterion_committed', actor: 'system', payload: { criterion_id: 'step_dates.approved', evidence_version_id: 's3' } },
  ];
  it('names Go on v3 and you on v1', () => {
    const byUser = approvalsGivenByUser(events, project.manual_check_versions);
    const earlier = earlierUserApprovals(events, versions, byUser);
    expect(earlier).toEqual({ 'step_dates.approved': 1 });
    const st = recordStatus(stage, versions, project, {}, false, undefined, byUser, {}, null, [], [], earlier);
    expect(st.line).toBe('v3 current · approved by Go on v3 (routine) · you approved v1');
  });
  it('says only "approved by you" once the user approved the current version', () => {
    const mine = [...events, { type: 'approval_given', actor: 'user', payload: { criterion_id: 'step_dates.approved', version_id: 's3' } }];
    const byUser = approvalsGivenByUser(mine, project.manual_check_versions);
    const st = recordStatus(stage, versions, project, {}, false, undefined, byUser, {}, null, [], [], earlierUserApprovals(mine, versions, byUser));
    expect(st.line).toBe('v3 current · approved by you');
  });
});
