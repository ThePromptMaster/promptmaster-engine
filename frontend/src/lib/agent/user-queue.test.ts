/**
 * 12 Nov (a client): "If one answer clears three blockers, Go should ask once,
 * apply the answer everywhere it matters, and keep going."
 */
import { describe, expect, it } from 'vitest';

import { keptQuestions } from './account';
import { heldForOpenChoice, holdsUpLine, queueLines, restOfQueue, sameQuestion, userQueue, QUEUE_MAX } from './user-queue';
import type { OutstandingItem } from '@/lib/workflow/engine';
import type { WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import type { AgentStep } from '@/types/agent';

const criterion = (id: string, label: string, authority?: 'delegable' | 'reserved') => ({ id, label, check: 'manual', blocking: true, ...(authority ? { authority } : {}) });
const template = {
  stages: [
    { id: 'baseline', label: 'Baseline', exit_criteria: [criterion('baseline.ok', 'I confirm the baseline', 'delegable')] },
    { id: 'check', label: 'Coverage and staffing check', short_label: 'Coverage check', exit_criteria: [] },
    { id: 'options', label: 'Options A/B', exit_criteria: [criterion('options.choice', 'I choose the recovery option', 'reserved')] },
    { id: 'final', label: 'Final package', exit_criteria: [criterion('final.accept', 'I accept this package as final', 'reserved')] },
  ],
} as unknown as WorkflowTemplate;
const state = (statuses: Record<string, string>): WorkflowState =>
  ({ stages: Object.fromEntries(template.stages.map((s) => [s.id, { status: statuses[s.id] ?? 'not_started' }])) }) as unknown as WorkflowState;
const written = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { versions: [{ id: `${id}-v1`, content: 'Text.' }] }])) as never;
const step = (over: Partial<AgentStep>): AgentStep => ({ id: 's', stage_id: 'baseline', action_key: 'advance_stage', params: {}, status: 'succeeded', output: '', decision_question: null, ...over }) as AgentStep;

