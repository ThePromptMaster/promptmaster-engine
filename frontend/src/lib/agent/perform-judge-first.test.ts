import { beforeEach, describe, expect, it, vi } from 'vitest';

const agentAssessObjective = vi.fn();
const agentCheckDeliverable = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: {
    agentAssessObjective: (...a: unknown[]) => agentAssessObjective(...a),
    agentCheckDeliverable: (...a: unknown[]) => agentCheckDeliverable(...a),
  },
}));
vi.mock('@/lib/supabase/workflow', () => ({ appendWorkflowEvent: vi.fn(async () => undefined), listWorkflowEvents: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/sources', () => ({ saveSources: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/versions', () => ({
  getInputsUsed: vi.fn(async () => null),
  folderKeysOf: vi.fn(async () => new Map()),
  getArtifact: vi.fn(async () => null),
  listVersions: vi.fn(async () => []),
  listArtifacts: vi.fn(async () => []),
}));

import { performStep, type PerformContext } from './perform';
import { SINGLE_OUTPUT_V1 } from '@/lib/workflow/templates/single-output.v1';

/**
 * A client's Birch Hall (8 Dec, dba6f5e8): Single output, Final review marked complete with "I accept this output as
 * finished" (reserved, not blocking) still to give. Go asked for it before judging the objective; the user approved;
 * the objective check after it found the work not met, Go revised the approved version and asked again (L-489).
 * Judged first, a met verdict asks the approval once, on Final review's current version.
 */
const OUTPUT = 'Birch Hall has 8 spare badges.';
const v = (id: string, n: number, content: string) => ({ id, version_number: n, content, source_operation: 'agent_draft', created_at: '2026-12-08T16:36:45Z' });
const summary = SINGLE_OUTPUT_V1.stages.find((s) => s.id === 'summary')!;

function ctx(accepted: boolean): PerformContext {
  return {
    project: {
      id: 'p', user_id: 'u', objective: `Fictional QA fixture: Birch Hall Badge Note. The final deliverable is exactly one line: ${OUTPUT}`, facts: [], data_files: [], sources: [], web_access: 'off',
      routine_decisions: 'handle', manual_checks: accepted ? { 'summary.accepted': true } : {}, manual_check_versions: accepted ? { 'summary.accepted': 'summary-v1' } : {},
    },
    template: SINGLE_OUTPUT_V1,
    state: {
      current_stage_id: 'summary',
      stages: { input: { status: 'complete' }, review: { status: 'complete' }, output: { status: 'complete' }, realign: { status: 'skipped' }, summary: { status: 'complete' } },
    },
    stage: summary,
    bundles: {
      input: { artifact: null, versions: [v('input-v1', 1, 'Objective: one line.')] },
      review: { artifact: null, versions: [v('review-v1', 1, 'The prompt asks for the line exactly.')] },
      output: { artifact: null, versions: [v('output-v1', 1, OUTPUT)] },
      summary: { artifact: null, versions: [v('summary-v1', 1, 'Final review: the note matches the line.')] },
    },
    context: {
      fields: {}, itemCounts: {}, itemsMissingStatus: {}, outlineApproved: true, sections: {}, findings: {}, measured: {},
      artifactNonEmpty: { input: true, review: true, output: true, summary: true },
      manualChecks: { 'input.ready': true, 'review.checked': true, ...(accepted ? { 'summary.accepted': true } : {}) },
    },
    approvedOutline: [],
    run: { id: 'run1', policy: 'autonomous' },
    step: { action_key: 'declare_objective_complete', params: {}, rationale: 'Only your approval of Final review is left.' },
    digest: { recent_steps: [] },
    approvedByUser: false,
    deliverableDone: true,
    afterStageEvent: async () => undefined,
    loadEvents: async () => [],
    signal: new AbortController().signal,
  } as unknown as PerformContext;
}

beforeEach(() => {
  agentAssessObjective.mockReset();
  agentCheckDeliverable.mockReset();
  agentCheckDeliverable.mockResolvedValue({ findings: [], contradictions: [] });
  agentAssessObjective.mockResolvedValue({ outcome: 'met', reason: 'The line is exact.', basis_quote: OUTPUT, blockers: [], performed: [], proposed_next: [], criteria: [], model_used: 'm' });
});

/** The same Final review with its acceptance made blocking, as a designed workflow's sign-off is. */
function blocking(c: PerformContext): PerformContext {
  const stages = SINGLE_OUTPUT_V1.stages.map((st) => st.id !== 'summary' ? st : { ...st, exit_criteria: st.exit_criteria.map((cr) => ({ ...cr, blocking: true })) });
  const template = { ...SINGLE_OUTPUT_V1, stages };
  return { ...c, template, stage: stages.find((st) => st.id === 'summary')! } as unknown as PerformContext;
}

describe('the last approval is asked once the objective is judged (L-489, Birch Hall)', () => {
  it('met, with a blocking sign-off left: the approval is asked with the verdict, on Final review\'s current version', async () => {
    const out = await performStep(blocking(ctx(false)));
    expect(agentAssessObjective).toHaveBeenCalledTimes(1);
    expect(out.stop).toMatchObject({ status: 'awaiting_decision' });
    expect(out.stop?.reason).toContain('The objective is met on');
    expect(out.stop?.reason).toContain('Your approval is left: "I accept this output as finished".');
    expect(out.needs).toMatchObject({ kind: 'tick_criterion', stageId: 'summary', criterionId: 'summary.accepted', checkedVersionId: 'summary-v1' });
  });
  // Main's E2E, 9 Dec (acceptance-changed-requirement, objective-pause): Single output's "I accept this output as
  // finished" is optional (not blocking), and a met objective finishes the run, as agreed on 11 Oct ("it stopped
  // twice to ask whether to carry on"). The tick stays there for the user; Go does not stop for it.
  it('met, with only an optional acceptance left: the run finishes, once judged, and asks nothing', async () => {
    const out = await performStep(ctx(false));
    expect(agentAssessObjective).toHaveBeenCalledTimes(1);
    expect(out.stop).toMatchObject({ status: 'completed' });
    expect(out.needs).toBeUndefined();
  });
  it('once given, the run finishes on the same verdict', async () => {
    const out = await performStep(ctx(true));
    expect(out.stop).toMatchObject({ status: 'completed' });
  });
  it('approved on an earlier version (9 Dec hand pass, a Larch rebuild): judged on this one first, then asked of it', async () => {
    const c = blocking(ctx(true));
    const two = { ...c, project: { ...c.project, manual_check_versions: { 'summary.accepted': 'summary-v1' } },
      bundles: { ...c.bundles, summary: { artifact: null, versions: [v('summary-v1', 1, 'Final review: the note matches.'), v('summary-v2', 2, 'Final review: the note matches the line.')] } },
      context: { ...c.context, manualChecks: { 'input.ready': true, 'review.checked': true } } } as unknown as PerformContext;
    const out = await performStep(two);
    expect(agentAssessObjective).toHaveBeenCalledTimes(1);
    expect(out.needs).toMatchObject({ kind: 'tick_criterion', criterionId: 'summary.accepted', checkedVersionId: 'summary-v2' });
  });
  it('not met: nothing is asked of the approval', async () => {
    agentAssessObjective.mockResolvedValue({ outcome: 'not_met', reason: 'Not met: the line has a typo.', basis_quote: '', blockers: [], performed: [], proposed_next: [], criteria: [], model_used: 'm' });
    const out = await performStep(ctx(false));
    expect(out.needs?.kind).not.toBe('tick_criterion');
  });
});
