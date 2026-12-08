/**
 * L-483, the client's 6 Dec email on changes: "show me what this affects before anything applies, let me choose
 * what to update, and say what I left as it is". His starting case: one changed fact, three drafts that state it,
 * one record it leaves usable, and one approval.
 */
import { describe, expect, it } from 'vitest';

import { stagesUsingFacts } from './fact-dependencies';
import { shownQuote, changeImpact, leftAsTheyAre, quotedSentence, withLeftAsIs, wouldRead, type ImpactEntry } from './change-impact';
import { latestUpdate } from './latest-update';
import type { WorkflowEvent, WorkflowState, WorkflowTemplate } from './types';
import type { StageArtifactBundle } from './digest';
import type { Project } from '@/types/project';

const OLD = 'The Willow Room opens to the public at 9:00 a.m. on Saturday.';
const NEW = 'The Willow Room opens to the public at 11:45 a.m. on Saturday.';

const stage = (id: string, label: string, approval?: string) => ({
  id, label, renderer: 'prose',
  exit_criteria: approval ? [{ id: `${id}.approved`, label: approval, check: 'manual' }] : [],
});
const template = {
  stages: [
    stage('setup_plan', 'Setup plan'),
    stage('staff_briefing', 'Staff briefing'),
    stage('draft_notice', 'Draft notice', 'I approve this notice for the door'),
    stage('stock_checklist', 'Stock checklist'),
    stage('final_handoff', 'Final handoff'),
  ],
} as unknown as WorkflowTemplate;

const v = (id: string, n: number, content: string) => ({ id, version_number: n, content, created_at: `2026-12-08T0${n}:00:00Z` });
const raw = {
  setup_plan: { versions: [v('sp1', 1, 'Tables go up at 7:30 a.m. The Willow Room opens to the public at 9:00 a.m. on Saturday.')] },
  staff_briefing: { versions: [v('sb1', 1, 'Briefing.'), v('sb2', 2, 'Everyone is on the floor by 8:45 a.m.; the public arrives at 9:00 a.m.')] },
  draft_notice: { versions: [v('dn3', 3, 'Notice: the Willow Room opens at 9:00 a.m. this Saturday.')] },
  stock_checklist: { versions: [v('sc1', 1, 'Forty chairs, six tables, two urns.')] },
  final_handoff: { versions: [] as ReturnType<typeof v>[] },
};
const bundles = raw as unknown as Record<string, StageArtifactBundle>;
const asBundles = (b: unknown) => b as Record<string, StageArtifactBundle>;
const done = { status: 'complete' as const };
const state = { stages: { setup_plan: done, staff_briefing: done, draft_notice: done, stock_checklist: done, final_handoff: { status: 'in_progress' } } } as unknown as WorkflowState;
const project = { manual_checks: { 'draft_notice.approved': true }, manual_check_versions: { 'draft_notice.approved': 'dn3' } } as unknown as Project;

/** What the page records when the fact changes with "Show what this affects first". */
function offered(): ImpactEntry[] {
  const found = stagesUsingFacts([OLD], ['setup_plan', 'staff_briefing', 'draft_notice', 'stock_checklist'].map((id) => ({
    stage_id: id, label: id, text: raw[id as keyof typeof raw].versions.at(-1)!.content,
  })));
  return found.map((a) => {
    const head = raw[a.stage_id as keyof typeof raw].versions.at(-1)!;
    return { ...a, how: 'quotes' as const, version_id: head.id, version_number: head.version_number };
  });
}

describe('what the change affects, before anything applies', () => {
  it('the three drafts that state 9:00, each with its sentence and how it would read; the checklist stays usable; the notice approval would reopen', () => {
    const entries = offered();
    expect(entries.map((e) => e.stage_id)).toEqual(['setup_plan', 'staff_briefing', 'draft_notice']);
    const shared = { draft_notice: [{ recordId: 'r', stageId: 'draft_notice', versionId: 'dn3', versionNumber: 3, to: 'Front desk', on: '2026-12-08', at: '2026-12-08T04:00:00Z', status: 'recorded' as const }] };
    const impact = changeImpact({ template, state, bundles, project, shared, entries, was: [OLD], now: [NEW] });
    const notice = impact.affected.find((a) => a.stage_id === 'draft_notice')!;
    expect(notice.quote).toBe('Notice: the Willow Room opens at 9:00 a.m. this Saturday.');
    expect(notice.wouldRead).toBe('Notice: the Willow Room opens at 11:45 a.m. this Saturday.');
    expect(notice.approvals).toEqual([{ label: 'I approve this notice for the door', version_number: 3 }]);
    expect(notice.shared).toEqual([{ to: 'Front desk', on: '2026-12-08', versionNumber: 3 }]);
    expect(notice.movedTo).toBeNull();
    // The briefing's approval-free draft: no approval to reopen, nobody has it.
    const briefing = impact.affected.find((a) => a.stage_id === 'staff_briefing')!;
    expect(briefing.approvals).toEqual([]);
    expect(briefing.wouldRead).toContain('the public arrives at 11:45 a.m.');
    expect(impact.usable).toEqual([{ stage_id: 'stock_checklist', label: 'Stock checklist', version_number: 1 }]);
  });

  it('a drafted record still awaiting its approval, which does not state it, is listed as usable too (Phase 7 hand pass)', () => {
    const awaiting = { stages: { ...state.stages, stock_checklist: { status: 'in_progress' } } } as unknown as WorkflowState;
    const impact = changeImpact({ template, state: awaiting, bundles, project, shared: {}, entries: offered(), was: [OLD], now: [NEW] });
    expect(impact.usable).toEqual([{ stage_id: 'stock_checklist', label: 'Stock checklist', version_number: 1 }]);
  });

  it('a stage that changed after the panel was built says so', () => {
    const entries = offered();
    const moved = asBundles({ ...raw, staff_briefing: { versions: [...raw.staff_briefing.versions, v('sb3', 3, 'Rewritten by hand.')] } });
    const impact = changeImpact({ template, state, bundles: moved, project, shared: {}, entries, was: [OLD], now: [NEW] });
    expect(impact.affected.find((a) => a.stage_id === 'staff_briefing')!.movedTo).toBe(3);
    expect(impact.affected.find((a) => a.stage_id === 'setup_plan')!.movedTo).toBeNull();
  });

  it('a value that is not one for one is not rewritten in code', () => {
    expect(wouldRead('Doors open at 9:00 a.m.', 'Open at 9:00 a.m.', 'Open at 11:45 a.m. or 12:00 p.m.')).toBeNull();
    expect(wouldRead('Doors open at noon.', OLD, NEW)).toBeNull();
    expect(quotedSentence('It states "x", which changed: "Doors open at 9:00 a.m."')).toBe('Doors open at 9:00 a.m.');
  });
});

