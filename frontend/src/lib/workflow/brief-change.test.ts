import { describe, expect, it } from 'vitest';

import { answeredOnStages, leftToGo, meaningOf, oneManuscriptRepair, openBriefChange, presentationOnly, settledChange, onlyFromTheChat, proposedChange } from './brief-change';
import { factsText } from './facts';
import { laterDoneStages, projectState } from './engine';
import { BOOK_V1 } from './templates/book.v1';
import { SINGLE_OUTPUT_V1 } from './templates/single-output.v1';
import type { WorkflowEvent, WorkflowState, WorkflowTemplate } from './types';
import type { Artifact, ArtifactVersion, ProjectFact } from '@/types/project';

const ev = (type: WorkflowEvent['type'], stage_id: string, created_at: string, extra: Partial<WorkflowEvent> = {}): WorkflowEvent => ({
  type, stage_id, actor: 'user', created_at, ...extra,
});
const done = [
  ev('stage_marked_complete', 'objective', '2026-10-06T10:00:00Z', { to_stage_id: 'audience', payload: { evidence_version_id: 'v1' } }),
  ev('stage_marked_complete', 'audience', '2026-10-06T10:01:00Z', { to_stage_id: 'positioning', payload: { evidence_version_id: 'v2' } }),
];

describe('a change to the brief (Sean, 5 Oct)', () => {
  it('punctuation, case, spacing and formatting are not a change of meaning', () => {
    expect(presentationOnly('Funding is secured through Q3 2026', '**Funding** is secured through Q3, 2026.')).toBe(true);
    expect(presentationOnly('Funding is secured.', 'Funding is pending.')).toBe(false);
    expect(presentationOnly('same', 'same')).toBe(false);
    expect(meaningOf('Margin — "short-term"!')).toBe('margin short term');
  });

  it('reopens only the stages it names, with why, and leaves the rest finished', () => {
    const state = projectState(BOOK_V1, [
      ...done,
      ev('brief_changed', 'positioning', '2026-10-06T11:00:00Z', {
        payload: { field: 'context', kind: 'fact', affected: [{ stage_id: 'audience', reason: "It relied on 'funding secured'." }, { stage_id: 'research', reason: 'not done' }] },
      }),
    ]);
    expect(state.stages.audience).toMatchObject({ status: 'stale', stale: { reason: "It relied on 'funding secured'.", was: 'completed_with_artifact' } });
    expect(state.stages.objective.status).toBe('completed_with_artifact');
    expect(state.stages.research?.status ?? 'not_started').toBe('not_started');
    expect(state.current_stage_id).toBe('positioning');
  });

  it('"keep them as they are" puts them back; finishing the stage again clears it too', () => {
    const changed = ev('brief_changed', 'positioning', '2026-10-06T11:00:00Z', { payload: { affected: [{ stage_id: 'audience', reason: 'r' }] } });
    const kept = projectState(BOOK_V1, [...done, changed, ev('brief_change_dismissed', 'positioning', '2026-10-06T11:05:00Z', { payload: { change_at: changed.created_at } })]);
    expect(kept.stages.audience.status).toBe('completed_with_artifact');
    expect(kept.stages.audience.stale).toBeUndefined();

    const open = projectState(BOOK_V1, [...done, changed]);
    expect(openBriefChange([...done, changed], open)).toMatchObject({ stageIds: ['audience'] });
    expect(openBriefChange([...done, changed], kept)).toBeNull();
  });

  it('a wording-only change reopens nothing', () => {
    const state = projectState(BOOK_V1, [...done, ev('brief_changed', 'positioning', '2026-10-06T11:00:00Z', { payload: { kind: 'wording', presentation_only: true, affected: [] } })]);
    expect(Object.values(state.stages).some((s) => s.status === 'stale')).toBe(false);
  });
});

