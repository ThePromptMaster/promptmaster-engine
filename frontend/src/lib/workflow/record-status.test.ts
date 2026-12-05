import { describe, expect, it } from 'vitest';

import { approvalsGivenByUser, recordStatus } from './record-status';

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
