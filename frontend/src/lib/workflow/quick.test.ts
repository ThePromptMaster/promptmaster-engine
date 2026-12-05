import { describe, expect, it } from 'vitest';

import { ASSESSMENT_V1, BOOK_V1, EXPLORATION_V1, QUICK_V1, RESEARCH_V1, SINGLE_OUTPUT_V1, liveEvents, projectState } from './index';
import { carriedCopies, carriedShares, carryTarget, isQuickAnswer, preparedKey, switchBrief, withoutReplaced } from './quick';
import { sentencesStatingReplaced } from './fact-dependencies';
import type { WorkflowEvent } from './types';

const ev = (type: WorkflowEvent['type'], stage_id: string, to_stage_id?: string): WorkflowEvent => ({
  type, stage_id, to_stage_id, actor: 'user', created_at: '2026-10-27T10:00:00Z',
});

describe('Quick answer, then the full process (Sean, 26 Oct)', () => {
  it('is one stage the project opens on, finished when it holds an answer', () => {
    expect(QUICK_V1.stages).toHaveLength(1);
    const state = projectState(QUICK_V1, []);
    expect(state.current_stage_id).toBe('answer');
    expect(QUICK_V1.stages[0].exit_criteria.map((c) => c.rule?.type)).toEqual(['field_non_empty', 'artifact_non_empty']);
    expect(isQuickAnswer(QUICK_V1)).toBe(true);
    expect(isQuickAnswer(SINGLE_OUTPUT_V1)).toBe(false);
  });

  it('projects the new workflow from the events after the switch only', () => {
    const before = [ev('project_created', 'answer'), ev('stage_entered', 'answer'), ev('project_finalized', 'answer')];
    const all = [...before, ev('workflow_switched', 'input')];
    expect(liveEvents(all)).toEqual([]);
    // Nothing replayed: the cursor is where the switch pinned it, the old stage and the finish are gone.
    const state = projectState(SINGLE_OUTPUT_V1, all, 'input');
    expect(state.current_stage_id).toBe('input');
    expect(state.stages.answer).toBeUndefined();
    expect(state.project_status).toBeUndefined();
    // And what happens next counts as usual.
    const on = projectState(SINGLE_OUTPUT_V1, [...all, ev('stage_advanced', 'input', 'review')]);
    expect(on.current_stage_id).toBe('review');
    expect(on.stages.input.status).not.toBe('not_started');
  });

  it('leaves a log with no switch as it was', () => {
    const events = [ev('stage_entered', 'input'), ev('stage_advanced', 'input', 'review')];
    expect(liveEvents(events)).toBe(events);
  });

  it('puts the answer on the stage that holds the deliverable, never on a manuscript', () => {
    expect(carryTarget(SINGLE_OUTPUT_V1)?.id).toBe('output');
    expect(carryTarget(BOOK_V1)).toBeNull();
    for (const t of [RESEARCH_V1, EXPLORATION_V1, ASSESSMENT_V1]) {
      const target = carryTarget(t);
      if (target) expect(t.stages.find((s) => s.id === target.id)?.renderer).toBe('prose');
    }
  });

  it('tells the designer what was asked and what was made', () => {
    const brief = switchBrief('A note to the board', 'Dear board, …');
    expect(brief).toContain('A note to the board');
    expect(brief).toContain('A first draft of the whole piece already exists. Build on it:');
    expect(brief).not.toContain('only its opening fits here');
    expect(switchBrief('Just this', '  ')).toBe('Just this');
  });

  it('says a long draft is finished when only its opening is shown (12 Nov)', () => {
    const long = `${'A day of the plan. '.repeat(400)}THE END.`;
    const brief = switchBrief('An onboarding plan', long);
    expect(brief).toContain('it is finished; only its opening fits here');
    expect(brief).toContain('It is complete, not cut off: nothing has to be continued or supplied.');
    expect(brief).not.toContain('THE END.');
  });
});

