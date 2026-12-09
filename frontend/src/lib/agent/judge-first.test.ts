import { describe, expect, it } from 'vitest';

import { judgeObjectiveFirst, objectiveJudgedOn } from './judge-first';
import { stageBeingWritten } from './doing';
import type { WorkflowEvent } from '@/lib/workflow/types';

// A client's Birch Hall (8 Dec, dba6f5e8): Final review was marked complete at 16:37:09, Go asked "Do you approve the
// current badge note … as finished?" at 16:38:35, the user approved at 16:50:15, and only then was the objective
// judged (16:50:48, "partly"), which revised the approved version and asked again (L-489).
const lastStage = { transitions: { default_next: null } } as never;
const notLast = { transitions: { default_next: 'summary' } } as never;
const accept = { manual: true };
const assessed = (versionId: string, at: string): WorkflowEvent =>
  ({ type: 'objective_assessed', created_at: at, payload: { outcome: 'partly', basis: { version_id: versionId } } }) as unknown as WorkflowEvent;

describe('the objective is judged before the last approval is asked (Birch Hall)', () => {
  const base = { stage: lastStage, allowed: ['request_user_decision', 'declare_objective_complete'], deliverableDone: true, unmet: [accept], judged: false };
  it('on the last stage with only the approval left, and no verdict on this version: judge first', () => {
    expect(judgeObjectiveFirst(base)).toBe(true);
  });
  it('a verdict on this version already: ask as before', () => {
    expect(judgeObjectiveFirst({ ...base, judged: true })).toBe(false);
  });
  it('not the last stage, work still to do, or the deliverable not written: not this rule', () => {
    expect(judgeObjectiveFirst({ ...base, stage: notLast })).toBe(false);
    expect(judgeObjectiveFirst({ ...base, unmet: [accept, { manual: false }] })).toBe(false);
    expect(judgeObjectiveFirst({ ...base, deliverableDone: false })).toBe(false);
    expect(judgeObjectiveFirst({ ...base, unmet: [] })).toBe(false);
    expect(judgeObjectiveFirst({ ...base, allowed: ['request_user_decision'] })).toBe(false);
  });
});

describe('objectiveJudgedOn', () => {
  const events = [assessed('summary-v1', '2026-12-08T16:50:48Z')];
  it('the latest verdict read this version, whatever it found', () => {
    expect(objectiveJudgedOn(events, [], 'summary-v1')).toBe(true);
    expect(objectiveJudgedOn(events, [], 'summary-v2')).toBe(false);
  });
  it('a fact or a brief change after it means it is judged again', () => {
    expect(objectiveJudgedOn(events, [{ created_at: '2026-12-08T16:51:00Z' }], 'summary-v1')).toBe(false);
    const changed = [...events, { type: 'brief_changed', created_at: '2026-12-08T16:52:00Z', payload: {} } as unknown as WorkflowEvent];
    expect(objectiveJudgedOn(changed, [], 'summary-v1')).toBe(false);
  });
  it('nothing judged, or no version: not judged', () => {
    expect(objectiveJudgedOn([], [], 'summary-v1')).toBe(false);
    expect(objectiveJudgedOn(events, [], null)).toBe(false);
  });
});

describe('stageBeingWritten (L-489)', () => {
  it('a running write names its stage; a check or a finished step does not', () => {
    expect(stageBeingWritten({ action_key: 'apply_findings', stage_id: 'final', params: {}, status: 'running' })).toBe('final');
    expect(stageBeingWritten({ action_key: 'recheck_stage', stage_id: 'review', params: { stage_id: 'final' }, status: 'running' })).toBe('final');
    expect(stageBeingWritten({ action_key: 'evaluate_stage', stage_id: 'final', params: {}, status: 'running' })).toBeNull();
    expect(stageBeingWritten({ action_key: 'apply_findings', stage_id: 'final', params: {}, status: 'succeeded' })).toBeNull();
  });
});
