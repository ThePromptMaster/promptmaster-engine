import { describe, expect, it } from 'vitest';
import { checksOnStage } from './checks-on-stage';
import type { WorkflowEvent } from './types';

const versions = [1, 2, 3, 4, 5].map((n) => ({ id: `h${n}`, version_number: n }));
const assessed = (stage_id: string, n: number): WorkflowEvent => ({
  type: 'objective_assessed', stage_id, actor: 'system', created_at: '2026-12-10T13:11:56Z',
  payload: { outcome: 'met', basis: { stage_id, version_id: `h${n}`, version_number: n } },
});

describe('both checks are named on a stage (L-507, Silver Alder)', () => {
  it('says which version each read', () => {
    // Recruiter handoff: the stage check read v3; Go's objective check read v5.
    expect(checksOnStage('recruiter_handoff', versions, (id) => id === 'h3' || id === 'h1', [assessed('recruiter_handoff', 1), assessed('recruiter_handoff', 5)]))
      .toEqual({ stage: 3, objective: 5 });
    expect(checksOnStage('recruiter_handoff', versions, () => false, [assessed('recruiter_handoff', 5)])).toEqual({ stage: null, objective: 5 });
  });
  it('is nothing without an objective check of this stage', () => {
    expect(checksOnStage('recruiter_handoff', versions, () => true, [])).toBeNull();
    expect(checksOnStage('recruiter_handoff', versions, () => true, [assessed('screening', 2)])).toBeNull();
  });
});
