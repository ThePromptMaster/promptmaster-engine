import { beforeEach, describe, expect, it, vi } from 'vitest';

const appendWorkflowEvent = vi.fn(async () => undefined);
const commitOutlineVersion = vi.fn(async () => ({ id: 'plan2', version_number: 2, artifact_id: 'a1', content: '' }));
const derived = vi.fn();
const sectionsToRepair = vi.fn();
const getArtifact = vi.fn(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: [] as unknown[] } }));
vi.mock('@/lib/api/client', () => ({ api: { agentSectionsToRepair: (...a: unknown[]) => sectionsToRepair(...a) } }));
vi.mock('@/lib/supabase/workflow', () => ({ appendWorkflowEvent: (...a: unknown[]) => appendWorkflowEvent(...(a as [])), listWorkflowEvents: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/outline', async (importActual) => ({ ...(await importActual<object>()), commitOutlineVersion: (...a: unknown[]) => commitOutlineVersion(...(a as [])) }));
vi.mock('@/lib/supabase/versions', async (importActual) => ({ ...(await importActual<object>()), getArtifact: (...a: unknown[]) => getArtifact(...(a as [])) }));
vi.mock('@/lib/supabase/jobs', async (importActual) => ({ ...(await importActual<object>()), listProjectJobs: vi.fn(async () => []) }));
vi.mock('@/lib/workflow/derived-outline', async (importActual) => ({ ...(await importActual<object>()), deriveOutlineItems: (...a: unknown[]) => derived(...a) }));

import { numberedHeadingsQuoted, performStep, rewroteNothing, type PerformContext } from './perform';
import { RESEARCH_V1 } from '@/lib/workflow';
import { serializeOutlineDocument } from '@/lib/outline/model';
import type { OutlineSection } from '@/types';

const plan = (items: { id: string; title: string; abstract: string }[]) => serializeOutlineDocument({ schema: 1, items: items.map((i) => ({ ...i, notes: '' })), orphans: [], forked_from_version_id: null } as never);

function ctx(head: string, reason = 'Validation was changed (now v5) after this stage used it.') {
  return {
    project: { id: 'p', user_id: 'u', objective: 'Queue threshold', facts: [], data_files: [], sources: [], routine_decisions: 'handle', mode: 'analyst' },
    template: RESEARCH_V1,
    state: { current_stage_id: 'generality', stages: { drafting: { status: 'stale', stale: { reason, since: '2026-12-09T11:54:09Z', was: 'in_progress' } } } },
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
  sectionsToRepair.mockReset();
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

  it('says so before choosing any section, whatever the model would pick (12 Dec production pass on a Book)', async () => {
    const at = '2026-12-09T11:40:00Z';
    getArtifact.mockImplementation(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: outline.map((s) => ({ ...s, generated_at: at })) } }));
    sectionsToRepair.mockResolvedValue({ section_ids: ['s1', 's2'], checked: false });
    const reason = 'The drafted chapter has numbered section headings such as "## 1. The night watch", and the new requirement says the headings must carry no numbers.';
    const out = await performStep(ctx(plan([{ id: 's1', title: 'The night watch', abstract: '' }]), reason));
    expect(out.status).toBe('failed');
    expect(out.output).toContain('The saved text of Drafting still has "## 1. The night watch"');
    expect(out.output).toContain('PromptMaster numbers the section headings itself when it joins the sections');
    expect(out.output).toContain('Nothing was rewritten');
    expect(out.output).not.toContain('was repaired');
    expect(sectionsToRepair).not.toHaveBeenCalled();
  });

  it('reads a bare number quoted about the headings as the heading it numbers (12 Dec production pass)', () => {
    const why = 'Revision produced the current text with its section headings, which must now read without the "1.", "2.", "3." numbering.';
    expect(numberedHeadingsQuoted(why, outline)).toEqual(['## 1. The night watch', '## 2. The gallery label']);
    // Not about the headings, or a number the joined text has no heading for: nothing.
    expect(numberedHeadingsQuoted('Step "1." is missing from the list.', outline)).toEqual([]);
    expect(numberedHeadingsQuoted('the heading "7." is wrong', outline)).toEqual([]);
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

  it('a reason no rewrite can meet is said, not closed as written after the change (12 Dec production pass)', async () => {
    getArtifact.mockImplementation(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: [{ ...written('s1', '2026-12-09T12:03:51Z'), title: 'The night watch' }] } }));
    const reason = 'The revised text keeps the numbered section headings such as "## 1. The night watch", which the new requirement forbids.';
    const out = await performStep(ctx(plan([{ id: 's1', title: 'The night watch', abstract: '' }]), reason));
    expect(out.status).toBe('failed');
    expect(out.output).toContain('The saved text of Drafting still has "## 1. The night watch"');
    expect(out.output).not.toContain('was written after the change');
    expect(out.changes).not.toMatchObject({ rewritten_after: true });
  });

  it('one section from before the change is not closed this way', async () => {
    getArtifact.mockImplementation(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: [written('introduction', '2026-12-09T11:40:00Z'), written('results', '2026-12-09T12:04:56Z')] } }));
    const out = await performStep(ctx(plan([{ id: 'introduction', title: 'Introduction', abstract: '' }])));
    expect(out.output).not.toContain('was written after the change');
  });
});

describe('a pass whose sections all came back the same says so (12 Dec production pass on a Book)', () => {
  const now = (content: Record<string, string>) => getArtifact.mockImplementation(async () => ({ id: 'a1', stage_id: 'drafting', long_form: { outline: Object.entries(content).map(([id, c]) => ({ id, title: id, content: c })) } }));
  const before = new Map([['s1', 'The lamp burned low.'], ['s2', 'Brass, 1891.']]);

  it('every rewritten section word for word the same: nothing changed', async () => {
    now({ s1: 'The lamp burned low.\n', s2: 'Brass, 1891.' });
    expect(await rewroteNothing('a1', before, ['s1', 's2'])).toBe(true);
  });

  it('one section changed, or a section not read before: a rewrite', async () => {
    now({ s1: 'The lamp burned low.', s2: 'Brass, 1892.' });
    expect(await rewroteNothing('a1', before, ['s1', 's2'])).toBe(false);
    now({ s1: 'The lamp burned low.', s3: 'New.' });
    expect(await rewroteNothing('a1', before, ['s1', 's3'])).toBe(false);
    expect(await rewroteNothing('a1', before, [])).toBe(false);
  });
});