describe('one list of what waits on the user, across every stage', () => {
  const outstanding: OutstandingItem[] = [
    { kind: 'open_findings', stageId: 'check', label: 'Coverage check', count: 1, rows: [{ id: 'i2', text: 'Named lists are missing.', severity: 'major', suggested_change: 'Add them.' }] } as never,
    { kind: 'carried_forward', stageId: 'check', label: 'Coverage check', rows: ['The no-absence assumption is untested.'], items: [{ id: 'i5', text: 'The no-absence assumption is untested.', note: 'No absences.' }] },
    // Not the user's wait, and listed nowhere: a check's own reading of the draft.
    { kind: 'check_says', stageId: 'options', label: 'Options A/B', says: 'x' },
  ];
  const kept = [{ stepId: 'k1', stageId: 'baseline', question: 'Is one trainer enough?', choices: ['Yes', 'No, two'] }];
  const queue = userQueue({
    template, state: state({ baseline: 'complete', check: 'complete', options: 'in_progress' }), outstanding,
    bundles: written('baseline', 'check', 'options'), manualChecks: {}, routine: 'handle', kept,
  });

  it('holds the approval, the undecided finding, the carried row and the kept question, each by stage', () => {
    expect(queue.map((q) => [q.kind, q.stageLabel, q.rowId ?? q.criterionId ?? q.stepId])).toEqual([
      ['approval', 'Options A/B', 'options.choice'],
      ['finding', 'Coverage check', 'i2'],
      ['carried', 'Coverage check', 'i5'],
      ['kept_question', 'Baseline', 'k1'],
    ]);
    expect(queue.find((q) => q.kind === 'carried')).toMatchObject({ note: 'No absences.', text: 'The no-absence assumption is untested.' });
    expect(queue.find((q) => q.kind === 'finding')?.text).toBe('Named lists are missing. — suggested change: Add them.');
    expect(queue.find((q) => q.kind === 'kept_question')?.choices).toEqual(['Yes', 'No, two']);
  });

  it('says what each holds up, from the workflow\'s own order, and puts the most held up first', () => {
    const approval = queue.find((q) => q.kind === 'approval')!;
    expect(approval.holdsUp).toEqual(['Options A/B', 'Final package']);
    expect(holdsUpLine(approval)).toBe('Options A/B, Final package and the finish');
    expect(holdsUpLine({ holdsUp: [], blocksFinish: false })).toBe('');
    expect(holdsUpLine({ holdsUp: ['A', 'B', 'C', 'D', 'E'], blocksFinish: false })).toBe('A, B, C and 2 more stages');
  });

  it('leaves out an approval Go may give itself, one already given, and a stage not written yet', () => {
    expect(queue.some((q) => q.criterionId === 'baseline.ok')).toBe(false);
    expect(queue.some((q) => q.criterionId === 'final.accept')).toBe(false);
    const asking = userQueue({
      template, state: state({ baseline: 'in_progress' }), outstanding: [], bundles: written('baseline'), manualChecks: {}, routine: 'ask',
    });
    expect(asking.map((q) => q.criterionId)).toEqual(['baseline.ok']);
    const given = userQueue({
      template, state: state({ options: 'in_progress' }), outstanding: [], bundles: written('options'), manualChecks: { 'options.choice': true }, routine: 'handle',
    });
    expect(given).toEqual([]);
  });

  it('does not offer an approval on work that is about to be redone', () => {
    const base = { template, bundles: written('baseline', 'check', 'options', 'final'), manualChecks: {}, routine: 'handle' as const };
    const working = state({ baseline: 'complete', check: 'complete', options: 'in_progress', final: 'in_progress' });
    const approvals = (outstanding: OutstandingItem[]) => userQueue({ ...base, state: working, outstanding }).filter((q) => q.kind === 'approval').map((q) => q.criterionId);
    expect(approvals([])).toEqual(['options.choice', 'final.accept']);
    // The final stage waits to be redone: its own approval is held back, the one before it is not.
    expect(approvals([{ kind: 'stale_stage', stageId: 'final', label: 'Final package', reason: 'x' }])).toEqual(['options.choice']);
    // An earlier stage waits to be redone: everything after it will change too.
    expect(approvals([{ kind: 'stale_stage', stageId: 'check', label: 'Coverage check', reason: 'x' }])).toEqual([]);
    // What is asked as a question is still asked: an answer is what the redo is waiting for.
    const kept = [{ stepId: 'k1', stageId: 'baseline', question: 'Is one trainer enough?', choices: [] }];
    expect(userQueue({ ...base, state: working, kept, outstanding: [{ kind: 'stale_stage', stageId: 'baseline', label: 'Baseline', reason: 'x' }] }).map((q) => q.kind)).toEqual(['kept_question']);
  });

  it('is the rest of the list once the stop\'s own question is taken out', () => {
    expect(restOfQueue(queue, { criterionId: 'options.choice' }).map((q) => q.kind)).toEqual(['finding', 'carried', 'kept_question']);
    expect(restOfQueue(queue, { rowIds: ['i5', 'i2'] }).map((q) => q.kind)).toEqual(['approval', 'kept_question']);
    expect(restOfQueue(queue, { question: 'Before I go on: is one trainer enough? It changes the plan.' }).map((q) => q.kind)).toEqual(['approval', 'finding', 'carried']);
    expect(restOfQueue(queue, null)).toHaveLength(4);
  });

  it('takes out a question Go set aside when it asks the same thing again in other words', () => {
    // 8 Dec, production pass on a two-scene book: set aside by the Final review step, asked again by the objective step.
    const keptText =
      'The cut you accepted for Scene Two (removing the middle of the three lines about the warmth merging) is not in the text yet. Should the novel go back to Editing to make that cut, or finish without it?';
    const askedNow =
      "In Scene Two, Tomas notices three times that his warmth and the stranger's have merged, and you accepted cutting the middle one, but the text still has all three. Should the novel go back to Editing to make that cut, or finish as it stands?";
    const list = [...queue.filter((q) => q.kind !== 'kept_question'), { ...queue.find((q) => q.kind === 'kept_question')!, text: keptText }];
    expect(sameQuestion(askedNow, keptText)).toBe(true);
    expect(restOfQueue(list, { question: askedNow }).map((q) => q.kind)).toEqual(['approval', 'finding', 'carried']);
    // A different question that shares a few words is still listed.
    const other = 'Should the novel keep the clock at 11:10 in Scene Two, or move it to match the ferry board?';
    expect(sameQuestion(other, keptText)).toBe(false);
    expect(restOfQueue(list, { question: other }).map((q) => q.kind)).toEqual(['approval', 'finding', 'carried', 'kept_question']);
  });

  it('is told to the planner as what is already waiting, and never more than a screenful', () => {
    expect(queueLines(queue)[0]).toBe('Options A/B: approval "I choose the recovery option"');
    const many = userQueue({
      template, state: state({ check: 'complete' }), bundles: written('check'), manualChecks: {}, routine: 'handle',
      outstanding: [{ kind: 'open_findings', stageId: 'check', label: 'Check', count: 20, rows: Array.from({ length: 20 }, (_, i) => ({ id: `i${i}`, text: `Finding ${i}` })) } as never],
    });
    expect(many).toHaveLength(QUEUE_MAX);
  });
});

