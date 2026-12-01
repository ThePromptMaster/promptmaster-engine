import { beforeEach, describe, expect, it, vi } from 'vitest';

const generateStageArtifact = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: {
    generateStageArtifact: (...a: unknown[]) => generateStageArtifact(...a),
    continueDocument: vi.fn(),
    applyRecommendations: vi.fn(),
    dependentClaims: async () => ({ claims: [] }),
    checkNewClaims: async () => ({ claims: [] }),
  },
}));
vi.mock('@/lib/supabase/workflow', () => ({ appendWorkflowEvent: vi.fn(async () => undefined), listWorkflowEvents: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/sources', () => ({ saveSources: vi.fn(async () => []) }));

import { performStep, type PerformContext } from './perform';
import { SINGLE_OUTPUT_V1 } from '@/lib/workflow/templates/single-output.v1';

const stage = SINGLE_OUTPUT_V1.stages.find((s) => s.id === 'output')!;
const RESTORED = '# Memo\n\nEBITDA is $4m. The multiple is 4.0x and the price cap is $18m.\n';
const REPAIRED = '# Memo\n\nEBITDA is $3.8m. The multiple is about 4.21x and the price cap is $17.1m.\n';

function ctx(conflictAnswer?: string) {
  const saved: { content: string }[] = [];
  const c = {
    project: {
      id: 'p', user_id: 'u', objective: 'A valuation memo', data_files: [], sources: [], web_access: 'off',
      facts: [{ id: 'f1', statement: 'EBITDA is $3.8m, superseding $4m.', kind: 'fact', created_at: '2026-11-30T00:00:00Z', retired_at: null, supersedes: null }],
    },
    template: SINGLE_OUTPUT_V1,
    state: { current_stage_id: 'summary', stages: { output: { status: 'stale', stale: { reason: 'EBITDA changed to $3.8m.' } } } },
    stage,
    bundles: { output: { artifact: null, versions: [{ id: 'v10', version_number: 10, content: RESTORED, finish_reason: null, source_operation: 'restore', created_at: '2026-12-01T00:00:00Z' }] } },
    context: { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: { output: true }, outlineApproved: false, sections: {}, findings: {}, manualChecks: {} },
    approvedOutline: [],
    run: { id: 'run1', policy: 'autonomous' },
    step: { action_key: 'recheck_stage', params: { stage_id: 'output' }, rationale: 'Reopened.' },
    digest: { recent_steps: [] },
    approvedByUser: false,
    deliverableDone: false,
    afterStageEvent: async () => undefined,
    loadEvents: async () => [],
    appendStageVersion: async (_id: string, _label: string, v: { content: string }) => {
      saved.push(v);
      return { id: `v${10 + saved.length}` };
    },
    signal: new AbortController().signal,
    ...(conflictAnswer ? { conflictAnswer } : {}),
  } as unknown as PerformContext;
  return { c, saved };
}

beforeEach(() => {
  generateStageArtifact.mockReset();
  generateStageArtifact.mockImplementation(async () => ({ content: REPAIRED, items: [], finish_reason: 'stop', model_used: 'm' }));
});

describe('a restored version the facts disagree with is asked about once (1 Dec second pass, Copper Fern)', () => {
  it('the recheck asks which is right, marked as a question whose answer the next repair takes', async () => {
    const { c, saved } = ctx();
    const out = await performStep(c);
    expect(out.status).toBe('blocked');
    expect(out.output).toMatch(/differs from the accepted facts/);
    expect(out.params?.conflict_question).toBe(true);
    expect(saved).toHaveLength(0);
  });

  it('with the answer given, the repair goes ahead and carries the answer', async () => {
    const { c, saved } = ctx('The facts are right: EBITDA is $3.8m.');
    const out = await performStep(c);
    expect(out.status).not.toBe('blocked');
    expect(saved).toHaveLength(1);
    expect(generateStageArtifact.mock.calls[0][0].instruction).toContain('answered: "The facts are right: EBITDA is $3.8m."');
  });
});
