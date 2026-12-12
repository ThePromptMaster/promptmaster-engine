import { describe, expect, it } from 'vitest';

import { allStagesDone } from './stages-done';
import type { WorkflowEvent, WorkflowTemplate } from './types';

// Shaped on the client's Juniper Room (11 Dec): four stages, every one advanced, Finish not pressed.
const template = {
  key: 'custom_x', version: 1, name: 'Note',
  stages: ['brief', 'first_draft', 'comments', 'both'].map((id) => ({ id, label: id, renderer: 'prose', exit_criteria: [] })),
} as unknown as WorkflowTemplate;
const at = (n: number) => `2026-12-10T19:${String(n).padStart(2, '0')}:00Z`;
const advanced = (from: string, to: string, n: number) => ({ type: 'stage_marked_complete', stage_id: from, to_stage_id: to, actor: 'user', created_at: at(n) }) as WorkflowEvent;

describe('every stage done is not finished (L-526)', () => {
  const done: WorkflowEvent[] = [
    { type: 'stage_entered', stage_id: 'brief', actor: 'system', created_at: at(0) } as WorkflowEvent,
    advanced('brief', 'first_draft', 1),
    advanced('first_draft', 'comments', 2),
    advanced('comments', 'both', 3),
    { type: 'stage_completed', stage_id: 'both', actor: 'user', created_at: at(4) } as WorkflowEvent,
  ];

  it('reads every stage done until Finish', () => {
    expect(allStagesDone(template, done)).toBe(true);
    expect(allStagesDone(template, [...done, { type: 'project_finalized', stage_id: 'both', actor: 'user', created_at: at(5) } as WorkflowEvent])).toBe(false);
  });

  it('a stage awaiting its approval on the newest version is not done (Oak Hall copy, 12 Dec)', () => {
    const approving = { ...template, stages: template.stages.map((s) => (s.id === 'both' ? { ...s, exit_criteria: [{ id: 'both.approved', label: 'I approve it', check: 'manual', blocking: true }] } : s)) } as WorkflowTemplate;
    const heads = { both: 'v2' };
    expect(allStagesDone(approving, done, { ticked: {}, given: {}, heads })).toBe(false);
    expect(allStagesDone(approving, done, { ticked: { 'both.approved': true }, given: { 'both.approved': 'v1' }, heads })).toBe(false);
    expect(allStagesDone(approving, done, { ticked: { 'both.approved': true }, given: { 'both.approved': 'v2' }, heads })).toBe(true);
  });

  it('a stage Go left open for its approval is not done (12 Dec production pass, an Oak Hall copy)', () => {
    const left = [...done.slice(0, 4), { type: 'stage_advanced', stage_id: 'both', actor: 'system', payload: { awaiting_approval: true }, created_at: at(4) } as WorkflowEvent];
    expect(allStagesDone(template, left)).toBe(false);
  });

  it('a stage still open is not all done', () => {
    expect(allStagesDone(template, done.slice(0, 4))).toBe(false);
  });
});
