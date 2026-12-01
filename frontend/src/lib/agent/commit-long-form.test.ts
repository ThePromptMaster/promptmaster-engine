import { beforeEach, describe, expect, it, vi } from 'vitest';

const agentCheckCriterion = vi.fn();
const appendWorkflowEvent = vi.fn(async () => undefined);
vi.mock('@/lib/api/client', () => ({ api: { agentCheckCriterion: (...a: unknown[]) => agentCheckCriterion(...a) } }));
vi.mock('@/lib/supabase/workflow', () => ({ appendWorkflowEvent: (...a: unknown[]) => appendWorkflowEvent(...(a as [])), listWorkflowEvents: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/artifacts', async (importActual) => ({ ...(await importActual<object>()), getArtifact: vi.fn(async () => null) }));

import { performStep, type PerformContext } from './perform';
import { BOOK_V1 } from '@/lib/workflow/templates/book.v1';
import type { WorkflowTemplate } from '@/lib/workflow/types';

// The book's chapters stage with a routine approval, as a designed book has it (1 Dec second pass).
const template = {
  ...BOOK_V1,
  stages: BOOK_V1.stages.map((s) =>
    s.id === 'drafting'
      ? { ...s, exit_criteria: [...s.exit_criteria, { id: 'draft.approved', label: 'I approve these three chapters as the draft manuscript', check: 'manual', authority: 'delegable', blocking: true }] }
      : s
  ),
} as unknown as WorkflowTemplate;
const stage = template.stages.find((s) => s.id === 'drafting')!;
const chapter = (id: string, content: string) => ({ id, title: `Chapter ${id}`, abstract: '', status: 'complete', content, revision: 1, finish_reason: null, error: null, generated_at: null });

function ctx(outline: ReturnType<typeof chapter>[]) {
  const committed: unknown[] = [];
  const c = {
    project: { id: 'p', user_id: 'u', objective: 'A short book', facts: [], data_files: [], sources: [], routine_decisions: 'handle' },
    template,
    state: { current_stage_id: 'drafting', stages: { drafting: { status: 'in_progress' } } },
    stage,
    bundles: { drafting: { artifact: { id: 'a1', stage_id: 'drafting', long_form: { outline } }, versions: [] } },
    context: { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: {}, outlineApproved: true, sections: {}, findings: {}, manualChecks: {} },
    run: { id: 'run1', policy: 'autonomous' },
    step: { action_key: 'commit_delegated', params: { criterion_id: 'draft.approved' }, rationale: 'Routine.' },
    digest: { recent_steps: [] },
    afterStageEvent: async () => undefined,
    commitCriterion: async (...a: unknown[]) => { committed.push(a); },
    signal: new AbortController().signal,
  } as unknown as PerformContext;
  return { c, committed };
}

beforeEach(() => {
  agentCheckCriterion.mockReset();
  agentCheckCriterion.mockResolvedValue({ met: true, reason: 'All three chapters are written.' });
});

describe('a routine approval on a chapters stage is checked against its chapters (1 Dec second pass, a book retest)', () => {
  it('reads the manuscript, not a saved version, and commits', async () => {
    const { c, committed } = ctx([chapter('1', "Pebble's job is to watch the boats."), chapter('2', 'The fog rolls in.'), chapter('3', 'Home again.')]);
    const out = await performStep(c);
    expect(out.status).toBe('succeeded');
    expect(agentCheckCriterion.mock.calls[0][0].content).toContain('The fog rolls in.');
    expect(out.output).toContain('checked against the chapters as written');
    expect(committed).toEqual([['drafting', 'draft.approved', undefined]]);
  });

  it('with no chapter written, there is still nothing to check', async () => {
    const { c } = ctx([chapter('1', '')]);
    const out = await performStep(c);
    expect(out.status).toBe('failed');
    expect(out.output).toMatch(/There is nothing on Drafting to check/);
  });
});