describe('a saved revision of an earlier stage (H1b; Sean, 7 Oct, workshop)', () => {
  const finished = [
    ...done,
    ev('stage_marked_complete', 'positioning', '2026-10-06T10:02:00Z', { to_stage_id: 'research', payload: { evidence_version_id: 'v3' } }),
  ];
  const saved = ev('stage_version_saved', 'audience', '2026-10-07T09:00:00Z', {
    payload: { version_id: 'v2b', version_number: 2, prior_version_id: 'v2' },
  });

  it('reopens the done stages after it, naming the change, and nothing before it', () => {
    const state = projectState(BOOK_V1, [...finished, ev('stage_reopened', 'audience', '2026-10-07T08:59:00Z'), saved]);
    expect(state.stages.positioning).toMatchObject({
      status: 'stale',
      stale: { reason: 'Audience was changed (now v2) after this stage used it.', since: saved.created_at, was: 'completed_with_artifact' },
    });
    expect(state.stages.objective.status).toBe('completed_with_artifact');
    expect(state.stages.audience.status).toBe('in_progress');
    expect(state.stages.research.status).toBe('in_progress');
  });

  it('is what the recheck notice reports, and "keep them as they are" puts them back', () => {
    const state = projectState(BOOK_V1, [...finished, saved]);
    expect(openBriefChange([...finished, saved], state)).toEqual({ event: saved, stageIds: ['positioning'] });
    const kept = projectState(BOOK_V1, [...finished, saved, ev('brief_change_dismissed', 'research', '2026-10-07T09:05:00Z', { payload: { change_at: saved.created_at } })]);
    expect(kept.stages.positioning.status).toBe('completed_with_artifact');
  });

  it('laterDoneStages names only done work after the stage', () => {
    const state = projectState(BOOK_V1, finished);
    expect(laterDoneStages(BOOK_V1, state, 'audience')).toEqual(['positioning']);
    expect(laterDoneStages(BOOK_V1, state, 'positioning')).toEqual([]);
  });
});

describe('the notice survives a later change that reopened nothing new (8 Oct, production)', () => {
  it('shows the earlier change whose stages still wait', () => {
    const first = ev('brief_changed', 'positioning', '2026-10-08T10:00:00Z', { payload: { affected: [{ stage_id: 'audience', reason: 'price changed' }] } });
    const second = ev('brief_changed', 'positioning', '2026-10-08T10:01:00Z', { payload: { affected: [{ stage_id: 'audience', reason: 'again' }] } });
    const state = projectState(BOOK_V1, [...done, first]);
    // `second` names a stage that is already stale: nothing new reopened.
    expect(openBriefChange([...done, first, second], state)?.event).toBe(first);
  });
});

describe('a draft in progress is rechecked too (8 Oct, production)', () => {
  it('a save names the later draft in progress, and it is reopened', () => {
    const state0 = projectState(BOOK_V1, done);
    expect(laterDoneStages(BOOK_V1, state0, 'objective', new Set(['positioning']))).toEqual(['audience', 'positioning']);
    const saved = ev('stage_version_saved', 'objective', '2026-10-08T12:00:00Z', { payload: { version_number: 2, affected: ['audience', 'positioning'] } });
    const state = projectState(BOOK_V1, [...done, saved]);
    expect(state.stages.positioning).toMatchObject({ status: 'stale', stale: { was: 'in_progress' } });
    expect(state.stages.audience.status).toBe('stale');
  });

  it('a fact change reopens a named draft in progress', () => {
    const changed = ev('brief_changed', 'positioning', '2026-10-08T12:00:00Z', { payload: { affected: [{ stage_id: 'positioning', reason: 'It states $18' }] } });
    expect(projectState(BOOK_V1, [...done, changed]).stages.positioning.status).toBe('stale');
  });
});

describe('every reopened stage has the notice and its button (Sean, 14 Oct: "the go button for revisions doesn\'t show up sometimes")', () => {
  const three = [
    ...done,
    ev('stage_marked_complete', 'positioning', '2026-10-06T10:02:00Z', { to_stage_id: 'research', payload: { evidence_version_id: 'v3' } }),
  ];

  it('a return to an earlier stage', () => {
    const back = ev('stage_returned', 'research', '2026-10-14T09:00:00Z', { to_stage_id: 'audience' });
    const state = projectState(BOOK_V1, [...three, back]);
    const open = openBriefChange([...three, back], state);
    expect(open?.event).toBe(back);
    expect(open?.stageIds).toEqual(['positioning']);
    expect(open?.reasons?.positioning).toBe('The work went back to Audience after this stage used it.');
  });

  it('an earlier stage completed again on another version', () => {
    const again = ev('stage_marked_complete', 'audience', '2026-10-14T09:00:00Z', { payload: { evidence_version_id: 'v2c' } });
    const events = [...three, ev('stage_reopened', 'audience', '2026-10-14T08:59:00Z'), again];
    const state = projectState(BOOK_V1, events);
    expect(state.stages.positioning.status).toBe('stale');
    expect(openBriefChange(events, state)).toMatchObject({ event: again, stageIds: ['positioning'] });
  });

  it('names stages still waiting from an earlier change beside the latest', () => {
    const fact = ev('brief_changed', 'research', '2026-10-14T09:00:00Z', { payload: { field: 'facts', affected: [{ stage_id: 'objective', reason: 'a' }] } });
    const back = ev('stage_returned', 'research', '2026-10-14T08:00:00Z', { to_stage_id: 'audience' });
    const events = [...three, back, fact];
    const open = openBriefChange(events, projectState(BOOK_V1, events));
    expect(open).toMatchObject({ event: fact, stageIds: ['objective'], alsoWaiting: ['positioning'] });
  });
});

