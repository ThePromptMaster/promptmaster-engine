import { beforeEach, describe, expect, it, vi } from 'vitest';

const appendWorkflowEvent = vi.fn(async () => undefined);
const commitOutlineVersion = vi.fn(async () => ({ id: 'plan2', version_number: 2, artifact_id: 'a1', content: '' }));
const derived = vi.fn();
const getArtifact = vi.fn(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: [] as unknown[] } }));
vi.mock('@/lib/api/client', () => ({ api: {} }));
vi.mock('@/lib/supabase/workflow', () => ({ appendWorkflowEvent: (...a: unknown[]) => appendWorkflowEvent(...(a as [])), listWorkflowEvents: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/outline', async (importActual) => ({ ...(await importActual<object>()), commitOutlineVersion: (...a: unknown[]) => commitOutlineVersion(...(a as [])) }));
vi.mock('@/lib/supabase/versions', async (importActual) => ({ ...(await importActual<object>()), getArtifact: (...a: unknown[]) => getArtifact(...(a as [])) }));
vi.mock('@/lib/supabase/jobs', async (importActual) => ({ ...(await importActual<object>()), listProjectJobs: vi.fn(async () => []) }));
vi.mock('@/lib/workflow/derived-outline', async (importActual) => ({ ...(await importActual<object>()), deriveOutlineItems: (...a: unknown[]) => derived(...a) }));

import { numberedHeadingsQuoted, performStep, type PerformContext } from './perform';
import { RESEARCH_V1 } from '@/lib/workflow';
import { serializeOutlineDocument } from '@/lib/outline/model';
import type { OutlineSection } from '@/types';

const plan = (items: { id: string; title: string; abstract: string }[]) => serializeOutlineDocument({ schema: 1, items: items.map((i) => ({ ...i, notes: '' })), orphans: [], forked_from_version_id: null } as never);

function ctx(head: string) {
  return {
    project: { id: 'p', user_id: 'u', objective: 'Queue threshold', facts: [], data_files: [], sources: [], routine_decisions: 'handle', mode: 'analyst' },
    template: RESEARCH_V1,
    state: { current_stage_id: 'generality', stages: { drafting: { status: 'stale', stale: { reason: 'Validation was changed (now v5) after this stage used it.', since: '2026-12-09T11:54:09Z', was: 'in_progress' } } } },
    stage: RESEARCH_V1.stages.find((s) => s.id === 'generality'),
    bundles: { drafting: { artifact: { id: 'a1', stage_id: 'drafting', kind: 'outline', long_form: { outline: [] } }, versions: [{ id: 'plan1', version_number: 1, content: head, created_at: '2026-12-09T11:38:00Z' }] } },
    context: { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: {}, outlineApproved: false, sections: {}, findings: {}, manualChecks: {} },
    run: { id: 'run1', policy: 'autonomous' },
    step: { action_key: 'recheck_stage', params: { stage_id: 'drafting', stale_since: '2026-12-09T11:54:09Z' }, rationale: 'Drafting was reopened.' },
    digest: { recent_steps: [] },
    afterStageEvent: async () => undefined,
    refresh: async () => undefined,
    appendStageVersion: async () => undefined,
    signal: new AbortController().signal,
  } as unknown as PerformContext;
}

beforeEach(() => {
  getArtifact.mockImplementation(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: [] } }));
  appendWorkflowEvent.mockClear();
  commitOutlineVersion.mockClear();
  derived.mockReset();
});