describe('a question set aside is kept until it is answered', () => {
  const steps = [
    step({ id: 'a', stage_id: 'baseline', params: { set_aside_question: 'Is one trainer enough for the week?', choices: ['Yes', 'No', 3] } }),
    step({ id: 'b', stage_id: 'check', params: { set_aside_question: 'Is one trainer enough for the week?' } }),
    step({ id: 'c', stage_id: 'check', params: { set_aside_question: 'Should South have a fourth slot?' } }),
  ];

  it('lists each once, with the answers it offered', () => {
    expect(keptQuestions(steps)).toEqual([
      { stepId: 'a', stageId: 'baseline', question: 'Is one trainer enough for the week?', choices: ['Yes', 'No'] },
      { stepId: 'c', stageId: 'check', question: 'Should South have a fourth slot?', choices: [] },
    ]);
  });

  it('drops one answered from the list of what is waiting, or asked again and answered', () => {
    expect(keptQuestions(steps, new Set(['c'])).map((k) => k.stepId)).toEqual(['a']);
    const asked = [
      ...steps,
      step({ id: 'd', action_key: 'request_user_decision', decision_question: 'Is one trainer enough for the week?' }),
      step({ id: 'e', action_key: 'user_answer', output: 'Yes.' }),
    ];
    expect(keptQuestions(asked).map((k) => k.stepId)).toEqual(['c']);
  });
});

