import { describe, expect, it } from 'vitest';

import { en as stopEn } from '@/lib/i18n/messages/areas/stop';
import { afterCleared, everyStageFinished, isClearedNote, NEED_ALL_DONE, NEED_CLEARED, NEED_MOVED_ON, NEED_ONLY_OBJECTIVE } from './needs';
import type { StageStatus } from '@/lib/workflow/types';

/**
 * L-462. A client's Maple Reading Room (6 Dec, 1c736f11): Go asked for "I approve this handoff plan, batch list
 * and discrepancy procedure for the receiving librarian" on Crew handoff v4; it was given on the stage, every
 * stage was done, and the run stayed "Ready to carry on — press Resume." The sidebar read "4 done · Go is waiting".
 */
describe('a request the user cleared, as the last thing anywhere', () => {
  it('the objective check stands on the delivered version: the run finishes', () => {
    expect(afterCleared({ last: true, objectiveStands: true, autonomous: true, movedOn: false })).toEqual({ kind: 'finish', note: NEED_ALL_DONE });
    expect(afterCleared({ last: true, objectiveStands: true, autonomous: false, movedOn: false }).kind).toBe('finish');
  });
  it('autonomous, the check out of date (v4 after the check of v3): Go carries on, as Approve and resume would', () => {
    expect(afterCleared({ last: true, objectiveStands: false, autonomous: true, movedOn: false })).toEqual({ kind: 'resume' });
  });
  it('asking before each move: only the objective check is left, said as that', () => {
    expect(afterCleared({ last: true, objectiveStands: false, autonomous: false, movedOn: false })).toEqual({ kind: 'note', note: NEED_ONLY_OBJECTIVE });
    expect(isClearedNote(NEED_ONLY_OBJECTIVE)).toBe(true);
  });
  it('anything else still open: the notes as before', () => {
    expect(afterCleared({ last: false, objectiveStands: true, autonomous: true, movedOn: false })).toEqual({ kind: 'note', note: NEED_CLEARED });
    expect(afterCleared({ last: false, objectiveStands: false, autonomous: true, movedOn: true })).toEqual({ kind: 'note', note: NEED_MOVED_ON });
  });
  it('the notes are shown from the stop dictionary in every language', () => {
    expect(NEED_ALL_DONE).toBe(stopEn['stop.allDone']);
    expect(NEED_ONLY_OBJECTIVE).toBe(stopEn['stop.onlyObjective']);
  });
});

describe('everyStageFinished (L-462, 7 Dec production pass)', () => {
  // Maple Room setup handoff: the approval of Final handoff v13 at 01:38:30 cleared Go's need; the stage was
  // marked complete at 01:38:31, after the effect had read it as open.
  const ids = ['room_facts', 'setup_plan', 'readiness_check', 'final_handoff'];
  const status = (last: StageStatus) => (id: string): StageStatus => (id === 'final_handoff' ? last : 'complete');
  it('counts the last stage whose criteria the user has just met, before it is marked complete', () => {
    expect(everyStageFinished(ids, status('in_progress'), () => true)).toBe(true);
  });
  it('not while one of its criteria is still unmet', () => {
    expect(everyStageFinished(ids, status('in_progress'), (id) => id !== 'final_handoff')).toBe(false);
  });
  it('never a stage not started, reopened or stuck, whatever its criteria say', () => {
    for (const st of ['not_started', 'stale', 'blocked'] as StageStatus[]) expect(everyStageFinished(ids, status(st), () => true)).toBe(false);
  });
  it('skipped stages count as finished', () => {
    expect(everyStageFinished(ids, status('skipped'), () => false)).toBe(true);
  });
});
