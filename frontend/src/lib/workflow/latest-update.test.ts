import { describe, expect, it } from 'vitest';

import type { ProjectTask } from '@/lib/supabase/tasks';
import type { AgentStep } from '@/types/agent';
import { latestUpdate } from './latest-update';
import { stageStatusSummary } from './stage-status';
import type { WorkflowEvent } from './types';

/**
 * Sean, 27 Nov (L-321): "Alex's exception recorded. Draft check blocked. Confirm the current handoff
 * before acting. If an unrelated check is blocked, the UI can show that separately."
 */
const AT = '2026-11-27T19:44:40Z';
const change: WorkflowEvent = {
  type: 'brief_changed', stage_id: 'final', actor: 'user', created_at: AT,
  payload: {
    kind: 'fact', field: 'facts', before: '- CAL-01: Calder calls references.',
    after: '- CAL-01: Calder calls references.\n- Requirement: Calder authorized a one-time exception for Alex Rivera only.',
    affected: [{ stage_id: 'objective', reason: 'x' }, { stage_id: 'final', reason: 'y' }],
  },
};
const step = (over: Partial<AgentStep>): AgentStep => ({ id: 's', run_id: 'r', stage_id: 'final', action_key: 'recheck_stage', params: {}, status: 'succeeded', output: '', started_at: '2026-11-27T19:45:00Z', finished_at: null, ...over } as AgentStep);
const task = (over: Partial<ProjectTask>): ProjectTask => ({ id: 't', user_id: 'u', project_id: 'p', title: 'x', detail: '', stage: 'final', status: 'open', origin: 'system', origin_recommendation_id: null, created_at: '2026-11-27T19:40:00Z', resolved_at: null, ...over });

describe('the latest update (L-321)', () => {
  it('says what was recorded, which check is blocked and that the record is not to be acted on, apart from unrelated blocks', () => {
    const u = latestUpdate({
      events: [change],
      state: { stages: { objective: { status: 'complete' }, final: { status: 'stale', stale: { reason: 'y', since: AT, was: 'complete' } }, linden: { status: 'complete' } } },
      summary: { usable: [{ stageId: 'linden', kept: 'checked' }], redoing: [{ stageId: 'objective', state: 'updated', version: 4, by: 'go' }, { stageId: 'final', state: 'waiting' }], needsYou: [] },
      steps: [
        step({ params: { stage_id: 'objective' }, status: 'failed', output: "Couldn't finish repairing Objective: the new version still gives CAL-01. It is saved.", started_at: '2026-11-27T19:45:24Z' }),
        step({ params: { stage_id: 'objective' }, status: 'succeeded', started_at: '2026-11-27T19:57:20Z' }),
        step({ params: { stage_id: 'final' }, status: 'failed', output: "Couldn't finish repairing Final pack: the new version still gives CAL-01.", started_at: '2026-11-27T19:58:07Z' }),
        step({ stage_id: 'linden', action_key: 'evaluate_stage', status: 'failed', output: 'The check could not run.', started_at: '2026-11-27T19:59:00Z' }),
      ],
      tasks: [
        task({ id: 'a', status: 'dismissed', resolved_by: 'system', resolved_at: '2026-11-27T19:59:30Z' }),
        task({ id: 'b', status: 'done', resolved_by: 'system', resolved_at: '2026-11-27T19:59:31Z' }),
        task({ id: 'c', created_at: '2026-11-27T19:59:32Z' }),
        task({ id: 'd', status: 'dismissed', resolved_by: 'user', resolved_at: '2026-11-27T19:59:33Z' }),
      ],
      onHold: 2,
    })!;
    expect(u.what).toEqual(['Calder authorized a one-time exception for Alex Rivera only.']);
    expect(u.blocked).toEqual([
      { stageId: 'final', reason: "Couldn't finish repairing Final pack: the new version still gives CAL-01.", fromThisChange: true },
      { stageId: 'linden', reason: 'The check could not run.', fromThisChange: false },
    ]);
    expect(u.records).toEqual([
      { stageId: 'objective', state: 'redone', version: 4 },
      { stageId: 'final', state: 'waiting' },
      { stageId: 'linden', state: 'kept' },
    ]);
    expect(u.tasks).toEqual({ done: 1, retired: 1, added: 1, onHold: 2 });
  });

  it('is nothing before any change the user made', () => {
    expect(latestUpdate({ events: [], state: { stages: {} }, summary: null, steps: [], tasks: [], onHold: 0 })).toBeNull();
  });
});

