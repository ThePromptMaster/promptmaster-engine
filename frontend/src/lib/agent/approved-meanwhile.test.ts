import { beforeEach, describe, expect, it, vi } from 'vitest';

const generateStageArtifact = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: {
    generateStageArtifact: (...a: unknown[]) => generateStageArtifact(...a),
    dependentClaims: async () => ({ claims: [] }),
    checkNewClaims: async () => ({ claims: [] }),
  },
}));
vi.mock('@/lib/supabase/workflow', () => ({ appendWorkflowEvent: vi.fn(async () => undefined), listWorkflowEvents: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/sources', () => ({ saveSources: vi.fn(async () => []) }));

import { performStep, type PerformContext } from './perform';
import { ApprovedWhileWorking, approvedMeanwhile } from './approved-meanwhile';
import { SINGLE_OUTPUT_V1 } from '@/lib/workflow/templates/single-output.v1';
import type { ExitCriterion } from '@/lib/workflow/types';

/**
 * 7 Dec production pass, a Maple Room rebuild: Go began applying the check's findings to Final handoff v6
 * (01:08:40.672), the user ticked "I approve this one-page setup handoff for the Maple Room" on v6
 * (01:08:40.686), and Go saved v7 over it at 01:08:55 (L-465).
 */
const APPROVE: ExitCriterion = { id: 'output.approved', label: 'I approve this one-page setup handoff for the Maple Room', check: 'manual', authority: 'reserved' } as ExitCriterion;
const template = {
  ...SINGLE_OUTPUT_V1,
  stages: SINGLE_OUTPUT_V1.stages.map((s) => (s.id === 'output' ? { ...s, label: 'Final handoff', exit_criteria: [...s.exit_criteria, APPROVE] } : s)),
};
const stage = template.stages.find((s) => s.id === 'output')!;
const V6 = '# Maple Room: Setup Handoff\n\nCollect the room key from the front desk before you start.\n\nSetup done by 8:30 a.m. Doors open 9:15 a.m.';
const V7 = '# Maple Room: Setup Handoff\n\nAccess to the room: to confirm.\n\nSetup done by 8:30 a.m. Doors open 9:15 a.m.';

describe('approvedMeanwhile', () => {
  it('names an approval given on the head after the step read the project', () => {
    expect(approvedMeanwhile(stage, 'v6', { manual_checks: {} }, { manual_checks: { 'output.approved': true }, manual_check_versions: { 'output.approved': 'v6' } })).toBe('output.approved');
  });
  it('says nothing of an approval the step already knew, or one on another version', () => {
    const onV6 = { manual_checks: { 'output.approved': true }, manual_check_versions: { 'output.approved': 'v6' } };
    expect(approvedMeanwhile(stage, 'v6', onV6, onV6)).toBeNull();
    expect(approvedMeanwhile(stage, 'v6', {}, { manual_checks: { 'output.approved': true }, manual_check_versions: { 'output.approved': 'v5' } })).toBeNull();
    expect(approvedMeanwhile(stage, 'v6', {}, {})).toBeNull();
  });
  it('re-approval of the head counts: approved on v5 when the step began, on v6 now', () => {
    expect(approvedMeanwhile(stage, 'v6',
      { manual_checks: { 'output.approved': true }, manual_check_versions: { 'output.approved': 'v5' } },
      { manual_checks: { 'output.approved': true }, manual_check_versions: { 'output.approved': 'v6' } })).toBe('output.approved');
  });
});

function ctx(now: () => PerformContext['project']): { c: PerformContext; saved: { content: string }[] } {
  const saved: { content: string }[] = [];
  const c = {
    project: { id: 'p', user_id: 'u', objective: 'A one-page setup handoff for the Maple Room', data_files: [], sources: [], web_access: 'off', facts: [], manual_checks: {}, manual_check_versions: {} },
    template,
    state: { current_stage_id: 'output', stages: { output: { status: 'stale', stale: { reason: 'A review carried forward 2 findings saying Final handoff is still not right.' } } } },
    stage,
    bundles: { output: { artifact: null, versions: [{ id: 'v6', version_number: 6, content: V6, finish_reason: 'stop', source_operation: 'applied_findings', created_at: '2026-12-07T01:08:22Z' }] } },
    context: { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: { output: true }, outlineApproved: false, sections: {}, findings: {}, manualChecks: {} },
    approvedOutline: [],
    run: { id: 'run1', policy: 'autonomous' },
    step: { action_key: 'recheck_stage', params: { stage_id: 'output' }, rationale: 'The check raised findings Go can fix first.' },
    digest: { recent_steps: [] },
    approvedByUser: false,
    deliverableDone: false,
    afterStageEvent: async () => undefined,
    loadEvents: async () => [],
    appendStageVersion: async (_id: string, _label: string, v: { content: string }) => {
      saved.push(v);
      return { id: `v${6 + saved.length}` };
    },
    approvalsNow: now,
    signal: new AbortController().signal,
  } as unknown as PerformContext;
  return { c, saved };
}

beforeEach(() => {
  generateStageArtifact.mockReset();
  generateStageArtifact.mockResolvedValue({ content: V7, items: [], finish_reason: 'stop', model_used: 'm' });
});

describe('a Go revision of a version the user approved while it was being written (L-465)', () => {
  it('is not saved, and says the approved version stands', async () => {
    let approved = false;
    const { c, saved } = ctx(() => (approved
      ? { manual_checks: { 'output.approved': true }, manual_check_versions: { 'output.approved': 'v6' } }
      : { manual_checks: {}, manual_check_versions: {} }) as PerformContext['project']);
    generateStageArtifact.mockImplementation(async () => {
      approved = true; // the tick lands while the model writes
      return { content: V7, items: [], finish_reason: 'stop', model_used: 'm' };
    });
    const out = performStep(c);
    await expect(out).rejects.toBeInstanceOf(ApprovedWhileWorking);
    await expect(out).rejects.toThrow('You approved Final handoff v6 while this was being written, so nothing was saved: v6 stays as you approved it.');
    expect(saved).toHaveLength(0);
  });

  it('is saved as before when nothing was approved meanwhile', async () => {
    const { c, saved } = ctx(() => ({ manual_checks: {}, manual_check_versions: {} }) as unknown as PerformContext['project']);
    await performStep(c);
    expect(saved).toHaveLength(1);
    expect(saved[0].content).toContain('Access to the room: to confirm.');
  });
});

/**
 * 8 Dec, a client's Larch QA (a5206fad): the check of Final equipment note v2 finished at 14:47:33.279, the user
 * approved v2 at 14:47:34.300, Go's Apply began at 14:47:35.063 and saved v3 at 14:47:49 over the approval. The
 * step read the project after the approval, so "approved since the step began" saw nothing (L-489).
 */
describe('an approval given after Go chose its move, before the move began (L-489, Larch)', () => {
  const onV6 = { manual_checks: { 'output.approved': true }, manual_check_versions: { 'output.approved': 'v6' } };
  it('refuses the save: the approvals compared are the ones the move was chosen against', async () => {
    const { c, saved } = ctx(() => onV6 as unknown as PerformContext['project']);
    const step = { ...c, project: { ...c.project, ...onV6 }, approvalsPlanned: { manual_checks: {}, manual_check_versions: {} } } as PerformContext;
    await expect(performStep(step)).rejects.toBeInstanceOf(ApprovedWhileWorking);
    expect(saved).toHaveLength(0);
  });
  it('without the plan-time read it would have been saved, as on 8 Dec', async () => {
    const { c, saved } = ctx(() => onV6 as unknown as PerformContext['project']);
    await performStep({ ...c, project: { ...c.project, ...onV6 } } as PerformContext);
    expect(saved).toHaveLength(1);
  });
});
