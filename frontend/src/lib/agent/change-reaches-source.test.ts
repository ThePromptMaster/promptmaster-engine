/**
 * L-505: a change reaches its source first, and approval waits for it. Cases from the client's 9–11 Dec runs.
 */
import { describe, expect, it } from 'vitest';
import { citesEarlierVersion, stageNames } from './recheck-first';
import { answeredOnApproved, describeNeed, needHeading, needStillHolds, offeredChangeNeed } from './needs';
import { unmetIsRoutine, userApprovedHead } from '@/components/workflow/use-go-loop';
import { approvalBlocker, approvalBlockLabel, changeHolds } from '@/lib/workflow/approval-on-screen';
import { proposedChange } from '@/lib/workflow/offered-change';
import { recordHolds, recordReady, recordStatus } from '@/lib/workflow/record-status';
import { outstandingWork, shownOutstanding } from '@/lib/workflow/engine';
import type { StageDefinition, WorkflowEvent, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import type { StepOutcome } from './perform';

const stage = (id: string, label: string, extra: Partial<StageDefinition> = {}): StageDefinition =>
  ({ id, label, renderer: 'prose', exit_criteria: [], transitions: { default_next: null }, ...extra }) as unknown as StageDefinition;

// The Oak Hall copy (9b8efdf0): the stages the offered change named, in workflow order.
const oak = {
  stages: [
    stage('object_list', 'Object list'),
    stage('draft_labels', 'Draft labels'),
    stage('added_lender_clearance', 'Lender clearance'),
    stage('final_handoff', 'Final handoff', {
      exit_criteria: [{ id: 'final_handoff.approved', label: 'I approve this handoff', check: 'manual' }] as never,
    }),
  ],
} as unknown as WorkflowTemplate;

const offered = (at: string): WorkflowEvent => ({
  type: 'brief_changed', stage_id: 'final_handoff', created_at: at,
  payload: {
    field: 'facts', offered: true, impact_preview: true, affected: [],
    changed_facts: ['OH-01 and OH-02 lender clearance is pending.'],
    now_facts: ['OH-01 lender clearance is received; OH-02 is still pending.'],
    proposed: [
      { stage_id: 'object_list', reason: 'States OH-01 clearance as pending.' },
      { stage_id: 'draft_labels', reason: 'Label for OH-01 says on hold.' },
      { stage_id: 'added_lender_clearance', reason: 'Says pending for both objects.' },
      { stage_id: 'final_handoff', reason: 'Hands off OH-01 as held.' },
    ],
  },
} as unknown as WorkflowEvent);

const state = { current_stage_id: 'final_handoff', stages: {} } as unknown as WorkflowState;

describe('an offered change not taken up (L-505, Oak Hall copy)', () => {
  const events = [offered('2026-12-10T22:01:00Z')];

  it('is Go\'s stop, with the user\'s two choices, until it is decided', () => {
    const need = offeredChangeNeed(oak, state, 'final_handoff', proposedChange(events));
    expect(need).toMatchObject({ kind: 'offered_change', at: '2026-12-10T22:01:00Z', stages: ['object_list', 'draft_labels', 'added_lender_clearance', 'final_handoff'] });
    expect(need!.change).toContain('OH-01 lender clearance is received');
    expect(needHeading(need!)).toBe('decision');
    const d = describeNeed(need!, (id) => oak.stages.find((s) => s.id === id)!.label);
    expect(d.message).toContain('has not reached Object list, Draft labels, Lender clearance and Final handoff');
    expect(d.options?.map((o) => o.id)).toEqual(['take_change', 'keep_change']);
    expect(d.options?.map((o) => o.label)).toEqual(['Update these stages', 'Leave them as they are']);
    expect(needStillHolds(need!, { currentStageId: 'final_handoff', state, offeredChangeAt: '2026-12-10T22:01:00Z' } as never)).toBe(true);
    expect(needStillHolds(need!, { currentStageId: 'final_handoff', state, offeredChangeAt: null } as never)).toBe(false);
  });

  it('is no stop once taken up or left', () => {
    const taken = [...events, { type: 'brief_changed', stage_id: 'final_handoff', created_at: '2026-12-10T22:05:00Z', payload: { takes_up: '2026-12-10T22:01:00Z', affected: [] } } as unknown as WorkflowEvent];
    const left = [...events, { type: 'brief_change_dismissed', stage_id: 'final_handoff', created_at: '2026-12-10T22:05:00Z', payload: { change_at: '2026-12-10T22:01:00Z' } } as unknown as WorkflowEvent];
    expect(offeredChangeNeed(oak, state, 'final_handoff', proposedChange(taken))).toBeNull();
    expect(offeredChangeNeed(oak, state, 'final_handoff', proposedChange(left))).toBeNull();
    // A skipped stage is not one it would update.
    const skipped = { ...state, stages: { object_list: { status: 'skipped' }, draft_labels: { status: 'skipped' }, added_lender_clearance: { status: 'skipped' }, final_handoff: { status: 'skipped' } } } as unknown as WorkflowState;
    expect(offeredChangeNeed(oak, skipped, 'final_handoff', proposedChange(events))).toBeNull();
  });

  it('holds the final approval, and every approval from the first stage it names on', () => {
    const waiting = { stageIds: proposedChange(events)!.affected.map((a) => a.stage_id) };
    expect(changeHolds(oak.stages, 'final_handoff', waiting)).toEqual(waiting.stageIds);
    const late = { stageIds: ['added_lender_clearance'] };
    expect(changeHolds(oak.stages, 'object_list', late)).toEqual([]);
    expect(changeHolds(oak.stages, 'final_handoff', late)).toEqual(['added_lender_clearance']);
    const block = approvalBlocker({ stageId: 'final_handoff', current: 13, changeWaiting: ['added_lender_clearance'] }, { stageId: 'final_handoff', shown: 13 });
    expect(block).toEqual({ kind: 'change_pending', stageId: 'final_handoff', current: 13, stages: ['added_lender_clearance'] });
    const t = (k: string, v?: Record<string, unknown>) => `${k} ${JSON.stringify(v)}`;
    expect(approvalBlockLabel(block!, () => 'Lender clearance', t as never)).toContain('ap.changePending');
  });

  it('says on each record it names that the change has not reached it, and the record is not ready', () => {
    const waiting = { stageIds: ['added_lender_clearance'] };
    expect(recordHolds('added_lender_clearance', null, waiting)).toEqual(['your recorded change has not reached it yet']);
    expect(recordHolds('final_handoff', null, waiting)).toEqual([]);
    const versions = [{ id: 'v4', version_number: 4, content: 'Pending for both objects.' }] as never;
    const st = recordStatus(oak.stages[2], versions, { manual_checks: {}, manual_check_versions: {} } as never, undefined, false, undefined, undefined, undefined, undefined, [], recordHolds('added_lender_clearance', null, waiting));
    expect(st.line).toContain('your recorded change has not reached it yet');
    expect(recordReady(st)).toBe(false);
  });

  it('is open work that holds the finish', () => {
    const open = outstandingWork(oak, { current_stage_id: 'final_handoff', stages: {} } as never, { changeWaiting: { at: 'x', stageIds: ['added_lender_clearance'], now: [] } } as never);
    const item = open.find((i) => i.kind === 'change_waiting');
    expect(item).toBeTruthy();
    expect(shownOutstanding(item!, 'en')).toBe('Your change has not reached Lender clearance yet: update them, or leave them as they are');
  });
});

describe('an objective check on a version the user approved (L-505, Marsh Point)', () => {
  const template = { stages: [stage('final', 'Final event plan')] } as unknown as WorkflowTemplate;
  const unmet = {
    status: 'succeeded', toolsUsed: [], changes: {}, output: 'Not met',
    stop: { status: 'awaiting_decision', reason: 'Not met' },
    needs: { kind: 'objective_check', stageId: 'final', finding: 'unmet', items: ['A contradiction: no coordination step between the venue and the caterer'] },
  } as unknown as StepOutcome;
  const handle = { policy: 'autonomous' as const, routine: 'handle', template, tried: [] };

  it('is a routine repair on a version nobody approved', () => {
    expect(unmetIsRoutine(unmet, handle).needs).toBeUndefined();
  });

  it('stops and asks on the approved version, under Handle too', () => {
    const out = unmetIsRoutine(unmet, { ...handle, approvedOn: (id) => (id === 'final' ? 5 : null) });
    expect(out.needs).toMatchObject({ kind: 'objective_check', finding: 'unmet', approvedOn: 5 });
    expect(out.stop).toBeTruthy();
    const d = describeNeed(out.needs!, () => 'Final event plan');
    expect(d.message).toContain('You approved Final event plan v5');
    expect(d.message).toContain('I do not change a version you approved by myself');
    expect(d.options?.map((o) => [o.id, o.label])).toEqual([['fix', 'Revise Final event plan v5'], ['finish', 'Keep v5 as approved'], ['stop', 'Stop here']]);
    expect(needHeading(out.needs!)).toBe('decision');
  });
});

describe('an unmet check on an approved version the user already answered about (11 Dec hand pass, Oak Hall copy)', () => {
  // The fact recorded at 22:48:18 and the objective check run again at 22:48:51 on Final handoff v20 (saved 22:33:56).
  const QUESTION = 'Should I correct section 2 of the handoff so it no longer calls the approved labels "draft"? The fix would remove the line "Both labels are draft until approved." and the [DRAFT] tags, and leave every word of the label text unchanged.';
  const fact = {
    statement: `Decided by the user — asked "${QUESTION}", answered: No, keep v20 exactly as I approved it`,
    source_ref: { via: 'go answer', stage_id: 'final_handoff', question: QUESTION },
    created_at: '2026-12-11T22:48:18Z',
  };
  const ITEM = 'Final handoff contradicts itself: "*Both labels are draft until approved.*" against "Labels 2.1 and 2.2 were approved on 11 Dec, word for word as they appear below."';
  const V20 = '2026-12-11T22:33:56Z';

  it('finds the answer when the question quotes the wording the check names', () => {
    expect(answeredOnApproved([ITEM], [fact], 'final_handoff', V20)).toBe('No, keep v20 exactly as I approved it');
    // Another stage, an answer from before this version, or a question about other wording: none.
    expect(answeredOnApproved([ITEM], [fact], 'draft_labels', V20)).toBeNull();
    expect(answeredOnApproved([ITEM], [fact], 'final_handoff', '2026-12-11T22:50:00Z')).toBeNull();
    expect(answeredOnApproved(['Install date not given'], [fact], 'final_handoff', V20)).toBeNull();
  });

  it('is not asked again: keeping the version leads, with the answer quoted', () => {
    const template = { stages: [stage('final_handoff', 'Final handoff')] } as unknown as WorkflowTemplate;
    const unmet = {
      status: 'succeeded', toolsUsed: [], changes: {}, output: 'Not met',
      stop: { status: 'awaiting_decision', reason: 'The objective is not met yet.' },
      needs: { kind: 'objective_check', stageId: 'final_handoff', finding: 'unmet', items: [ITEM] },
    } as unknown as StepOutcome;
    const out = unmetIsRoutine(unmet, {
      policy: 'autonomous', routine: 'handle', template, tried: [],
      approvedOn: () => 20, answered: (id, items) => answeredOnApproved(items, [fact], id, V20),
    });
    expect(out.needs).toMatchObject({ approvedOn: 20, keptByAnswer: 'No, keep v20 exactly as I approved it' });
    const d = describeNeed(out.needs!, () => 'Final handoff');
    expect(d.message).toContain('answered “No, keep v20 exactly as I approved it” when I asked about it');
    expect(d.options?.map((o) => o.id)).toEqual(['finish', 'fix']);
    expect(out.stop?.reason).toBe(d.message);
  });
});

describe('a stage that cites a changed stage at its older version is not kept (L-505, Copper Lantern)', () => {
  // Final review v2 (f0dcf94f), read after Fact-check v2 was saved.
  const FINAL_REVIEW_V2 = '"where": "Continuity v2 i1, Critique v3 c1, Fact-check v1 f4. The requirement was met against the text each stage saw."';
  const factCheck = { id: 'fact_check', label: 'Fact-checking and citation review' };
  const names = (id: string) => (id === 'fact_check' ? stageNames(factCheck) : []);
  const change = [{ stageId: 'fact_check', after: { id: 'fc2', number: 2, content: '' } }];

  it('reads "Fact-check v1" as the Fact-checking stage at v1', () => {
    expect(stageNames(factCheck)).toEqual(['Fact-checking and citation review', 'Fact-check']);
    expect(citesEarlierVersion(FINAL_REVIEW_V2, change, names)).toEqual({ stageId: 'fact_check', cited: 1, current: 2 });
  });

  it('keeps a stage that names the current version, or none', () => {
    expect(citesEarlierVersion(FINAL_REVIEW_V2.replace('Fact-check v1', 'Fact-check v2'), change, names)).toBeNull();
    expect(citesEarlierVersion('The review was carried over.', change, names)).toBeNull();
  });
});

describe('Go carries an accepted correction into the stage it corrects (L-505, Cedar Span)', () => {
  const cedar = {
    stages: [stage('objective', 'Objective'), stage('step_dates', 'Step dates'), stage('check_dates', 'Check dates', { renderer: 'review' } as never), stage('schedule', 'Schedule')],
  } as unknown as WorkflowTemplate;
  const done = { current_stage_id: 'schedule', stages: { objective: { status: 'complete' }, step_dates: { status: 'complete' }, check_dates: { status: 'complete' }, schedule: { status: 'in_progress' } } } as unknown as WorkflowState;
  const correction = {
    stageId: 'step_dates', fromStageId: 'check_dates', fromLabel: 'Check dates', fromVersion: 2, rowId: 'i1',
    old: 'so 1 June is four weekdays on from Wednesday: a Sunday', replacement: 'so 1 June is four days on from Wednesday: a Sunday',
    byUser: true, key: 'check_dates:i1',
  };

  it('is the next repair, made word for word', async () => {
    const { staleRepair } = await import('./needs');
    const move = staleRepair(cedar, done, [], {}, new Set(['step_dates']), null, {}, false, null, new Set(), [correction]);
    expect(move).toMatchObject({ key: 'recheck_stage', params: { stage_id: 'step_dates', accepted_fixes: true } });
    expect(move!.params?.corrections).toEqual([{ key: 'check_dates:i1', old: correction.old, replacement: correction.replacement, from: 'Check dates v2' }]);
    expect(move!.rationale).toContain('Check dates v2 accepted a correction that Step dates does not have yet');
  });

  it('is not made on a stage held for the user\'s choice', async () => {
    const { staleRepair } = await import('./needs');
    expect(staleRepair(cedar, done, [], {}, new Set(['step_dates']), null, {}, false, null, new Set(['step_dates']), [correction])).toBeNull();
  });
});

describe('an unmet stop raised before the user approved the version (L-505, 11 Dec hand pass)', () => {
  const need = { kind: 'objective_check', stageId: 'final_handoff', finding: 'unmet', items: ['Final handoff contradicts itself'] } as const;
  const now = (given: Record<string, boolean>) => ({
    given, head: () => 'v20',
    criteria: [{ id: 'final_handoff.approved', stageId: 'final_handoff', label: 'I approve this handoff', reserved: true }],
  });

  it('is asked again once the user approves that stage, saying the version is theirs', () => {
    expect(needStillHolds(need as never, { currentStageId: 'final_handoff', state, approvalsNow: now({}) } as never)).toBe(true);
    expect(needStillHolds(need as never, { currentStageId: 'final_handoff', state, approvalsNow: now({ 'final_handoff.approved': true }) } as never)).toBe(false);
    // Asked already as approved: it stands.
    expect(needStillHolds({ ...need, approvedOn: 20 } as never, { currentStageId: 'final_handoff', state, approvalsNow: now({ 'final_handoff.approved': true }) } as never)).toBe(true);
  });
});

describe('Go does not carry its own accepted correction onto a version the user approved (L-505 with L-320)', () => {
  // The Cedar rebuild, 11 Dec: the user approved Step dates v2 (seq 5).
  const events = [
    { type: 'approval_given', actor: 'user', stage_id: 'step_dates', payload: { version_id: 'v2-id', criterion_id: 'step_dates.approved' } },
    { type: 'approval_given', actor: 'system', stage_id: 'check_dates', payload: { version_id: 'c3-id' } },
  ] as unknown as WorkflowEvent[];
  it('reads the user approval on that exact version only', () => {
    expect(userApprovedHead(events, 'step_dates', 'v2-id')).toBe(true);
    expect(userApprovedHead(events, 'step_dates', 'v3-id')).toBe(false);
    expect(userApprovedHead(events, 'check_dates', 'c3-id')).toBe(false);
    expect(userApprovedHead(events, 'step_dates', undefined)).toBe(false);
  });
});

describe('a stop about finished work, raised before a change the user is still to decide (11 Dec hand pass, Oak Hall copy)', () => {
  const need = { kind: 'objective_check', stageId: 'final_handoff', finding: 'unmet', items: ['x'], approvedOn: 20, raisedAt: '2026-12-11T22:56:49Z' } as const;
  const base = { currentStageId: 'final_handoff', state } as never as Record<string, unknown>;
  it('goes once a later change is offered, and stays for an earlier one', () => {
    expect(needStillHolds(need as never, { ...base, offeredChangeAt: '2026-12-11T23:18:57Z' } as never)).toBe(false);
    expect(needStillHolds(need as never, { ...base, offeredChangeAt: '2026-12-11T22:30:35Z' } as never)).toBe(true);
    expect(needStillHolds(need as never, { ...base, offeredChangeAt: null } as never)).toBe(true);
  });
});