describe('written, checked, approved, done in the world (L-321)', () => {
  const stage = { id: 'finalise', exit_criteria: [{ id: 'finalise.approved', label: 'I approve', check: 'manual', blocking: true }] } as never;
  const versions = [8, 9].map((n) => ({ id: `v${n}`, version_number: n }));

  it("museum: written v9, checked v8, approved v8, B2's delivery still open", () => {
    const line = stageStatusSummary({
      stage, versions, checkedVersionIds: new Set(['v8']), events: [],
      manualChecks: { 'finalise.approved': true }, manualCheckVersions: { 'finalise.approved': 'v8' },
      actionable: [task({ stage: 'finalise', title: 'Deliver carton B2 and record its acceptance.' })],
    });
    expect(line).toEqual({ written: 9, checked: 8, approved: 8, openInWorld: ['Deliver carton B2 and record its acceptance.'], openMore: 0 });
  });

  it("says Go's re-confirmation apart from the check, and nothing when all agree (L-408)", () => {
    const events = [{ type: 'criterion_committed', stage_id: 'finalise', payload: { reconfirmed: true, evidence_version_id: 'v9' } }] as never;
    // Re-confirmed by Go on v9 with no check of v9: "not checked · approved by Go v9", never "checked v9".
    const unchecked = stageStatusSummary({ stage, versions, checkedVersionIds: new Set(), events, manualChecks: { 'finalise.approved': true }, manualCheckVersions: { 'finalise.approved': 'v9' }, actionable: [] });
    expect(unchecked).toMatchObject({ written: 9, checked: null, goApproved: 9 });
    const same = stageStatusSummary({ stage, versions, checkedVersionIds: new Set(['v9']), events, manualChecks: { 'finalise.approved': true }, manualCheckVersions: { 'finalise.approved': 'v9' }, actionable: [] });
    expect(same).toBeNull();
  });
});

describe('a change with no fact lines still says what changed', () => {
  it('names a refreshed linked project, or the field', () => {
    const ref = { ...change, payload: { field: 'context', kind: 'context', origin: 'reference', reference: { id: 'r', name: 'Harborlight survey' }, affected: [] } } as WorkflowEvent;
    expect(latestUpdate({ events: [ref], state: { stages: {} }, summary: null, steps: [], tasks: [], onHold: 0 })?.what).toEqual(['Harborlight survey changed']);
    const constraints = { ...change, payload: { field: 'constraints', kind: 'constraint', before: 'a', after: 'b', affected: [] } } as WorkflowEvent;
    expect(latestUpdate({ events: [constraints], state: { stages: {} }, summary: null, steps: [], tasks: [], onHold: 0 })?.what).toEqual(['The constraints changed']);
  });
});

describe('changes entered one after another are one update (27 Nov, production pass)', () => {
  it('reads an exception entered as two requirements and a fact as one update', () => {
    const add = (at: string, line: string, prev: string) => ({
      type: 'brief_changed', stage_id: 'final', actor: 'user', created_at: at,
      payload: { kind: 'fact', field: 'facts', before: prev, after: `${prev}\n- ${line}`, affected: [{ stage_id: 'final', reason: 'x' }] },
    }) as WorkflowEvent;
    const events = [
      add('2026-11-27T19:00:00Z', 'Older change.', ''),
      add('2026-11-27T19:44:20Z', 'Requirement: One-time exception for Alex Rivera only.', '- Older change.'),
      add('2026-11-27T19:44:30Z', "Requirement: Alex Rivera's contact sheet stays internal.", '- Older change.\n- Requirement: One-time exception for Alex Rivera only.'),
      add('2026-11-27T19:44:40Z', 'For Alex Rivera, nothing has been sent.', "- Older change.\n- Requirement: One-time exception for Alex Rivera only.\n- Requirement: Alex Rivera's contact sheet stays internal."),
    ];
    const u = latestUpdate({ events, state: { stages: {} }, summary: null, steps: [], tasks: [], onHold: 0 })!;
    expect(u.at).toBe('2026-11-27T19:44:20Z');
    // Newest first (28 Nov): the change just made leads.
    expect(u.what).toEqual(['For Alex Rivera, nothing has been sent.', "Alex Rivera's contact sheet stays internal.", 'One-time exception for Alex Rivera only.']);
  });

  it('leads with a fact that reopened nothing, made minutes after another (a peer\'s Morrow rerun)', () => {
    const fact = (at: string, line: string, prev: string, affected: unknown[]) => ({
      type: 'brief_changed', stage_id: 'shortlist', actor: 'user', created_at: at,
      payload: { kind: 'fact', field: 'facts', before: prev, after: `${prev}\n- ${line}`, affected },
    }) as WorkflowEvent;
    const events = [
      fact('2026-11-27T21:39:00Z', 'Revised bids arrive Week 2 Tuesday.', '- A.', [{ stage_id: 'assess', reason: 'x' }]),
      fact('2026-11-27T21:42:34Z', 'D2: Elena approves the award to V-B Briar for $40,500 all-in.', '- A.\n- Revised bids arrive Week 2 Tuesday.', []),
    ];
    const u = latestUpdate({ events, state: { stages: {} }, summary: null, steps: [], tasks: [], onHold: 0 })!;
    expect(u.what[0]).toBe('D2: Elena approves the award to V-B Briar for $40,500 all-in.');
  });
});

