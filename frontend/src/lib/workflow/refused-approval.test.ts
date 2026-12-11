import { describe, expect, it } from 'vitest';
import { refusalOf, type RefusedApproval } from './refused-approval';

const r: RefusedApproval = { stageId: 'outreach', criterionId: 'outreach.approved', versionId: 'v4', version: 4, why: 'its check found 2 problems', anyway: 'check' };

describe('a refused approval is shown where it was pressed (L-506)', () => {
  it('belongs to its approval and the version it was for', () => {
    expect(refusalOf(r, 'outreach.approved', 'outreach', 'v4')).toBe(r);
    expect(refusalOf(r, 'outreach.approved', undefined, undefined)).toBe(r);
    expect(refusalOf(r, 'other.approved', 'outreach', 'v4')).toBeNull();
    expect(refusalOf(r, 'outreach.approved', 'handoff', 'v4')).toBeNull();
    // A newer version on the stage: the refusal spoke of the one before.
    expect(refusalOf(r, 'outreach.approved', 'outreach', 'v5')).toBeNull();
    expect(refusalOf(null, 'outreach.approved', 'outreach', 'v4')).toBeNull();
  });
});