describe('items one answer settles are asked as one question', () => {
  const item = (over: Record<string, unknown>) => ({ id: 'x', kind: 'carried', stageId: 'check', stageLabel: 'Coverage check', text: 't', holdsUp: [], blocksFinish: true, ...over }) as never;
  const queue = [
    item({ id: 'approval:options:c', kind: 'approval', stageId: 'options', stageLabel: 'Options A/B', text: 'I choose the recovery option', criterionId: 'c', holdsUp: ['Options A/B', 'Final package'] }),
    item({ id: 'carried:check:i5', rowId: 'i5', text: 'The no-absence assumption is untested.', note: 'No absences.' }),
    item({ id: 'finding:check:i2', kind: 'finding', rowId: 'i2', text: 'Named lists are missing.' }),
    item({ id: 'kept_question:brief:k1', kind: 'kept_question', stageId: 'brief', stageLabel: 'Brief', stepId: 'k1', text: 'Should the brief treat absence as a risk?', blocksFinish: false, choices: ['Yes', 'No'] }),
  ];

  it('only a carried row and a kept question can share an answer', async () => {
    const { mergeable, groupingItems } = await import('./user-queue');
    expect(queue.map((q) => mergeable(q))).toEqual([false, true, false, true]);
    expect(groupingItems(queue)).toEqual([
      { id: 'carried:check:i5', stage: 'Coverage check', text: 'The no-absence assumption is untested. (note on it: No absences.)' },
      { id: 'kept_question:brief:k1', stage: 'Brief', text: 'Should the brief treat absence as a risk?' },
    ]);
  });

  it('a group becomes one entry where its first item stood, with the one question and its answers', async () => {
    const { mergeQueue, entryHoldsUp } = await import('./user-queue');
    const entries = mergeQueue(queue, [{ ids: ['carried:check:i5', 'kept_question:brief:k1'], question: 'Are any absences expected that week?', choices: ['None', 'Yes'] }]);
    expect(entries.map((e) => [e.key, e.items.length])).toEqual([
      ['approval:options:c', 1],
      ['carried:check:i5|kept_question:brief:k1', 2],
      ['finding:check:i2', 1],
    ]);
    expect(entries[1]).toMatchObject({ question: 'Are any absences expected that week?', choices: ['None', 'Yes'] });
    expect(entryHoldsUp(entries[1])).toBe('the finish');
    expect(entryHoldsUp(entries[0])).toBe('Options A/B, Final package and the finish');
  });

  it('a group naming an item that cannot share an answer, or one no longer waiting, is dropped', async () => {
    const { mergeQueue } = await import('./user-queue');
    const single = mergeQueue(queue, [
      { ids: ['carried:check:i5', 'finding:check:i2'], question: 'Both?', choices: [] },
      { ids: ['carried:check:i5', 'kept_question:gone:k9'], question: 'Gone?', choices: [] },
      { ids: ['carried:check:i5', 'kept_question:brief:k1'], question: '  ', choices: [] },
    ]);
    expect(single.map((e) => e.items.length)).toEqual([1, 1, 1, 1]);
    expect(single[3].choices).toEqual(['Yes', 'No']);
    expect(mergeQueue(queue, null)).toHaveLength(4);
  });

  it('a kept question is covered by the fact that answered it, or the step that settled it', async () => {
    const { answeredKept } = await import('./user-queue');
    const covered = answeredKept(
      [{ source_ref: { kept_step_ids: ['k1', 7] }, retired_at: null }, { source_ref: { kept_step_ids: ['k2'] }, retired_at: '2026-11-12' }, { source_ref: null }],
      [{ action_key: 'settled_by_answer', params: { kept_settled: ['k3'] } }, { action_key: 'advance_stage', params: {} }]
    );
    expect([...covered].sort()).toEqual(['k1', 'k3']);
  });

  it('an answer closes only the items the check says it settles (12 Nov, production pass)', async () => {
    const { answerItems, closedByAnswer, mergeQueue } = await import('./user-queue');
    const fees = [
      item({ id: 'carried:check:i1', rowId: 'i1', text: 'Section 4 gives no fees.', note: 'Fees to be agreed next week.' }),
      item({ id: 'carried:check:i2', rowId: 'i2', text: 'Per session or per head is left open.' }),
      item({ id: 'kept_question:draft:k1', kind: 'kept_question', stageId: 'draft', stageLabel: 'Draft', stepId: 'k1', text: 'Numbered headings or not?', blocksFinish: false }),
      item({ id: 'approval:final:c', kind: 'approval', stageId: 'final', stageLabel: 'Final', text: 'I approve this proposal', criterionId: 'c' }),
    ];
    const [entry] = mergeQueue(fees.slice(0, 3), [{ ids: fees.slice(0, 3).map((f: { id: string }) => f.id), question: 'What are the fees, and on what basis?', choices: [] }]);
    // The rows by stage and row, the kept question by its step; the note on a row is not sent.
    expect(answerItems(entry)).toEqual([
      { id: 'check::i1', stage: 'Coverage check', text: 'Section 4 gives no fees.', note: '' },
      { id: 'check::i2', stage: 'Coverage check', text: 'Per session or per head is left open.', note: '' },
      { id: 'kept::k1', stage: 'Draft', text: 'Numbered headings or not?', note: '' },
    ]);
    expect(answerItems({ items: [fees[3]] })).toEqual([]);
    // "Fixed fee per session, figures to follow" answers the basis and not the fees.
    const part = closedByAnswer(entry, [{ id: 'check::i2', by: 'f1', quote: 'Fixed fee per session' }], 'f1');
    expect(part.closed.map((i) => i.rowId)).toEqual(['i2']);
    expect(part.open.map((i) => i.rowId ?? i.stepId)).toEqual(['i1', 'k1']);
    // A verdict that names another statement, quotes nothing, or names nothing sent closes nothing.
    const none = closedByAnswer(entry, [{ id: 'check::i1', by: 'note', quote: 'Fees to be agreed' }, { id: 'check::i2', by: 'f1', quote: ' ' }, { id: 'check::i9', by: 'f1', quote: 'x' }], 'f1');
    expect(none.closed).toEqual([]);
    // The check could not run: the answer is recorded, and nothing is closed.
    expect(closedByAnswer(entry, null, 'f1').open).toHaveLength(3);
    expect(closedByAnswer(entry, [{ id: 'check::i1', by: 'f1', quote: 'a' }, { id: 'check::i2', by: 'f1', quote: 'b' }, { id: 'kept::k1', by: 'f1', quote: 'c' }], 'f1').open).toEqual([]);
  });

  it('the list stays while the run can be resumed, so one answer does not take the rest away', async () => {
    const { showsQueue } = await import('./user-queue');
    const paused = { entries: 2, active: false, pendingStep: false, need: true, canResume: true };
    expect(showsQueue(paused)).toBe(true);
    // An answer changed the project: the stop's card became "Ready to carry on — press Resume".
    expect(showsQueue({ ...paused, need: false })).toBe(true);
    // A used-up window has its own card and no Resume.
    expect(showsQueue({ ...paused, canResume: false })).toBe(true);
    // Not while Go works, proposes a step, or after the run has ended; and never empty.
    expect(showsQueue({ ...paused, active: true })).toBe(false);
    expect(showsQueue({ ...paused, pendingStep: true })).toBe(false);
    expect(showsQueue({ ...paused, need: false, canResume: false })).toBe(false);
    expect(showsQueue({ ...paused, entries: 0 })).toBe(false);
  });
});

