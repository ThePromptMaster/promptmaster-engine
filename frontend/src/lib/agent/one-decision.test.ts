/**
 * L-479, the client's Amber Compass (6 Dec), from production: Go asked whether to cut the line Continuity i13 and
 * Critique i8 both quote; the answer was "Yes, cut them". Nothing read it as a decision, Final review i4 quoting
 * the same lines stayed open, Go asked a second question to record both findings, the handoff listed the cut as
 * still open, and the closing review carried confirmations ("The departure is now completed on the page") as fixes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const agentTriage = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { agentTriage: (...a: unknown[]) => agentTriage(...a) } }));
vi.mock('@/lib/workflow/conflict-trail', () => ({ findInstructionConflicts: async () => [] }));

import amber from './__fixtures__/amber-compass-rows.json';
import manuscripts from '@/lib/workflow/__fixtures__/amber-compass-manuscripts.json';
import { askedChange, choiceEffects, decisionsFromAnswer } from './left-to-go';
import { rowsQuotingSame } from './same-wording';
import { performStep, type PerformContext } from './perform';
import { LEFT_TO_GO_STEP } from './actions';
import { BOOK_V1 } from '@/lib/workflow';
import { carriedForward } from '@/lib/export/project-export';
import { documentText } from '@/lib/workflow/digest';
import { progressCaptionText } from '@/lib/workflow/engine';
import { addressedInText } from '@/lib/workflow/quoted-wording';
import { itemSchemaFor, parseItems, positiveVerdict, serializeItems, type StageItem } from '@/lib/workflow/stage-artifact';

const stage = (id: string) => BOOK_V1.stages.find((s) => s.id === id)!;
const v = (stageId: string, n: number, items: unknown[]) => ({ id: `${stageId}-v${n}`, version_number: n, content: serializeItems(items as StageItem[]), source_operation: 'agent_revise', created_at: '2026-12-06T21:12:00Z' });
const bundles = () => ({
  continuity: { artifact: null, versions: [v('continuity', 3, amber.continuity.items)] },
  critique: { artifact: null, versions: [v('critique', 4, amber.critique.items)] },
  final_review: { artifact: null, versions: [v('final_review', 4, amber.final_review.items)] },
});
const NAMED = [{ id: 'i13', stageId: 'continuity', asked: true as const }, { id: 'i8', stageId: 'critique', asked: true as const }];

describe('a yes to the change the question asks about decides every finding it named (L-479)', () => {
  it('reads the asked change', () => {
    expect(askedChange(amber.question)).toBe('cut');
    expect(askedChange('Which version should go to the board?')).toBeNull();
  });

  it('"Yes, cut them" accepts Continuity i13 and Critique i8, with the answer as the reason', () => {
    const d = decisionsFromAnswer(amber.answer, NAMED, amber.choices, amber.question);
    expect(d?.map((x) => [x.id, x.status])).toEqual([['i13', 'accepted'], ['i8', 'accepted']]);
    expect(d?.[0].reason).toContain('Yes, cut them');
  });

  it('the offered options decide both ways', () => {
    expect(decisionsFromAnswer('Cut the line as Critique i8 suggests', NAMED.slice(0, 1), amber.choices, amber.question)?.[0].status).toBe('accepted');
    expect(decisionsFromAnswer('Keep the line as written', NAMED, amber.choices, amber.question)?.map((x) => x.status)).toEqual(['rejected', 'rejected']);
    expect(decisionsFromAnswer('No, keep them', NAMED, [], amber.question)?.map((x) => x.status)).toEqual(['rejected', 'rejected']);
  });

  it('a conditional answer, one about the run, or one naming ids is not read this way', () => {
    expect(decisionsFromAnswer('Yes, but only the second sentence', NAMED, [], amber.question)).toBeNull();
    expect(decisionsFromAnswer('Yes, carry on', NAMED, [], amber.question)).toBeNull();
    expect(decisionsFromAnswer('Accept i13, reject i8', NAMED, [], amber.question)?.map((x) => [x.id, x.status])).toEqual([['i13', 'accepted'], ['i8', 'rejected']]);
    // With no "should it be cut?", a bare yes decides nothing.
    expect(decisionsFromAnswer('Yes', NAMED, [], 'Is this ready for the next stage?')).toBeNull();
  });

  it('the question says what each answer does', () => {
    const said = choiceEffects(amber.choices, NAMED, amber.question);
    expect(said).toContain('"Cut the line as Critique i8 suggests": i13 accepted, with this as your decision, i8 accepted, with this as your decision.');
    expect(said).toContain('"Keep the line as written": i13 rejected, with this as your decision, i8 rejected, with this as your decision.');
  });
});

describe('findings on other stages quoting the same lines take the same decision (L-479)', () => {
  it('Final review i4 quotes the same lines and is settled; i1 and i8 are not', () => {
    const found = rowsQuotingSame(BOOK_V1, bundles() as never, NAMED);
    expect(found.map((r) => [r.stage.id, r.id, r.action])).toEqual([['final_review', 'i4', 'settle']]);
  });

  const appendStageVersion = vi.fn(async (stageId: string) => ({ id: `${stageId}-new` }));
  beforeEach(() => appendStageVersion.mockClear());
  const ctx = (params: Record<string, unknown>) => ({
    project: { id: 'p', user_id: 'u', objective: 'A two-scene story', model: 'm', facts: [], data_files: [], sources: [], manual_checks: {}, manual_check_versions: {} },
    template: BOOK_V1, state: { current_stage_id: 'final_review', stages: {} }, stage: stage('final_review'), bundles: bundles(),
    context: { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: {}, outlineApproved: false, sections: {}, findings: {}, manualChecks: {} },
    approvedOutline: [], run: { id: 'run1', policy: 'autonomous' }, step: { action_key: LEFT_TO_GO_STEP, params, rationale: '' },
    digest: { recent_steps: [] }, approvedByUser: false, deliverableDone: false, appendStageVersion,
    afterStageEvent: async () => undefined, loadEvents: async () => [], signal: new AbortController().signal,
  }) as unknown as PerformContext;

  it('one answer records both findings and settles Final review i4, with no model call and no second question', async () => {
    const decisions = decisionsFromAnswer(amber.answer, NAMED, amber.choices, amber.question);
    const out = await performStep(ctx({ rows: NAMED, decisions, answer: amber.answer, question: amber.question }));
    expect(agentTriage).not.toHaveBeenCalled();
    expect(out.status).toBe('succeeded');
    const saves = appendStageVersion.mock.calls as unknown as [string, string, { content: string }][];
    expect(saves.map((c) => c[0])).toEqual(['continuity', 'critique', 'final_review']);
    const byStage = Object.fromEntries(saves.map((c) => [c[0], parseItems(c[2].content)!]));
    expect(byStage.continuity.find((i) => i.id === 'i13')).toMatchObject({ status: 'accepted', status_source: 'user' });
    expect(byStage.critique.find((i) => i.id === 'i8')).toMatchObject({ status: 'accepted', status_source: 'user' });
    const i4 = byStage.final_review.find((i) => i.id === 'i4')!;
    expect(i4.status).toBe('deferred');
    expect(i4.settled_by).toContain('("Yes, cut them") on Continuity i13 and Critique i8, which quote the same lines.');
    expect(i4.settled_source).toBe('user');
    expect(out.output).toContain('Answered by the same decision, as they quote the same lines: i4 on Final review.');
  });

  it('decisions that differ settle nothing else', async () => {
    await performStep(ctx({ rows: NAMED, decisions: [{ id: 'i13', status: 'accepted' }, { id: 'i8', status: 'rejected' }], answer: 'Accept i13, reject i8' }));
    expect((appendStageVersion.mock.calls as unknown as [string][]).map((c) => c[0])).toEqual(['continuity', 'critique']);
  });
});

describe('the closing review and the handoff list only what is open (L-479)', () => {
  const rows = amber.final_review_v12.items as StageItem[];
  const byId = (id: string) => rows.find((r) => r.id === id)!;

  it('a row reporting a fix now in the text is a confirmation, not a fix to make', () => {
    for (const id of ['i8', 'i12', 'i17', 'i18', 'i19']) expect(positiveVerdict(byId(id)), id).toBe(true);
    for (const id of ['i4', 'i5', 'i6', 'i7', 'i9', 'i11', 'i13', 'i14', 'i15', 'i16', 'i20']) expect(positiveVerdict(byId(id)), id).toBe(false);
  });

  it('the handoff leaves out settled, replaced and confirmed rows', () => {
    const b = { template: BOOK_V1, stages: { final_review: { artifact: null, versions: [v('final_review', 12, rows)] } } };
    expect(carriedForward(b as never).map((c) => c.item.slice(0, 40))).toEqual(
      ['i5', 'i6', 'i7', 'i9', 'i11', 'i13', 'i16'].map((id) => byId(id).item!.slice(0, 40))
    );
  });
});

describe('an accepted fix whose quoted lines are gone reads as addressed (L-479)', () => {
  const critique = stage('critique');
  const i8 = { ...(amber.critique.items.find((i) => i.id === 'i8') as StageItem), status: 'accepted', status_source: 'user' };

  it('Critique i8 is addressed in Editing v3, which no longer holds the cut lines', () => {
    expect(manuscripts.editing_v3).not.toContain('She did not want to be that woman getting onto the train.');
    expect(addressedInText(i8, itemSchemaFor(critique), manuscripts.editing_v3)).toBe(true);
    expect(addressedInText(i8, itemSchemaFor(critique), manuscripts.drafting_v1)).toBe(manuscripts.drafting_v1.includes('She did not want to be that woman') ? false : true);
    // Not accepted: nothing to say.
    expect(addressedInText({ ...i8, status: 'deferred' }, itemSchemaFor(critique), manuscripts.editing_v3)).toBe(false);
  });

  it('a later stage reads it as addressed, and a settled row as settled', () => {
    const text = documentText(critique, serializeItems([i8, { ...(amber.critique.items[0] as StageItem), settled_by: 'Your answer: Yes, cut them', settled_source: 'user' }]), { liveText: manuscripts.editing_v3 });
    expect(text).toContain('addressed: the wording it quotes is no longer in the manuscript');
    expect(text).toContain('settled by the user: Your answer: Yes, cut them');
  });
});

describe('the caption says Go waits on the objective check (L-479)', () => {
  it('every stage done, Go stopped on the check', () => {
    const progress = { complete: 11, skipped: 0, leftOpen: 0, remaining: 0, total: 11 } as never;
    expect(progressCaptionText(progress, false, [], true)).toContain('Go is waiting on the objective check');
    expect(progressCaptionText(progress, false, [], false)).not.toContain('Go is waiting');
  });
});