describe('a reopened draft with nothing written updates its plan (L-511, the client\'s Aster Queue)', () => {
  const before = [{ id: 'introduction', title: 'Introduction', abstract: 'The question.' }, { id: 'results', title: 'Results', abstract: 'Old validation.' }];

  it('builds the plan again from the stages, saves it, and records the save that answers the reopening', async () => {
    derived.mockReturnValue([{ id: 'introduction', title: 'Introduction', abstract: 'The question.' }, { id: 'results', title: 'Results', abstract: 'Validation v5: recomputed in code.' }]);
    const out = await performStep(ctx(plan(before)));
    expect(out.status).toBe('succeeded');
    expect(out.output).toContain('had nothing written yet, so nothing was rewritten');
    expect(out.output).toContain('saved as version 2');
    expect(commitOutlineVersion).toHaveBeenCalledTimes(1);
    expect((appendWorkflowEvent.mock.calls[0] as unknown[])[2]).toMatchObject({ type: 'stage_version_saved', stage_id: 'drafting', actor: 'system', agent_run_id: 'run1', payload: { version_id: 'plan2', affected: [] } });
  });

  it('saves nothing when the plan already reflects the change, and says so on the record', async () => {
    derived.mockReturnValue(before);
    const out = await performStep(ctx(plan(before)));
    expect(out.status).toBe('succeeded');
    expect(out.output).toContain('already reflects the change, so nothing was rewritten or saved');
    expect(commitOutlineVersion).not.toHaveBeenCalled();
    expect((appendWorkflowEvent.mock.calls[0] as unknown[])[2]).toMatchObject({ type: 'stage_version_saved', payload: { version_id: 'plan1', plan_unchanged: true } });
    expect(((appendWorkflowEvent.mock.calls[0] as unknown[])[2] as { payload: Record<string, unknown> }).payload.version_number).toBeUndefined();
  });

  it('never fails with "no written sections to repair"', async () => {
    derived.mockReturnValue(before);
    const out = await performStep(ctx(plan(before)));
    expect(out.output).not.toContain('no written sections to repair');
  });
});

describe('an "already made" verdict is read against the saved text (L-516, the client\'s Copper Lantern)', () => {
  const section = (id: string, title: string, content: string): OutlineSection => ({ id, title, abstract: '', status: 'complete', content, revision: 1, finish_reason: null, error: null, generated_at: null });
  const outline = [section('s1', 'The night watch', 'The lamp burned low.'), section('s2', 'The gallery label', 'Brass, 1891.')];
  const why = "a review carried forward, as still unmet: \"The section headings '## 1. The night watch' and '## 2. The gallery label' are numbered like chapters. The objective asks for 'one short 180-word fictional chapter'.\"";

  it('finds the numbered headings only in the joined text, where no section rewrite reaches them', () => {
    expect(numberedHeadingsQuoted(why, outline)).toEqual(['## 1. The night watch', '## 2. The gallery label']);
  });

  it('leaves alone a quote of plain wording, old or new, and a numbered line a section holds', () => {
    expect(numberedHeadingsQuoted('the new title "The gallery label" already heads it', outline)).toEqual([]);
    const listed = [section('s1', 'Steps', '1. Light the lamp first.')];
    expect(numberedHeadingsQuoted('it says "1. Light the lamp first."', listed)).toEqual([]);
  });
});

describe('a reopened draft whose every section was written after the change is not rewritten (L-512)', () => {
  const written = (id: string, at: string) => ({ id, title: id, abstract: '', status: 'complete', content: `Text of ${id}.`, revision: 1, finish_reason: 'stop', error: null, generated_at: at });

  it('closes it with nothing rewritten', async () => {
    getArtifact.mockImplementation(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: [written('introduction', '2026-12-09T12:03:51Z'), written('results', '2026-12-09T12:04:56Z')] } }));
    const out = await performStep(ctx(plan([{ id: 'introduction', title: 'Introduction', abstract: '' }])));
    expect(out.status).toBe('succeeded');
    expect(out.output).toContain('Every written section of Drafting (2) was written after the change, so none was written against the old text and nothing was rewritten.');
    expect(out.changes).toMatchObject({ checked_unchanged: true, rewritten_after: true, sections_written: [] });
  });

  it('one section from before the change is not closed this way', async () => {
    getArtifact.mockImplementation(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: [written('introduction', '2026-12-09T11:40:00Z'), written('results', '2026-12-09T12:04:56Z')] } }));
    const out = await performStep(ctx(plan([{ id: 'introduction', title: 'Introduction', abstract: '' }])));
    expect(out.output).not.toContain('was written after the change');
  });
});