describe('a finished record never approved on its current version waits on the user (30 Nov production pass, Alder Dock)', () => {
  it('is listed; one approved, or delegable under Handle, is not', () => {
    const base = { template, outstanding: [] as OutstandingItem[], bundles: written('baseline', 'check', 'options', 'final'), routine: 'handle' as const };
    const done = state({ baseline: 'complete', check: 'complete', options: 'complete', final: 'in_progress' });
    const queue = userQueue({ ...base, state: done, manualChecks: {} });
    expect(queue.filter((q) => q.kind === 'approval').map((q) => q.criterionId).sort()).toEqual(['final.accept', 'options.choice']);
    const approved = userQueue({ ...base, state: done, manualChecks: { 'options.choice': true } });
    expect(approved.filter((q) => q.kind === 'approval').map((q) => q.criterionId)).toEqual(['final.accept']);
  });
});

// 5 Dec, production pass on Marsh Point (L-422): the source question's stop also listed
// "I approve this final handoff — Approve", on the version before the choice was written in.
describe('a sign-off waits behind the open choice on its stage', () => {
  const item = (id: string, text: string, stageId = 'final_handoff') => ({ id: `approval:${stageId}:${id}`, kind: 'approval' as const, stageId, stageLabel: 'Final handoff', text, criterionId: id, holdsUp: [], blocksFinish: true });
  const queue = [
    item('final_handoff.approved', 'I approve this final handoff'),
    item('final_handoff.decision', 'I decide which source governs the dock and time'),
    item('draft.approved', 'I approve this draft', 'draft'),
  ];
  it('holds the plain sign-off on that stage only', () => {
    expect(heldForOpenChoice(queue, { stageId: 'final_handoff' }).map((q) => q.criterionId)).toEqual(['final_handoff.decision', 'draft.approved']);
  });
  it('holds nothing without an open choice', () => {
    expect(heldForOpenChoice(queue, null)).toHaveLength(3);
  });
});