describe('"Updated and checked", the last step (Sean, 14 Oct, SUMMIT)', () => {
  const fact = ev('brief_changed', 'positioning', '2026-10-14T09:00:00Z', { payload: { field: 'facts', affected: [{ stage_id: 'audience', reason: 'spend changed' }] } });
  const now = Date.parse('2026-10-14T10:00:00Z');

  it('is reached once every stage the change reopened is finished again after it', () => {
    const waiting = [...done, fact];
    expect(settledChange(waiting, projectState(BOOK_V1, waiting), now)).toBeNull();
    const repaired = [...waiting, ev('stage_marked_complete', 'audience', '2026-10-14T09:05:00Z', { actor: 'system', payload: { evidence_version_id: 'v2r' } })];
    expect(settledChange(repaired, projectState(BOOK_V1, repaired), now)).toMatchObject({ event: fact, stageIds: ['audience'] });
    expect(settledChange(repaired, projectState(BOOK_V1, repaired), now + 13 * 3600_000)).toBeNull();
  });

  it('is not reached when the user kept the work as it was', () => {
    const kept = [...done, fact, ev('brief_change_dismissed', 'positioning', '2026-10-14T09:01:00Z', { payload: { change_at: fact.created_at } })];
    expect(settledChange(kept, projectState(BOOK_V1, kept), now)).toBeNull();
  });
});

describe('an answer given to Go is left to Go on the stage it was asked from (4 Nov)', () => {
  const fact = (id: string, statement: string, source_ref: Record<string, unknown>, extra: Partial<ProjectFact> = {}): ProjectFact => ({
    id, project_id: 'p', user_id: 'u', statement, subject: null, kind: 'fact', source_kind: 'user_edit', source_ref,
    accepted_by: 'user', agent_run_id: null, supersedes: null, retired_at: null, retired_reason: null, created_at: '2026-11-04T14:02:34Z', ...extra,
  });
  const brief = fact('f1', 'The participant count is 24, replacing 18.', {}, { kind: 'requirement' });
  // The production fact, as answerAsFact recorded it.
  const answer = fact('f2', 'Decided by the user — asked "Do you approve this current version as the finished proposal?", answered: Make it shorter to leave room under 650 words', {
    via: 'go answer', run_id: 'r1', step_id: 's7', stage_id: 'final_proposal',
  });

  it('names the stage of an answer that is all the change added', () => {
    expect([...answeredOnStages(factsText([brief]), [brief, answer])!]).toEqual(['final_proposal']);
  });

  it('judges everywhere when the user added a fact of their own too, or nothing was added', () => {
    const own = fact('f3', 'The budget is $1,500.', { via: 'facts panel' });
    expect(answeredOnStages(factsText([brief]), [brief, answer, own])).toBeNull();
    expect(answeredOnStages(factsText([brief]), [brief, own])).toBeNull();
    expect(answeredOnStages(factsText([brief, answer]), [brief, answer])).toBeNull();
    // Retiring a fact is not an answer either.
    expect(answeredOnStages(factsText([brief, answer]), [{ ...brief, retired_at: '2026-11-04T15:00:00Z' }, answer])).toBeNull();
  });

  it('the judged stages keep everything but the stage the answer was given on', () => {
    // The production judgments: "Make it shorter…" (14:02) named Final proposal
    // alone; "make Section 7 a single sentence", judged with Final proposal
    // hidden (#483), named the stages before it (16:36).
    const shorter = [{ stage_id: 'final_proposal', reason: 'The user asked for it to be shortened.' }];
    expect(leftToGo(shorter, new Set(['final_proposal']))).toEqual({ affected: [], left: ['final_proposal'] });
    const figures = [{ stage_id: 'option_pricing', reason: 'Priced for 18.' }, { stage_id: 'final_proposal', reason: 'Built on 18.' }];
    expect(leftToGo(figures, new Set(['final_proposal']))).toEqual({ affected: [figures[0]], left: ['final_proposal'] });
    expect(leftToGo(figures, null)).toEqual({ affected: figures, left: [] });
  });

  it('an answer recorded without its stage is judged everywhere', () => {
    const loose = fact('f4', 'Decided by the user — answered: yes', { via: 'go answer', run_id: 'r1' });
    expect(answeredOnStages(factsText([brief]), [brief, loose])).toBeNull();
  });
});

