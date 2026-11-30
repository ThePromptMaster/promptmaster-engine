import { describe, expect, it } from 'vitest';

import { finishedConclusions } from './brief-change';
import { projectState } from './engine';
import { SINGLE_OUTPUT_V1 } from './templates/single-output.v1';
import type { WorkflowState } from './types';
import type { StageArtifactBundle } from './digest';

/**
 * 30 Nov production pass, Alder Dock (john@ 7960519d): Go drafted the Loading Schedule, Crew Roster and
 * Safety Card, leaving each open for its approval (L-379). A delivery-time correction then reopened only
 * the objective, because a change judged finished stages only, and the schedule kept 09:00.
 */
describe('a record left open for its approval is judged by a change', () => {
  const [first, second, third] = SINGLE_OUTPUT_V1.stages.map((s) => s.id);
  const bundles = {
    [first]: { artifact: { summary: 'Objective: delivery Tuesday 09:00.' }, versions: [{ content: 'Objective: delivery Tuesday 09:00.', created_at: '2026-11-30T23:10:00Z' }] },
    [second]: { artifact: null, versions: [{ content: 'Loading Schedule: delivery Tuesday 09:00 at Dock 2; crew reports 08:00.', created_at: '2026-11-30T23:11:15Z' }] },
    [third]: { artifact: null, versions: [] },
  } as unknown as Record<string, StageArtifactBundle>;

  it('a left-open record with text is a candidate; an empty or untouched one is not', () => {
    const state = {
      current_stage_id: third,
      stages: {
        [first]: { status: 'complete', completed_at: '2026-11-30T23:10:30Z' },
        [second]: { status: 'in_progress', left_open: true },
        [third]: { status: 'in_progress' },
      },
    } as unknown as WorkflowState;
    const ids = finishedConclusions(SINGLE_OUTPUT_V1, state, bundles, '2026-11-30T23:19:13Z').map((c) => c.stage_id);
    expect(ids).toEqual([first, second]);
  });

  it('the change reopens it, and its next version answers the reopening', () => {
    const at = (m: number) => `2026-11-30T23:${String(m).padStart(2, '0')}:00Z`;
    const events = [
      { seq: 1, type: 'project_created', stage_id: null, actor: 'user', payload: {}, created_at: at(7) },
      { seq: 2, type: 'stage_marked_complete', stage_id: first, actor: 'system', payload: {}, created_at: at(10) },
      { seq: 3, type: 'stage_advanced', stage_id: second, actor: 'system', payload: { to: third }, created_at: at(12) },
      { seq: 4, type: 'brief_changed', stage_id: third, actor: 'user', payload: { field: 'facts', affected: [{ stage_id: second, reason: 'It gives delivery at 09:00.' }] }, created_at: at(19) },
    ] as never;
    const s = projectState(SINGLE_OUTPUT_V1, events);
    expect(s.stages[second]?.status).toBe('stale');
  });
});
