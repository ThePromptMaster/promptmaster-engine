import { describe, expect, it } from 'vitest';

import { checkHoldsApproval, evaluationStillHolds, inputsChangedAt, needsCheckBeforeApproval } from './approval-check';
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
    const restored = { restored_from_version_id: 'v1' };
    expect(needsCheckBeforeApproval(undefined, restored)).toBe(true);
    expect(needsCheckBeforeApproval(ev({ failed: true }), restored)).toBe(true);
    expect(needsCheckBeforeApproval(ev(), restored)).toBe(false);
  });
  it('a draft written now is ticked as it always was: no check first, nothing spent (main CI, 5 Dec)', () => {
    expect(needsCheckBeforeApproval(undefined, { restored_from_version_id: null })).toBe(false);
    expect(needsCheckBeforeApproval(undefined, {})).toBe(false);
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