describe('a fact recorded from a side-chat reply is offered, not applied (5 Nov, a rollout pack)', () => {
  const fact = (statement: string, source_kind: string, via?: string) => ({ statement, kind: 'fact', source_kind, source_ref: via ? { via } : {}, retired_at: null, created_at: '2026-11-05T21:58:19Z' }) as never;

  it('when every fact added came from the chat', () => {
    const before = '';
    expect(onlyFromTheChat(before, [fact('An agent says it moved the date.', 'chat', 'side chat')])).toBe(true);
  });

  it('not one typed into the facts panel or given with "Change it", which reopen at once', () => {
    expect(onlyFromTheChat('', [fact('The budget is $12,000.', 'user_edit')])).toBe(false);
    expect(onlyFromTheChat('', [fact('From chat.', 'chat', 'side chat'), fact('By hand.', 'user_edit')])).toBe(false);
  });

  it('not what the start conversation brought in', () => {
    expect(onlyFromTheChat('', [fact('From the start.', 'chat', 'front door')])).toBe(false);
  });

  it('not when nothing was added', () => {
    expect(onlyFromTheChat('', [])).toBe(false);
  });

  const offered = { type: 'brief_changed', stage_id: 'pack', created_at: '2026-11-05T21:58:29Z', payload: { affected: [], proposed: [{ stage_id: 'pack', reason: 'It says the drafts are unsent.' }] } } as never;

  it('stays offered until the user decides', () => {
    expect(proposedChange([offered])).toEqual({ at: '2026-11-05T21:58:29Z', stageId: 'pack', affected: [{ stage_id: 'pack', reason: 'It says the drafts are unsent.' }] });
  });

  it('is gone once taken up, or kept on record', () => {
    expect(proposedChange([offered, { type: 'brief_changed', stage_id: 'pack', created_at: '2026-11-05T21:59:00Z', payload: { takes_up: '2026-11-05T21:58:29Z', affected: [] } } as never])).toBeNull();
    expect(proposedChange([offered, { type: 'brief_change_dismissed', stage_id: 'pack', created_at: '2026-11-05T21:59:00Z', payload: { change_at: '2026-11-05T21:58:29Z' } } as never])).toBeNull();
  });

  it('reopens nothing while it is offered', () => {
    const state = projectState(SINGLE_OUTPUT_V1, [
      { type: 'stage_marked_complete', stage_id: 'input', created_at: '2026-11-05T21:00:00Z' } as never,
      { ...(offered as object), stage_id: 'input', payload: { affected: [], proposed: [{ stage_id: 'input', reason: 'x' }] } } as never,
    ]);
    expect(state.stages.input?.status).not.toBe('stale');
  });
});

describe('a reopen reason names the version the stage is at now (8 Nov, production: "v6" beside a current v7)', () => {
  it('follows later saves of the same stage, and keeps when the stage was first reopened', () => {
    const template = { key: 'x', stages: ['plan', 'docs'].map((id) => ({ id, label: id === 'plan' ? 'Core plan' : 'Documents', renderer: 'prose', exit_criteria: [], transitions: {} })) } as unknown as WorkflowTemplate;
    const ev = (type: string, stage_id: string, created_at: string, payload: Record<string, unknown> = {}) => ({ type, stage_id, created_at, payload, actor: 'user' }) as unknown as WorkflowEvent;
    const events = [
      ev('stage_marked_complete', 'plan', '2026-11-07T01:00:00Z'),
      ev('stage_marked_complete', 'docs', '2026-11-07T02:00:00Z'),
      ev('stage_version_saved', 'plan', '2026-11-07T03:00:00Z', { version_number: 6 }),
      ev('stage_version_saved', 'plan', '2026-11-07T04:00:00Z', { version_number: 7 }),
    ];
    const stale = projectState(template, events).stages.docs.stale;
    expect(stale?.reason).toBe('Core plan was changed (now v7) after this stage used it.');
    expect(stale?.since).toBe('2026-11-07T03:00:00Z');
  });
});

