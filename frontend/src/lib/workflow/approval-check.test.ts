import { describe, expect, it } from 'vitest';

import { approvalCheckNotes, approvalCheckRecord, resolvedApprovalChecks, checkHoldsApproval, evaluationStillHolds, heldByItsCheck, inputsChangedAt, needsCheckBeforeApproval } from './approval-check';
import type { StageDefinition } from './types';

const stage = { id: 'crew_handoff', label: 'Crew handoff', group: 'final_review', renderer: 'prose', exit_criteria: [] } as unknown as StageDefinition;
const ev = (over: Record<string, unknown> = {}) => ({
  id: 'e', version_id: 'v6', alignment_score: 'High', drift_score: 'Low', clarity_score: 'High',
  completeness_status: 'complete', completeness_reason: '', findings: [], needs_realignment: false,
  created_at: '2026-12-04T06:20:40.422Z', source: 'manual', ...over,
}) as never;

// A client's Harbor Lantern (4 Dec): Crew handoff v1 was checked at 06:20, the inspection fact changed
// the dependency check at 09:40, and v1 restored as v6 at 13:23 came with v1's check; it was approved
// five seconds later.
describe('a restored version keeps its old check only while nothing that check read has changed (L-428)', () => {
  it('a change to the facts or an earlier stage after the check: not copied', () => {
    const changed = inputsChangedAt(['baseline_plan', 'dependency_check', 'crew_handoff'], 'crew_handoff', (id) => (id === 'dependency_check' ? '2026-12-04T09:40:28Z' : '2026-12-04T06:00:00Z'), '2026-12-04T08:00:00Z');
    expect(changed).toBe('2026-12-04T09:40:28Z');
    expect(evaluationStillHolds('2026-12-04T06:20:40.422549+00:00', changed)).toBe(false);
  });
  it('nothing changed since: the same text keeps its check, as before', () => {
    const changed = inputsChangedAt(['baseline_plan', 'crew_handoff'], 'crew_handoff', () => '2026-12-04T06:00:00Z', undefined);
    expect(evaluationStillHolds('2026-12-04T06:20:40.422549+00:00', changed)).toBe(true);
    expect(evaluationStillHolds('2026-12-04T06:20:40Z', undefined)).toBe(true);
  });
  it('a later stage changing says nothing about this one', () => {
    expect(inputsChangedAt(['a', 'b'], 'a', () => '2026-12-05T00:00:00Z', undefined)).toBeUndefined();
  });
});

describe('an approval waits for a check of its version, and what the check finds holds it (L-428)', () => {
  it('a restore nothing has checked, or whose check failed to run, is checked first', () => {
    const restored = { restored_from_version_id: 'v1', source_operation: 'restore' };
    expect(needsCheckBeforeApproval(undefined, restored)).toBe(true);
    expect(needsCheckBeforeApproval(ev({ failed: true }), restored)).toBe(true);
    expect(needsCheckBeforeApproval(ev(), restored)).toBe(false);
  });
  // A client's Maple fixture (6 Dec, f633d46b): Apply made Final handoff v6 (applied_findings) at 17:10:40 and
  // "I approve this final handoff as it stands" was saved on it at 17:10:48, with no check of v6.
  it('every version no check has read is checked first, an Apply as much as a restore (L-460)', () => {
    expect(needsCheckBeforeApproval(undefined, { source_operation: 'applied_findings' })).toBe(true);
    expect(needsCheckBeforeApproval(undefined, { source_operation: 'agent_revise' })).toBe(true);
    expect(needsCheckBeforeApproval(undefined, {})).toBe(true);
    expect(needsCheckBeforeApproval(ev(), { source_operation: 'applied_findings' })).toBe(false);
  });
  it("an example's prepared text is the user's own material: ticked as it is, nothing spent", () => {
    expect(needsCheckBeforeApproval(undefined, { source_operation: 'example_prewritten' })).toBe(false);
    expect(needsCheckBeforeApproval(ev({ failed: true }), undefined)).toBe(false);
  });
  it('a clean check, or wording-only findings, hold nothing', () => {
    expect(checkHoldsApproval(ev(), stage, 'v6')).toBeNull();
    expect(checkHoldsApproval(ev({ findings: [{ id: 'f1', category: 'clarity', summary: 'One sentence is long.', suggested_change: '' }] }), stage, 'v6')).toBeNull();
  });
  it('the restored v1 against the inspection fact: held, with what the check said', () => {
    const says = checkHoldsApproval(ev({ findings: [{ id: 'f1', category: 'accuracy', summary: 'It says the rehearsal goes ahead at 10:30 a.m., but the inspection now ends at 10:45 a.m.', suggested_change: '' }] }), stage, 'v6');
    expect(says).toBe('1 problem, for example: It says the rehearsal goes ahead at 10:30 a.m., but the inspection now ends at 10:45 a.m');
    expect(checkHoldsApproval(ev({ completeness_status: 'blocked', completeness_reason: 'No slot fits.' }), stage, 'v6')).toContain('no version can meet the requirements as they stand (No slot fits)');
    expect(checkHoldsApproval(ev({ completeness_status: 'incomplete', completeness_reason: 'The no-go time is missing.' }), stage, 'v6')).toContain('it is incomplete (The no-go time is missing)');
    expect(checkHoldsApproval(undefined, stage, 'v6')).toBe('the check could not run');
  });
});