describe('what the user left as it is', () => {
  const offeredAt = '2026-12-08T05:00:00Z';
  const events = (extra: Partial<WorkflowEvent>[] = []) => [
    { type: 'brief_changed', stage_id: 'final_handoff', actor: 'user', created_at: offeredAt, payload: { field: 'facts', affected: [], offered: true, proposed: offered(), before: OLD, after: NEW } },
    {
      type: 'brief_changed', stage_id: 'final_handoff', actor: 'user', created_at: '2026-12-08T05:01:00Z',
      payload: {
        field: 'facts', takes_up: offeredAt, affected: [{ stage_id: 'setup_plan', reason: 'r' }, { stage_id: 'draft_notice', reason: 'r' }],
        not_updated: [{ stage_id: 'staff_briefing', reason: 'r', quote: 'Everyone is on the floor by 8:45 a.m.; the public arrives at 9:00 a.m.', version_id: 'sb2', version_number: 2 }],
        now_facts: [NEW],
      },
    },
    ...extra,
  ] as unknown as WorkflowEvent[];

  it('is said to every request, by name, version and sentence', () => {
    const left = leftAsTheyAre(events(), bundles);
    expect(left.map((l) => l.stage_id)).toEqual(['staff_briefing']);
    const p = withLeftAsIs({ id: 'p' } as unknown as Project, template, bundles, events());
    expect(p.left_as_is).toEqual([{ stage: 'Staff briefing', version: 2, still_says: 'Everyone is on the floor by 8:45 a.m.; the public arrives at 9:00 a.m.', change: NEW, on: '2026-12-08' }]);
  });

  it('ends with a newer version of it, or a later change that names it', () => {
    const newer = asBundles({ ...raw, staff_briefing: { versions: [...raw.staff_briefing.versions, v('sb3', 3, 'Updated.')] } });
    expect(leftAsTheyAre(events(), newer)).toEqual([]);
    const later = events([{ type: 'brief_changed', stage_id: 'final_handoff', created_at: '2026-12-08T06:00:00Z', payload: { affected: [{ stage_id: 'staff_briefing', reason: 'again' }] } } as never]);
    expect(leftAsTheyAre(later, bundles)).toEqual([]);
  });

  it('"Keep on record only" leaves every one of them, and says so', () => {
    const kept = [
      events()[0],
      { type: 'brief_change_dismissed', stage_id: 'final_handoff', created_at: '2026-12-08T05:02:00Z', payload: { change_at: offeredAt, stage_ids: [], not_updated: offered(), now_facts: [NEW] } },
    ] as unknown as WorkflowEvent[];
    expect(leftAsTheyAre(kept, bundles).map((l) => l.stage_id)).toEqual(['setup_plan', 'staff_briefing', 'draft_notice']);
  });

  it('Latest update names it as left by the user, not as redone', () => {
    const update = latestUpdate({ events: events(), state, summary: null, steps: [], tasks: [], onHold: 0 });
    expect(update?.records).toContainEqual({ stageId: 'staff_briefing', state: 'left_as_is', version: 2 });
  });
});

describe('a quote reads as the document does (L-483 hand pass)', () => {
  it('drops the markdown marks and keeps the sentence\'s own full stop', () => {
    expect(shownQuote('The Willow Room reopens this Saturday and opens at **9:00 a.m.** Nothing is sent.')).toBe('The Willow Room reopens this Saturday and opens at 9:00 a.m. Nothing is sent.');
    expect(shownQuote('## Opening\n  at 9:00 a.m.')).toBe('Opening at 9:00 a.m.');
  });
});