// 28 Nov (Sean, Helix Birch; L-339): "Birch correctly marked the brief Awaiting recheck, but the
// warning itself said the role was now remote after D5 had already restored Milwaukee relocation."
describe('a stage waiting for its recheck takes the latest change\'s reason', () => {
  it('D5 replaces D3\'s reason; the change it waits on is still the first', () => {
    const d3 = ev('brief_changed', 'positioning', '2026-11-28T07:28:43Z', { payload: { affected: [{ stage_id: 'audience', reason: 'It does not reflect the role now being remote within Central time.' }] } });
    const d5 = ev('brief_changed', 'positioning', '2026-11-28T07:30:20Z', { payload: { affected: [{ stage_id: 'audience', reason: 'D5 restores Milwaukee relocation; the brief still describes the D3 remote role.' }] } });
    const state = projectState(BOOK_V1, [...done, d3, d5]);
    expect(state.stages.audience.status).toBe('stale');
    expect(state.stages.audience.stale?.reason).toMatch(/^D5 restores Milwaukee relocation/);
    expect(state.stages.audience.stale?.since).toBe('2026-11-28T07:28:43Z');
    expect(openBriefChange([...done, d3, d5], state)?.event).toBe(d3);
  });

  it('a later change with no reason leaves the reason it had', () => {
    const d3 = ev('brief_changed', 'positioning', '2026-11-28T07:28:43Z', { payload: { affected: [{ stage_id: 'audience', reason: 'remote now' }] } });
    const later = ev('brief_changed', 'positioning', '2026-11-28T07:31:00Z', { payload: { affected: [{ stage_id: 'audience' }] } });
    expect(projectState(BOOK_V1, [...done, d3, later]).stages.audience.stale?.reason).toBe('remote now');
  });
});

describe('a change to the chapters is made once, in the latest stage that holds them', () => {
  const holder = { artifact: { id: 'a-drafting', stage_id: 'drafting', long_form: { outline: [] } } as unknown as Artifact, versions: [{ id: 'v-d', content: 'old' } as ArtifactVersion] };
  const own = (id: string) => ({ artifact: { id: `a-${id}`, stage_id: id, long_form: null } as unknown as Artifact, versions: [{ id: `v-${id}`, content: 'text' } as ArtifactVersion] });
  const bundles = { drafting: holder, revision: own('revision'), critique: own('critique'), editing: own('editing') };
  const done = (ids: string[], open: Record<string, string> = {}) =>
    ({ stages: Object.fromEntries(BOOK_V1.stages.map((s) => [s.id, { status: open[s.id] ?? (ids.includes(s.id) ? 'complete' : 'pending') }])) }) as unknown as WorkflowState;
  const finished = done(['drafting', 'continuity', 'revision', 'critique', 'fact_check', 'editing']);
  // 8 Dec, production pass on a two-scene book: the answer at Go's question reopened Revision and Editing.
  const revision = { stage_id: 'revision', reason: "Its Scene Two text still has all three moments where Tomas notices his warmth merging with the stranger's, and the user now requires the middle one to be cut." };
  const editing = { stage_id: 'editing', reason: 'Your requirement names Editing: "…Should the novel go back to Editing to make that cut, or finish as it stands?"' };

  it('reopens only the latest, with every reason', () => {
    expect(oneManuscriptRepair([revision, editing], BOOK_V1, bundles, finished)).toEqual([{ stage_id: 'editing', reason: `${editing.reason} ${revision.reason}` }]);
  });

  it('moves an earlier stage judged on its own older version to the latest finished one', () => {
    expect(oneManuscriptRepair([revision], BOOK_V1, bundles, finished)).toEqual([{ stage_id: 'editing', reason: revision.reason }]);
  });

  it('leaves a review stage, and an earlier stage whose later one is not finished, as they are', () => {
    const critique = { stage_id: 'critique', reason: 'It quotes the cut line.' };
    expect(oneManuscriptRepair([revision, critique], BOOK_V1, bundles, done(['drafting', 'continuity', 'revision', 'critique'], { editing: 'in_progress' }))).toEqual([revision, critique]);
  });

  it('keeps a stage with a manuscript of its own on its own', () => {
    const separate = { ...bundles, editing: { ...own('editing'), artifact: { id: 'a-editing', stage_id: 'editing', long_form: { outline: [] } } as unknown as Artifact } };
    expect(oneManuscriptRepair([revision], BOOK_V1, separate, finished)).toEqual([revision]);
  });
});