const failed = { alignment_explanation: '(Technical detail: timeout)', drift_explanation: '(Technical detail: timeout)', clarity_explanation: '(Technical detail: timeout)', findings: [] };

describe('an approval says which check it rests on, or the exception it is given under (L-461)', () => {
  const v6 = { id: 'v6', source_operation: 'applied_findings' };
  it('a passing check of that version: its id', () => {
    expect(approvalCheckRecord({ evaluation: ev(), version: v6, stage })).toEqual({ check_id: 'e' });
  });
  it('a check that found problems, approved anyway: its id, said as over the check', () => {
    const e = ev({ findings: [{ id: 'f1', category: 'accuracy', summary: 'The Red Binder is not named.', suggested_change: '' }] });
    expect(approvalCheckRecord({ evaluation: e, version: v6, stage, overCheck: true })).toEqual({ check_id: 'e', over_check: true });
  });
  it('no check of this version: nothing may be recorded, unless approved anyway over a check that could not run', () => {
    expect(approvalCheckRecord({ evaluation: undefined, version: v6, stage })).toBeNull();
    expect(approvalCheckRecord({ evaluation: ev({ version_id: 'v5' }), version: v6, stage })).toBeNull();
    expect(approvalCheckRecord({ evaluation: ev(failed), version: v6, stage })).toBeNull();
    expect(approvalCheckRecord({ evaluation: ev(failed), version: v6, stage, overCheck: true })).toEqual({ exception: 'check_failed' });
  });
  it('rows decided, a prepared example and a chosen option are exceptions by kind', () => {
    const review = { ...stage, renderer: 'review' } as StageDefinition;
    expect(approvalCheckRecord({ evaluation: undefined, version: v6, stage: review })).toEqual({ exception: 'rows_decided' });
    expect(approvalCheckRecord({ evaluation: undefined, version: { id: 'p1', source_operation: 'example_prewritten' }, stage })).toEqual({ exception: 'prepared' });
    expect(approvalCheckRecord({ evaluation: undefined, version: v6, stage, decision: true })).toEqual({ exception: 'decision' });
  });
});

describe("the record says when the user's approval stands without a passing check (L-461)", () => {
  const handoff = { id: 'final_handoff', renderer: 'prose', exit_criteria: [{ id: 'final_handoff.approved', check: 'manual' }] } as never;
  const given = (payload: Record<string, unknown>) => [{ type: 'approval_given', actor: 'user', payload: { criterion_id: 'final_handoff.approved', version_id: 'v6', ...payload } }];
  const ticked = { 'final_handoff.approved': true };
  const on = { 'final_handoff.approved': 'v6' };
  it("Sean's v6, approved before the rule with no check of it: not checked", () => {
    expect(approvalCheckNotes([handoff], given({}), { v5: ev({ version_id: 'v5' }) }, on, ticked)).toEqual({ 'final_handoff.approved': 'unchecked' });
  });
  it('approved on a passing check: nothing to say', () => {
    expect(approvalCheckNotes([handoff], given({ check_id: 'e' }), { v6: ev() }, on, ticked)).toEqual({});
  });
  it('approved over its check, or with the check unable to run: said', () => {
    expect(approvalCheckNotes([handoff], given({ check_id: 'e', over_check: true }), { v6: ev() }, on, ticked)).toEqual({ 'final_handoff.approved': 'over_check' });
    expect(approvalCheckNotes([handoff], given({ exception: 'check_failed', note: 'x' }), {}, on, ticked)).toEqual({ 'final_handoff.approved': 'unchecked' });
  });
  it("Go's approval, a decision, or an approval no longer standing: nothing", () => {
    expect(approvalCheckNotes([handoff], [{ type: 'criterion_committed', actor: 'system', payload: { criterion_id: 'final_handoff.approved', evidence_version_id: 'v6' } }], {}, on, ticked)).toEqual({});
    expect(approvalCheckNotes([handoff], given({ exception: 'decision', note: 'Decided: B' }), {}, on, ticked)).toEqual({});
    expect(approvalCheckNotes([handoff], given({}), {}, on, {})).toEqual({});
  });
});