// 28 Nov (Sean, Quartz; L-343): "Latest update showed 'Brief — redone, now v2.' I had to open Drafts to see
// what Go did with the rest … I want to be able to open the revised schedule and handoff, see that the
// notice is waiting on approval, and see that the stock checklist is still usable." And: "Latest update …
// left out Final pack v4 even though Go was asking me to approve it."
describe('the latest update names every record Go wrote after the change, by part', () => {
  const at = '2026-11-28T06:13:20Z';
  const q2: WorkflowEvent = { type: 'brief_changed', stage_id: 'brief', actor: 'user', created_at: at, payload: { kind: 'fact', field: 'facts', before: '- Launch: Tuesday', after: '- Launch: Tuesday\n- Confirmed decision Q2: the launch moves to Thursday December 10 at 11 a.m.', affected: [] } };
  const pack = (time: string, notice: string) => `# Pack\n## Schedule\n- Service at ${time}\n## Staff handoff\n- Staff at ${time}\n## Rider notice\n"${notice}"\n## Stock checklist\n- Count 24 bundles.`;
  const versions: Record<string, { version_number: number; created_at: string; content: string }[]> = {
    brief: [{ version_number: 1, created_at: '2026-11-28T06:12:50Z', content: 'Brief' }, { version_number: 2, created_at: '2026-11-28T06:14:00Z', content: 'Brief Q2' }],
    drafts: [{ version_number: 1, created_at: '2026-11-28T06:16:00Z', content: pack('11 a.m.', 'Launches Thursday 11 a.m.') }],
    pack: [
      { version_number: 3, created_at: '2026-11-28T06:00:00Z', content: pack('10 a.m.', 'Launches Tuesday 10 a.m.') },
      { version_number: 4, created_at: '2026-11-28T06:20:00Z', content: pack('11 a.m.', 'Launches Thursday 11 a.m.') },
    ],
  };
  const summary = {
    usable: [],
    redoing: [
      { stageId: 'brief', state: 'updated' as const, version: 2 },
      { stageId: 'drafts', state: 'updated' as const, version: 1 },
    ],
    needsYou: [{ kind: 'approval' as const, stageId: 'pack', text: 'I approve the finished launch pack' }],
  };

  it('a first draft written since is "written", not missing', () => {
    const u = latestUpdate({ events: [q2], state: { stages: {} } as never, summary, steps: [], tasks: [], onHold: 0, versions: (id) => versions[id] ?? [] });
    expect(u?.records.find((r) => r.stageId === 'drafts')).toMatchObject({ state: 'written', version: 1 });
    expect(u?.records.find((r) => r.stageId === 'brief')).toMatchObject({ state: 'redone', version: 2 });
  });

  it('Final pack v4, which Go asks to be approved, is listed with the parts that changed', () => {
    const u = latestUpdate({ events: [q2], state: { stages: {} } as never, summary, steps: [], tasks: [], onHold: 0, versions: (id) => versions[id] ?? [] });
    const pack4 = u?.records.find((r) => r.stageId === 'pack');
    expect(pack4).toMatchObject({ state: 'awaiting_approval', version: 4 });
  });

  it('a redone record says which parts changed and which are still usable', () => {
    const redone = { ...summary, redoing: [{ stageId: 'pack', state: 'updated' as const, version: 4 }], needsYou: [] };
    const u = latestUpdate({ events: [q2], state: { stages: {} } as never, summary: redone, steps: [], tasks: [], onHold: 0, versions: (id) => versions[id] ?? [] });
    expect(u?.records[0].parts).toEqual([
      { name: 'Schedule', state: 'revised' },
      { name: 'Staff handoff', state: 'revised' },
      { name: 'Rider notice', state: 'revised' },
      { name: 'Stock checklist', state: 'unchanged' },
    ]);
  });

  it('a record waiting for its update shows the decision it has not taken in', () => {
    const waiting = { usable: [], redoing: [{ stageId: 'brief', state: 'waiting' as const }], needsYou: [] };
    const u = latestUpdate({
      events: [q2], state: { stages: {} } as never, summary: waiting, steps: [], tasks: [], onHold: 0, versions: (id) => versions[id] ?? [],
      outdated: () => ({ stageId: 'brief', version: 1, later: [{ factId: 'f7', ids: ['D7'], statement: 'D7: The director withdraws D6.', at }], more: 0, carriedBy: null }),
    });
    expect(u?.records[0]).toMatchObject({ state: 'waiting', latest: { statement: 'D7: The director withdraws D6.', factId: 'f7' } });
  });
});