/**
 * L-463. A client's Pine Dock (6 Dec, fb52bfac): the quick answer was taken into the full process, and its three
 * versions were carried into Final receiving decision. With Revised receiving decision draft written and Check
 * against brief still ahead, "Also waiting on you" offered "I approve this receiving decision for the crew lead".
 */
describe('an approval is offered only where the work has reached', () => {
  const pine = {
    stages: [
      { id: 'objective_and_success_test', label: 'Objective and success test', exit_criteria: [criterion('objective_and_success_test.approved', 'I approve this objective and success test', 'delegable')] },
      { id: 'revised_receiving_decision_dra', label: 'Revised receiving decision draft', exit_criteria: [criterion('revised_receiving_decision_dra.approved', 'I approve this draft as meeting the success test', 'delegable')] },
      { id: 'check_against_brief', label: 'Check against brief', exit_criteria: [criterion('check_against_brief.approved', 'I agree the draft meets the brief once the accepted findings are applied', 'delegable')] },
      { id: 'final_receiving_decision', label: 'Final receiving decision', exit_criteria: [criterion('final_receiving_decision.approved', 'I approve this receiving decision for the crew lead', 'reserved')] },
    ],
  } as unknown as WorkflowTemplate;
  const statuses = (s: Record<string, string>) => ({ current_stage_id: 'revised_receiving_decision_dra', stages: Object.fromEntries(Object.entries(s).map(([id, status]) => [id, { status }])) }) as unknown as WorkflowState;
  const bundles = written('objective_and_success_test', 'revised_receiving_decision_dra', 'final_receiving_decision');

  it('the carried Final is not offered while the draft and the check are ahead of it', () => {
    const queue = userQueue({
      template: pine, outstanding: [], bundles, manualChecks: { 'objective_and_success_test.approved': true }, routine: 'ask',
      state: statuses({ objective_and_success_test: 'complete', revised_receiving_decision_dra: 'in_progress' }),
    });
    expect(queue.map((q) => q.criterionId)).toEqual(['revised_receiving_decision_dra.approved']);
  });

  it('reached, the Final approval is asked', () => {
    const queue = userQueue({
      template: pine, outstanding: [], bundles, routine: 'ask',
      manualChecks: { 'objective_and_success_test.approved': true, 'revised_receiving_decision_dra.approved': true, 'check_against_brief.approved': true },
      state: statuses({ objective_and_success_test: 'complete', revised_receiving_decision_dra: 'complete', check_against_brief: 'complete', final_receiving_decision: 'in_progress' }),
    });
    expect(queue.map((q) => q.criterionId)).toEqual(['final_receiving_decision.approved']);
  });

  it('a stage added behind the work (every stage before it done) is still offered once written', () => {
    const queue = userQueue({
      template: pine, outstanding: [], bundles: written('objective_and_success_test', 'revised_receiving_decision_dra'), routine: 'ask',
      manualChecks: { 'objective_and_success_test.approved': true },
      state: statuses({ objective_and_success_test: 'complete' }),
    });
    expect(queue.map((q) => q.criterionId)).toEqual(['revised_receiving_decision_dra.approved']);
  });
});