describe('an answer that settled findings leaves their stages, and the text before them, to Go (8 Dec hand pass)', () => {
  // A test story on production (360de522): the fact the list of what is waiting recorded, word for word.
  const answer: ProjectFact = {
    id: '47c66ad1', project_id: 'p', user_id: 'u', kind: 'fact', source_kind: 'user_edit', subject: null,
    statement: 'Decided by the user — asked "Should the story show early that Tomas works on the quay, so the lamp-switching at the end follows from his job, or should his role stay unstated until the last sentence?", answered: Show his job early by extending the tide-tables sentence, e.g. "at the start of every shift',
    source_ref: {
      question: 'Should the story show early that Tomas works on the quay, so the lamp-switching at the end follows from his job, or should his role stay unstated until the last sentence?',
      row_ids: ['continuity_check::i3', 'critique::i3'], run_id: '3c10c42d', stage_id: 'continuity_check', via: 'go answer',
    },
    accepted_by: 'user', agent_run_id: null, supersedes: null, retired_at: null, retired_reason: null, created_at: '2026-12-08T21:42:43Z',
  };
  const order = ['my_draft', 'continuity_check', 'critique', 'revision', 'final_review'];
  // The stages' renderers: prose, review, review, prose, prose.
  const writers = new Set(['my_draft', 'revision', 'final_review']);
  // What the change judge said on production (seq 9).
  const judged = [
    { stage_id: 'my_draft', reason: "The draft leaves Tomas's job unstated, with only the tide-tables sentence as a hint, and the user has now decided that sentence should be extended to show early that he works on the quay." },
    { stage_id: 'critique', reason: "It deferred its point that the tide-tables sentence is the only hint at Tomas's role, and the user has now settled that question by choosing to show his job early in that sentence." },
  ];

  it('nothing is reopened: the rows were settled where they are, and Revision writes the change', () => {
    const on = answeredOnStages('', [answer], order, writers)!;
    expect([...on].sort()).toEqual(['continuity_check', 'critique', 'my_draft']);
    expect(leftToGo(judged, on)).toEqual({ affected: [], left: ['my_draft', 'critique'] });
  });

  it('with no stage after the reviews that writes, the text before them is judged as before', () => {
    const on = answeredOnStages('', [answer], ['my_draft', 'continuity_check', 'critique'], new Set(['my_draft']))!;
    expect([...on].sort()).toEqual(['continuity_check', 'critique']);
    expect(leftToGo(judged, on).affected.map((a) => a.stage_id)).toEqual(['my_draft']);
  });

  it('an answer that settled no rows is left on its own stage only, as before', () => {
    const plain = { ...answer, source_ref: { ...answer.source_ref, row_ids: undefined } };
    expect([...answeredOnStages('', [plain], order, writers)!]).toEqual(['continuity_check']);
  });
});