// 7 Dec production pass, a Maple Room rebuild: Go checked Final handoff v8 (High, High, Low, complete, with three
// findings) and asked for approval; "Approve and resume" saved it "over its check" with no choice shown (L-460).
describe('a version checked already, with findings, is approved only on purpose, from any control (L-460)', () => {
  const handoff = { ...stage, id: 'final_handoff', label: 'Final handoff' } as StageDefinition;
  const v8 = { id: 'v8', content: '# Maple Room: Setup Handoff\n\n**Approval:** Setup steps and chair count approved. Readiness section: Approval pending.' };
  const found = ev({
    version_id: 'v8',
    findings: [
      { id: 'stale-conclusion-1', category: 'Conclusion no longer follows', summary: '"Readiness section: Approval pending." no longer follows from the current facts.' },
      { id: 'unsupported-claim-1', category: 'Says more than the supplied facts', summary: '"**Approval:** Setup steps and chair count approved." says more than the supplied facts.' },
    ],
  });
  it('holds, saying what the check found', () => {
    expect(heldByItsCheck(found, handoff, v8)).toMatch(/^2 problems, for example: "Readiness section: Approval pending\." no longer follows/);
  });
  it('not when given over the check on purpose, or as a chosen option', () => {
    expect(heldByItsCheck(found, handoff, v8, { overCheck: true })).toBeNull();
    expect(heldByItsCheck(found, handoff, v8, { decision: true })).toBeNull();
  });
  it('not for a clean check, a check of another version, a failed check, or a stage approved by its rows', () => {
    expect(heldByItsCheck(ev({ version_id: 'v8' }), handoff, v8)).toBeNull();
    expect(heldByItsCheck(ev({ version_id: 'v7', findings: [{ id: 'f', category: 'accuracy', summary: 'Wrong time.' }] }), handoff, v8)).toBeNull();
    expect(heldByItsCheck(undefined, handoff, v8)).toBeNull();
    expect(heldByItsCheck(found, { ...handoff, renderer: 'review' } as StageDefinition, v8)).toBeNull();
  });
});

/** L-519 (10 Dec, a client's Maple and Oak Hall): each approval with the check it rests on. */
describe('resolvedApprovalChecks', () => {
  const evals = [
    { id: 'e-old', version_id: 'v10', created_at: '2026-12-01T10:00:00Z', completeness_status: 'complete' },
    { id: 'e-after', version_id: 'v10', created_at: '2026-12-01T12:00:00Z', completeness_status: 'complete' },
  ];
  it('names a recorded check, infers one given before the rule, and says when there is none', () => {
    const out = resolvedApprovalChecks([
      { type: 'approval_given', actor: 'user', stage_id: 'final', created_at: '2026-12-01T11:00:00Z', payload: { criterion_id: 'final.ok', version_id: 'v10' } },
      { type: 'approval_given', actor: 'user', stage_id: 'final', created_at: '2026-12-02T11:00:00Z', payload: { criterion_id: 'final.ok', version_id: 'v10', check_id: 'e-after' } },
      { type: 'approval_given', actor: 'user', stage_id: 'final', created_at: '2026-12-01T09:00:00Z', payload: { criterion_id: 'final.ok', version_id: 'v10' } },
      { type: 'approval_given', actor: 'user', stage_id: 'notes', created_at: '2026-12-02T11:00:00Z', payload: { criterion_id: 'notes.ok', version_id: 'n1', exception: 'prepared' } },
    ], evals);
    expect(out.map((a) => [a.how, a.check_id])).toEqual([['inferred', 'e-old'], ['recorded', 'e-after'], ['none', null], ['exception', null]]);
  });
});
