import { describe, expect, it } from 'vitest';
import { headsKey, refusalOf, refusalStands, type RefusedApproval } from './refused-approval';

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

describe('a refusal stands while every stage holds the version it was refused against (12 Dec production pass)', () => {
  const stages = { step_dates: { versions: [{ id: 'sd6' }] }, schedule: { versions: [{ id: 's11' }] } };
  const held: RefusedApproval = { stageId: 'schedule', criterionId: 'schedule.approved', versionId: 's11', version: 11, why: 'v11 rests on work still awaiting approval: Step dates v6', anyway: 'upstream', heads: headsKey(stages) };

  it('stands while nothing moved on', () => {
    expect(refusalStands(held, stages)).toBe(held);
  });

  it('an approval given upstream retires it, though no version moved', () => {
    const before = { manual_checks: { 'objective.ok': true }, manual_check_versions: { 'objective.ok': 'o1' } };
    const kept: RefusedApproval = { ...held, heads: headsKey(stages, before) };
    expect(refusalStands(kept, stages, before)).toBe(kept);
    const approved = { manual_checks: { 'objective.ok': true, 'step_dates.ok': true }, manual_check_versions: { 'objective.ok': 'o1', 'step_dates.ok': 'sd6' } };
    expect(refusalStands(kept, stages, approved)).toBeNull();
    // An approval moved to another version, or taken back, retires it too.
    expect(refusalStands(kept, stages, { manual_checks: { 'objective.ok': true }, manual_check_versions: { 'objective.ok': 'o2' } })).toBeNull();
    expect(refusalStands(kept, stages, { manual_checks: { 'objective.ok': false }, manual_check_versions: { 'objective.ok': 'o1' } })).toBeNull();
  });

  it('a newer version of the stage that held it retires it, though its own stage did not move', () => {
    expect(refusalStands(held, { ...stages, step_dates: { versions: [{ id: 'sd6' }, { id: 'sd7' }] } })).toBeNull();
  });

  it('a newer version of its own stage retires it, and one with no record of the stages keeps the older rule', () => {
    expect(refusalStands(held, { ...stages, schedule: { versions: [{ id: 's11' }, { id: 's12' }] } })).toBeNull();
    const { heads: _heads, ...old } = held;
    expect(refusalStands(old, { ...stages, step_dates: { versions: [{ id: 'sd7' }] } })).toEqual(old);
    expect(refusalStands(null, stages)).toBeNull();
  });
});