describe('an answer given to a finding it does not settle is still answered on that review (8 Dec, next hand pass)', () => {
  // A test story on production (994880d5): the fact recorded for an answer to Critique c1 in the list of what is
  // waiting. The settle check left c1 open (it says the text is wrong; only the revision can close it), so the fact
  // named no rows, and the change judge reopened My draft and Continuity check.
  const answer: ProjectFact = {
    id: 'f-c1', project_id: 'p', user_id: 'u', kind: 'fact', source_kind: 'user_edit', subject: 'Decision',
    statement: "Decided by the user — asked \"\"It was midnight now, though the clock still said 11:10, and Tomas understood at last that the key was really about how strangers leave their warmth in us without ever knowing it.\" The clause from \"and Tomas understood\" states the theme outright. \"Really about\" and \"us\" turn a character beat into the author's commentary. — This breaks your rule against stating the theme. It also undercuts the ending: the final sentence already carries this meaning through the key against his chest. An editor will mark the clause as telling the reader what to feel one line before the story shows it. — Proposed\", answered: Rewrite it, don't cut it: keep \"It was midnight now, though the clock still said 11:10,\" and replace the rest with something Tomas does with the key, without naming what it means.",
    source_ref: { question: "\"It was midnight now, though the clock still said 11:10, and Tomas understood at last that the key was really about how strangers leave their warmth in us without ever knowing it.\" The clause from \"and Tomas understood\" states the theme outright. \"Really about\" and \"us\" turn a character beat into the author's commentary. — This breaks your rule against stating the theme. It also undercuts the ending: the final sentence already carries this meaning through the key against his chest. An editor will mark the clause as telling the reader what to feel one line before the story shows it. — Proposed", run_id: '1d815206', stage_id: 'critique', via: 'go answer', about_row_ids: ['critique::c1'] },
    accepted_by: 'user', agent_run_id: null, supersedes: null, retired_at: null, retired_reason: null, created_at: '2026-12-08T23:12:54Z',
  };
  const order = ['my_draft', 'continuity_check', 'critique', 'revision', 'final_review'];
  const writers = new Set(['my_draft', 'revision', 'final_review']);
  // What the change judge said on production (seq 8).
  const judged = [
    { stage_id: 'my_draft', reason: 'The draft contains the sentence ending "and Tomas understood at last that the key was really about how strangers leave their warmth in us", which the user has now decided must be rewritten as an action with the key.' },
    { stage_id: 'continuity_check', reason: "It accepted the original midnight/11:10 sentence and checked where the key is, but has not seen the replacement action with the key, which could clash with the key's position elsewhere in the story." },
  ];

  it('the text before the review is left: Revision writes the decision', () => {
    const on = answeredOnStages('', [answer], order, writers)!;
    expect([...on].sort()).toEqual(['continuity_check', 'critique', 'my_draft']);
    expect(leftToGo(judged, on)).toEqual({ affected: [], left: ['my_draft', 'continuity_check'] });
  });

  it('without the rows it was given to, the earlier stages are judged as before', () => {
    const bare = { ...answer, source_ref: { ...answer.source_ref, about_row_ids: undefined } };
    expect(leftToGo(judged, answeredOnStages('', [bare], order, writers)!).affected.map((a) => a.stage_id)).toEqual(['my_draft', 'continuity_check']);
  });
});

describe('a brief that names every stage as a section does not make the text before a review judged again (8 Dec)', () => {
  // The same test story (994880d5), a second answer to c1 after #986: "Sections in the user's order: My draft (kept
  // exactly as I wrote it), Continuity check, Critique, Revision, Final review" made every stage a record, and #978
  // judged records as before, so My draft and Continuity check were reopened again (seq 16).
  const answer: ProjectFact = {
    id: 'f-c1b', project_id: 'p', user_id: 'u', kind: 'fact', source_kind: 'user_edit', subject: 'Decision',
    statement: "Decided by the user — asked \"\"It was midnight now, though the clock still said 11:10, and Tomas understood at last that the key was really about how strangers leave their warmth in us without ever knowing it.\" The clause from \"and Tomas understood\" states the theme outright. \"Really about\" and \"us\" turn a character beat into the author's commentary. — This breaks your rule against stating the theme. It also undercuts the ending: the final sentence already carries this meaning through the key against his chest. An editor will mark the clause as telling the reader what to feel one line before the story shows it. — Proposed\", answered: In that sentence keep the key in his hand: he closes his fingers over it under the stopped clock. He only puts it in his coat in the last sentence.",
    source_ref: {"about_row_ids": ["critique::c1"], "row_ids": ["critique::c1"], "run_id": "1d815206-665a-4a2f-951c-340e91652abe", "stage_id": "critique", "via": "go answer"},
    accepted_by: 'user', agent_run_id: null, supersedes: null, retired_at: null, retired_reason: null, created_at: '2026-12-08T23:25:33Z',
  };
  const order = ['my_draft', 'continuity_check', 'critique', 'revision', 'final_review'];
  const writers = new Set(['my_draft', 'revision', 'final_review']);
  const judged = [
    { stage_id: 'my_draft', reason: "The draft's midnight sentence and ending must now keep the key in Tomas's hand, with his fingers closing over it under the stopped clock, and put it in his coat only in the last sentence." },
    { stage_id: 'continuity_check', reason: "It tracked where the key is from sentence to sentence, including 'the key closing in his hand', and has not checked the new rule that the key stays in hand until the final sentence." },
  ];

  it('nothing before Critique is reopened', () => {
    expect(leftToGo(judged, answeredOnStages('', [answer], order, writers)!)).toEqual({ affected: [], left: ['my_draft', 'continuity_check'] });
  });
});