// L-483, Phase 7 hand pass on production: the 9:00 fact was added, then changed to 11:45 through the impact panel
// (an offer, then the take-up naming two of three stages). The card read "Recorded: The facts changed · … 11:45 a.m.
// on Saturday. · … 9:00 a.m. on Saturday.".
describe('a change taken up from the impact panel', () => {
  const ev = (created_at: string, payload: Record<string, unknown>): WorkflowEvent =>
    ({ type: 'brief_changed', actor: 'user', stage_id: null, created_at, payload }) as unknown as WorkflowEvent;
  const events = [
    ev('2026-12-08T02:58:40Z', { kind: 'fact', field: 'facts', before: '', after: '- The Willow Room opens at 9:00 a.m. on Saturday.', affected: [] }),
    ev('2026-12-08T02:59:49.049575Z', { kind: 'fact', field: 'facts', before: '- The Willow Room opens at 9:00 a.m. on Saturday.', after: '- The Willow Room opens at 11:45 a.m. on Saturday.', offered: true, affected: [], proposed: [] }),
    ev('2026-12-08T03:00:10Z', { kind: 'fact', field: 'facts', affected: [{ stage_id: 'staff_briefing', reason: 'r' }, { stage_id: 'draft_notice', reason: 'r' }], takes_up: '2026-12-08T02:59:49.049575+00:00', now_facts: ['The Willow Room opens at 11:45 a.m. on Saturday.'], not_updated: [{ stage_id: 'setup_plan', quote: 'q' }] }),
  ];

  it('says what it changed to, once, and not the fact it replaced', () => {
    const u = latestUpdate({ events, state: { stages: {} }, summary: null, steps: [], tasks: [], onHold: 0 });
    expect(u?.what).toEqual(['The Willow Room opens at 11:45 a.m. on Saturday.']);
  });
});

/** L-520, the client's Cedar Span (9 Dec): "Basis for the count — unchanged, still usable" was against a manual v2. */
describe('a revision is compared with the version the user approved, and says so', () => {
  const v = (n: number, at: string, content: string) => ({ version_number: n, created_at: at, content });
  const versions = [
    v(1, '2026-12-09T15:30:00Z', '## Steps\n\nStep 1 runs two days.\n\n## Basis for the count\n\nfour weekdays on'),
    v(2, '2026-12-09T16:24:32Z', '## Steps\n\nStep 1 runs two days.\n\n## Basis for the count\n\nfour days on'),
    v(3, '2026-12-09T19:50:00Z', '## Steps\n\nStep 1 runs two days.\n\n## Basis for the count\n\nfour days on'),
  ];
  const base = { events: [{ ...change, created_at: '2026-12-09T17:00:00Z' }], state: { stages: {} }, summary: { usable: [], redoing: [{ stageId: 'final', state: 'updated' as const, version: 3, by: 'go' as const }], needsYou: [] }, steps: [], tasks: [], onHold: 0, versions: () => versions };
  it('names the approved version it compares with', () => {
    const r = latestUpdate({ ...base, approvedVersion: () => 1 })!.records.find((x) => x.stageId === 'final')!;
    expect(r.against).toEqual({ version: 1, approved: true });
    expect(r.parts?.find((p) => p.name === 'Basis for the count')?.state).toBe('revised');
  });
  it('with no approval, the last version before the change, named', () => {
    const r = latestUpdate({ ...base, approvedVersion: () => null })!.records.find((x) => x.stageId === 'final')!;
    expect(r.against).toEqual({ version: 2, approved: false });
    expect(r.parts?.find((p) => p.name === 'Basis for the count')?.state).toBe('unchanged');
  });
});