describe('the quick answer keeps its history in the full process (28 Nov, Juniper; L-356)', () => {
  const versions = [
    { id: 'q2', version_number: 2, content: '# Shipping Schedule — v2\n\nPickup Monday 11 a.m. at Dock 4.', created_at: '2026-11-28T16:53:56Z', change_summary: 'Pickup moved to Monday.' },
    { id: 'q1', version_number: 1, content: '# Shipping Schedule — v1\n\nPickup Friday 9 a.m. at Dock 2.', created_at: '2026-11-28T16:53:03Z', change_summary: null },
  ];

  it('every version is carried, oldest first, the head last', () => {
    const copies = carriedCopies(versions as never);
    expect(copies.map((c) => c.from)).toEqual(['q1', 'q2']);
    expect(copies[0].content).toContain('Friday 9 a.m.');
    expect(copies[1].content).toContain('Monday 11 a.m.');
    expect(copies[0].change_summary).toBe('Your quick answer v1, saved 28 Nov 16:53 UTC, carried into the full process.');
    expect(copies[1].change_summary).toContain('Pickup moved to Monday.');
  });

  it('an empty version is not carried', () => {
    expect(carriedCopies([{ ...versions[1], content: '  ' }] as never)).toEqual([]);
  });

  it("who received a version is recorded again on that version's copy", () => {
    const shared: WorkflowEvent = {
      type: 'version_shared', stage_id: 'answer', actor: 'user', created_at: '2026-11-28T16:54:00Z',
      payload: { record_id: 'r1', version_id: 'q1', version_number: 1, to: 'Operations lead', on: '2026-11-28' },
    };
    const copies = new Map([['q1', { id: 'n1', version_number: 1 }], ['q2', { id: 'n2', version_number: 2 }]]);
    const out = carriedShares([shared], 'answer', 'final_records', copies);
    expect(out).toHaveLength(1);
    expect(out[0].stage_id).toBe('final_records');
    expect(out[0].payload).toMatchObject({ record_id: 'r1', version_id: 'n1', version_number: 1, to: 'Operations lead', on: '2026-11-28', carried_from: 'q1' });
    // A record taken back is not carried.
    const undone: WorkflowEvent = { ...shared, created_at: '2026-11-28T16:54:30Z', payload: { undoes: 'r1', version_id: 'q1' } };
    expect(carriedShares([shared, undone], 'answer', 'final_records', copies)).toEqual([]);
  });
});

// 4 Dec, L-430, a client's Granite Quay: delivery moved from Thursday December 10 to Friday December 11
// before "Take this into the full process"; the constraints and stage instructions it saved said Thursday.
describe('the full process is prepared from the brief as it stands (L-430, Granite Quay)', () => {
  const fact = 'Delivery has moved to Friday, December 11, 2026, replacing the original delivery date of Thursday, December 10, 2026.';
  const constraints = 'Delivery is Thursday December 10, 2026; installation is exactly the next calendar day after delivery. Four technicians for six hours each. Materials cost a fixed $600. Total budget cap $1,750.';
  it('the designer and the setup are told the facts, as outranking the ask and the draft', () => {
    const brief = switchBrief('Granite Quay installation plan. Delivery is Thursday December 10, 2026.', 'A draft.', 8_000, `- ${fact}`);
    expect(brief).toContain('replaces anything above or in the draft that disagrees');
    expect(brief).toContain(fact);
    expect(brief.indexOf(fact)).toBeLessThan(brief.indexOf('A draft.'));
  });
  it('a change to the objective, the answer or the facts prepares it again', () => {
    const before = preparedKey('Delivery is Thursday.', 'A draft.', '');
    expect(preparedKey('Delivery is Thursday.', 'A draft.', `- ${fact}`)).not.toBe(before);
    expect(preparedKey('Delivery is Friday.', 'A draft.', '')).not.toBe(before);
    expect(preparedKey('Delivery is Thursday.', 'A draft.', '')).toBe(before);
  });
  it('a constraint still stating the replaced date is left out; the rest stands', () => {
    const stale = sentencesStatingReplaced([fact], constraints);
    expect(stale.length).toBeGreaterThan(0);
    expect(stale.join(' ')).toContain('Thursday December 10');
    const kept = withoutReplaced(constraints, stale.map((sentence) => ({ sentence })));
    expect(kept).not.toContain('Thursday');
    expect(kept).toContain('Four technicians for six hours each.');
    expect(kept).toContain('Total budget cap $1,750.');
    expect(withoutReplaced('Delivery is Friday December 11, 2026.', sentencesStatingReplaced([fact], 'Delivery is Friday December 11, 2026.').map((sentence) => ({ sentence })))).toBe('Delivery is Friday December 11, 2026.');
  });
});
