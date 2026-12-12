/**
 * L-410–L-414 (3 Dec): approve only what is on screen, and only what can pass. Cases from a client's
 * Maple Hall (d1803716), Oak Hall, Willow Room (e68bebe1) and Cedar Span (b563b6f4).
 */
import { describe, expect, it } from 'vitest';

import { describeNeed, needsUser } from '@/lib/agent/needs';
import { overallStatus } from './readiness';

const label = (id: string) => ({ final_handoff: 'Final handoff', seating_plan: 'Seating plan' })[id] ?? id;

describe('Maple Hall: a required statement missing is fixed first, or approved over on purpose (L-411)', () => {
  it('offers Fix it first and Approve anyway, and says what the check found', () => {
    const need = { kind: 'tick_criterion', stageId: 'final_handoff', criterionId: 'final_handoff.approved', label: 'I approve the final handoff', authority: 'reserved', checkIncomplete: 'it is incomplete (the Gallery B closure statement is missing)' } as never;
    const said = describeNeed(need, label, {} as never);
    expect(said.message).toContain('The check of this version says it is incomplete (the Gallery B closure statement is missing).');
    expect(said.options?.map((o) => o.id)).toEqual(['fix', 'approve_anyway']);
  });

  it('a wording finding keeps the plain approval', () => {
    const need = { kind: 'tick_criterion', stageId: 'final_handoff', criterionId: 'final_handoff.approved', label: 'I approve the final handoff', authority: 'reserved', checkFound: { count: 1, finding: 'The opening uses jargon.' } } as never;
    expect(describeNeed(need, label, {} as never).options).toBeUndefined();
  });
});

describe('Willow Room: a blocked plan is not put up for approval (L-413)', () => {
  it('asks whether to change a constraint or leave it blocked', () => {
    const stage = { id: 'seating_plan', label: 'Seating plan', renderer: 'prose', exit_criteria: [{ id: 'seating_plan.approved', label: 'I approve this seating plan', check: 'manual', blocking: true, authority: 'reserved' }], transitions: { allow_skip: false, default_next: null } } as never;
    const need = needsUser({
      stage, facts: { evaluationFindings: { count: 1, aboutHead: true, blocked: '3 tables of 6 seat 18 of 24 attendees.' } },
      stageEvaluation: { canAdvance: false, unmet: [{ id: 'seating_plan.approved', label: 'I approve this seating plan', manual: true, blocking: true }], criteria: [] },
      allowed: [], state: { stages: {}, current_stage_id: 'seating_plan' }, policy: 'autonomous', routine: 'handle',
    } as never);
    expect(need?.kind).toBe('answer_question');
    expect((need as { question: string }).question).toContain('change a constraint');
    expect((need as { question: string }).question).toContain('18 of 24');
  });
});

describe('Cedar Span one-stage: never "Complete" while the check of the current version falls short (L-408)', () => {
  it('reads in progress', () => {
    const base = { finalized: false, repairFailed: false, waitingOnUser: false, openActions: 0, allStagesDone: true };
    expect(overallStatus({ ...base, outstanding: [] })).toBe('stages_done');
    expect(overallStatus({ ...base, outstanding: [{ kind: 'check_says', stageId: 'answer', label: 'Answer', says: 'it is incomplete' }] as never })).toBe('in_progress');
  });
});

describe('second pass (3 Dec)', () => {
  it('a pending sign-off is not missing work (Ticket Stamp)', async () => {
    const { signOffOnly, checkVerdict } = await import('./check-verdict');
    expect(signOffOnly('Your approval covered v3; your decision on v4 is pending.')).toBe(true);
    expect(signOffOnly('The required Gallery B closure sentence is missing, and the approval is still pending.')).toBe(false);
    const stage = { id: 's', label: 'Draft manuscript', renderer: 'prose', group: 'drafting', exit_criteria: [] } as never;
    expect(checkVerdict({ version_id: 'v5', completeness_status: 'incomplete', completeness_reason: 'Your approval covered v3; your decision on v4 is pending.', needs_realignment: false }, 'v5', stage)).toBeNull();
  });
});
