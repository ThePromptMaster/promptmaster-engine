/**
 * A choice the document leaves open for the user, asked before its approval (L-422). A client's Marsh
 * Point (3 Dec): Go asked "I approve this handoff as it stands" while the handoff asked which source
 * governs; his acceptance test is that Go asks "Source A, Dock 2 at 10:00 a.m. Central, or Source B,
 * Dock 4 at 2:00 p.m. Central?", records the answer, and asks the approval of the version that records it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectFact } from '@/types/project';
import { answeredOpenChoice, cachedOpenChoice, forgetOpenChoices, mayAskOpenChoice, openChoiceAsFact, openChoiceNeed, openChoiceOn, openChoiceReason, type OpenChoice, choiceMadeOn } from './open-choice';
import { needStillHolds, type NeedsUser } from './needs';

const tick = (over: Partial<Extract<NeedsUser, { kind: 'tick_criterion' }>> = {}): NeedsUser => ({
  kind: 'tick_criterion', stageId: 'final_handoff', criterionId: 'final_handoff.approved', label: 'I approve this final handoff as it stands',
  authority: 'reserved', checkedVersionId: 'v4', ...over,
});
const stage = { id: 'final_handoff', renderer: 'prose' };
const head = { id: 'v4', content: '## 4. Decision required\n\n**Which source governs the pickup dock and time: Source A or Source B?**' };

const MARSH: OpenChoice = {
  stageId: 'final_handoff', versionId: 'v4',
  question: 'Source A, Dock 2 at 10:00 a.m. Central, or Source B, Dock 4 at 2:00 p.m. Central?',
  options: [
    { label: 'Source A governs: Dock 2 at 10:00 a.m. Central', quote: 'Dock 2, 10:00 a.m. Central, December 10, 2026' },
    { label: 'Source B governs: Dock 4 at 2:00 p.m. Central', quote: 'Dock 4, 2:00 p.m. Central, December 10, 2026' },
  ],
  keptBy: 'ask me which source governs before treating either pair as confirmed',
};

const fact = (over: Partial<ProjectFact>): ProjectFact => ({
  id: 'f1', project_id: 'p', user_id: 'u', statement: 'x', subject: 'Decision', kind: 'fact', source_kind: 'user_edit',
  source_ref: null, supersedes: null, retired_at: null, retired_reason: null, created_at: '2026-12-04T00:00:00Z', ...over,
} as ProjectFact);

describe('when an open choice is read', () => {
  it('reads one before the user’s own plain sign-off on a written stage', () => {
    expect(mayAskOpenChoice(tick(), stage, head)).toBe(true);
  });
  it('never for a routine approval, a choice-worded one, a table, or an empty stage', () => {
    expect(mayAskOpenChoice(tick({ authority: undefined }), stage, head)).toBe(false);
    expect(mayAskOpenChoice(tick({ label: 'I choose which source governs' }), stage, head)).toBe(false);
    expect(mayAskOpenChoice(tick(), { id: 'final_handoff', renderer: 'review' }, head)).toBe(false);
    expect(mayAskOpenChoice(tick(), stage, { id: 'v4', content: '  ' })).toBe(false);
    expect(mayAskOpenChoice(tick({ stageId: 'pickup_handoff' }), stage, head)).toBe(false);
    expect(mayAskOpenChoice({ kind: 'answer_question', question: 'x' }, stage, head)).toBe(false);
  });
});

describe('the stop that asks it', () => {
  it('asks the choice with its options, says the approval is separate, and carries what it settles', () => {
    const need = openChoiceNeed(MARSH, 'Final handoff');
    expect(need).toMatchObject({
      kind: 'answer_question',
      choices: ['Source A governs: Dock 2 at 10:00 a.m. Central', 'Source B governs: Dock 4 at 2:00 p.m. Central'],
      openChoice: { stageId: 'final_handoff', versionId: 'v4', keptBy: MARSH.keptBy },
    });
    if (need.kind !== 'answer_question') throw new Error();
    expect(need.question.startsWith('Source A, Dock 2 at 10:00 a.m. Central, or Source B')).toBe(true);
    expect(need.question).toContain('Approving the document is asked separately, of the version that records it.');
  });
  it('explains an option the text shows failing a requirement, and does not offer it', () => {
    const need = openChoiceNeed({
      ...MARSH, question: 'Approve the $410 exception or hold the $1,750 cap?',
      options: [
        { label: 'A. Approve the $410 exception', quote: 'Approve $410 above the $1,750 cap', fails: { requirement: 'Total budget cap $1,750.', quote: 'exceeds the $1,750 cap by $410' } },
        { label: 'B. Hold the $1,750 cap', quote: 'Keep the budget at $1,750' },
      ],
    }, 'Final plan');
    if (need.kind !== 'answer_question') throw new Error();
    expect(need.choices).toEqual(['B. Hold the $1,750 cap']);
    expect(need.question).toContain('A. Approve the $410 exception is not offered: Final plan shows it fails "Total budget cap $1,750"');
  });
  it('ends once the stage holds a newer version, and is asked of that one', () => {
    const need = { ...openChoiceNeed(MARSH, 'Final handoff'), onStage: 'final_handoff' } as NeedsUser;
    const input = { facts: { headVersionId: 'v5' }, state: { stages: {} }, currentStageId: 'final_handoff', objective: 'x' } as unknown as Parameters<typeof needStillHolds>[1];
    expect(needStillHolds(need, input)).toBe(false);
    expect(needStillHolds(need, { ...input, facts: { headVersionId: 'v4' } } as typeof input)).toBe(true);
  });
});

describe('the answer', () => {
  const asked = { stageId: 'final_handoff', versionId: 'v4', options: MARSH.options.map((o) => o.label), keptBy: MARSH.keptBy };
  it('is the user’s decision of record, never an approval', () => {
    const f = openChoiceAsFact(openChoiceNeed(MARSH, 'Final handoff').kind === 'answer_question' ? (openChoiceNeed(MARSH, 'Final handoff') as { question: string }).question : '', 'Source B governs: Dock 4 at 2:00 p.m. Central', asked, { run_id: 'r1', step_id: 's1' });
    expect(f).toMatchObject({ kind: 'fact', subject: 'Decision', source_kind: 'user_edit' });
    expect(f!.statement).toBe('Decided by the user — asked "Source A, Dock 2 at 10:00 a.m. Central, or Source B, Dock 4 at 2:00 p.m. Central?", answered: Source B governs: Dock 4 at 2:00 p.m. Central');
    expect(f!.source_ref).toMatchObject({ via: 'go answer', open_choice: true, stage_id: 'final_handoff', version_id: 'v4', options: asked.options });
    expect(f!.source_ref).not.toHaveProperty('criterion_id');
  });
  it('is found again, so the same choice is never asked twice', () => {
    const f = fact({ statement: 'Decided by the user — asked …, answered: Source B', source_ref: { open_choice: true, stage_id: 'final_handoff', options: asked.options } });
    expect(answeredOpenChoice([f], 'final_handoff', MARSH.options)?.id).toBe('f1');
    expect(answeredOpenChoice([f], 'pickup_handoff', MARSH.options)).toBeNull();
    expect(answeredOpenChoice([{ ...f, retired_at: '2026-12-04T01:00:00Z' }], 'final_handoff', MARSH.options)).toBeNull();
    expect(answeredOpenChoice([f], 'final_handoff', [{ label: 'Venue X' }, { label: 'Venue Y' }])).toBeNull();
  });
  it('tells the revision to write it in and never to say the document is approved', () => {
    const why = openChoiceReason(MARSH.question, 'Source B');
    expect(why).toContain('"Source B"');
    expect(why).toContain('Never write that the document is approved');
  });
});

describe('reading it once per version', () => {
  beforeEach(() => forgetOpenChoices());
  it('reads once, keeps what it read, and treats a failure as no choice', async () => {
    const fetch = vi.fn().mockResolvedValue({ question: MARSH.question, kept_by: MARSH.keptBy, options: MARSH.options });
    expect(await openChoiceOn('final_handoff', 'v4', fetch)).toMatchObject({ question: MARSH.question });
    await openChoiceOn('final_handoff', 'v4', fetch);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(cachedOpenChoice('final_handoff', 'v4')?.options).toHaveLength(2);
    expect(await openChoiceOn('final_handoff', 'v5', () => Promise.reject(new Error('down')))).toBeNull();
    expect(await openChoiceOn('final_handoff', 'v6', async () => ({ question: 'x', kept_by: '', options: MARSH.options.slice(0, 1) }))).toBeNull();
  });
});

describe('the approval asked after a choice says the choice is in the version (L-433)', () => {
  it('reads the choice made on that stage', () => {
    const fact = { id: 'f', statement: 'Decided by the user', created_at: '2026-12-05T12:13:39Z', retired_at: null, source_ref: { open_choice: true, stage_id: 'final_handoff', choice: 'Source B, signed carrier dispatch confirmation: Dock 4 at 2:00 p.m. Central' } } as never;
    expect(choiceMadeOn([fact], 'final_handoff')).toBe('Source B, signed carrier dispatch confirmation: Dock 4 at 2:00 p.m. Central');
    expect(choiceMadeOn([fact], 'handoff_draft')).toBeNull();
  });
  it('and a decision approval given on that stage by choosing an option', () => {
    const fact = { id: 'g', statement: 'Decided by the user', created_at: '2026-12-05T15:10:00Z', retired_at: null, source_ref: { criterion_id: 'final_handoff.decision', choice: 'Source B governs: Dock 4, 2:00 p.m. Central' } } as never;
    expect(choiceMadeOn([fact], 'final_handoff')).toBe('Source B governs: Dock 4, 2:00 p.m. Central');
    expect(choiceMadeOn([fact], 'final')).toBeNull();
  });
  it('the card says what ticking means', async () => {
    const { describeNeed } = await import('./needs');
    const need = { kind: 'tick_criterion', stageId: 'final_handoff', criterionId: 'final_handoff.approved', label: 'I approve this handoff as it stands, with the pickup left unconfirmed', authority: 'reserved', choiceMade: 'Source B' } as never;
    expect(describeNeed(need, (id) => id).message).toContain('You chose: Source B. This version records it.');
  });
});
