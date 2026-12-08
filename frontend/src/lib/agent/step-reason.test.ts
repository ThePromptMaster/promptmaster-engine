import { describe, expect, it, vi } from 'vitest';

const appended: { type: string; reason?: string }[] = [];
vi.mock('@/lib/api/client', () => ({ api: {} }));
vi.mock('@/lib/supabase/workflow', () => ({
  appendWorkflowEvent: vi.fn(async (_p: string, _u: string, e: { type: string; reason?: string }) => { appended.push(e); }),
  listWorkflowEvents: vi.fn(async () => []),
}));

import { attributedRationale } from './step-reason';
import { performStep, type PerformContext } from './perform';

// Revision, as the designed workflow on production defines it (ce6352bc), and the run's own events.
const revision = {
  exit_criteria: [
    { id: 'revision.approved', label: 'I confirm the revision applies the findings I accepted and cuts nothing I did not agree to cut', check: 'manual' as const },
  ],
};
const V4 = '885e76d8-0fd3-497f-96e7-1c81397d6f39';
const V5 = '2d608e0f-b247-494f-968d-d8cf1aee5694';
const SAID = 'You have confirmed the current revision. It applies the findings you accepted, resolves the theme sentence with Option A as you chose, keeps every other sentence of yours, and lands at about 249 words, so nothing on this stage needs another pass.';
const goCommitted = { type: 'criterion_committed', actor: 'system', payload: { criterion_id: 'revision.approved', evidence_version_id: V5, policy: 'routine_decisions', reconfirmed: true } };

describe('Go never says the user confirmed a stage the record shows Go confirmed (8 Dec hand pass)', () => {
  it('names Go and the version, and keeps the rest of the reason', () => {
    expect(attributedRationale(SAID, revision, [goCommitted], V5, 5)).toBe(
      'Go confirmed “I confirm the revision applies the findings I accepted and cuts nothing I did not agree to cut” on v5 itself, under “Handle them for me”. It applies the findings you accepted, resolves the theme sentence with Option A as you chose, keeps every other sentence of yours, and lands at about 249 words, so nothing on this stage needs another pass.'
    );
  });

  it('leaves the reason as it is when the user approved this version', () => {
    const user = { type: 'approval_given', actor: 'user', payload: { criterion_id: 'revision.approved', version_id: V5 } };
    expect(attributedRationale(SAID, revision, [goCommitted, user], V5, 5)).toBe(SAID);
  });

  it("an approval the user gave on an earlier version is not this one's", () => {
    const earlier = { type: 'approval_given', actor: 'user', payload: { criterion_id: 'revision.approved', version_id: V4 } };
    expect(attributedRationale(SAID, revision, [earlier], V5, 5)).toBe('It applies the findings you accepted, resolves the theme sentence with Option A as you chose, keeps every other sentence of yours, and lands at about 249 words, so nothing on this stage needs another pass.');
  });

  it('a reason that claims nothing of the user is unchanged', () => {
    const plain = 'Every requirement of this stage is met on v5.';
    expect(attributedRationale(plain, revision, [], V5, 5)).toBe(plain);
  });
});

describe('the event Go writes when it moves on from the stage', () => {
  it('carries the corrected reason', async () => {
    const stage = { id: 'revision', label: 'Revision', renderer: 'prose', required: true, exit_criteria: revision.exit_criteria, transitions: { default_next: 'final_review' } };
    const template = { key: 'custom_t', version: 1, stages: [stage, { id: 'final_review', label: 'Final review', renderer: 'prose', required: true, exit_criteria: [], transitions: {} }] };
    const c = {
      project: { id: 'p', user_id: 'u', objective: 'A finished story', data_files: [], sources: [], facts: [], manual_checks: { 'revision.approved': true }, manual_check_versions: { 'revision.approved': V5 }, routine_decisions: 'handle' },
      template,
      state: { current_stage_id: 'revision', stages: { revision: { status: 'in_progress' } } },
      stage,
      bundles: { revision: { artifact: { id: 'a' }, versions: [{ id: V5, version_number: 5, content: 'The Last Ferry', finish_reason: 'stop', created_at: '2026-12-08T22:18:48Z' }] } },
      context: { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: { revision: true }, outlineApproved: false, sections: {}, findings: {}, manualChecks: { 'revision.approved': true } },
      approvedOutline: [],
      run: { id: 'run1', policy: 'autonomous' },
      step: { action_key: 'advance_stage', params: {}, rationale: SAID },
      digest: { recent_steps: [] },
      approvedByUser: false,
      deliverableDone: false,
      appendStageVersion: vi.fn(),
      afterStageEvent: async () => undefined,
      loadEvents: async () => [goCommitted],
    } as unknown as PerformContext;
    await performStep(c);
    const marked = appended.find((e) => e.type === 'stage_marked_complete' || e.type === 'stage_advanced');
    expect(marked?.reason).toMatch(/^Go confirmed “I confirm the revision applies .*” on v5 itself, under “Handle them for me”\. It applies the findings you accepted/);
    expect(marked?.reason).not.toMatch(/You have confirmed/);
  });
});
