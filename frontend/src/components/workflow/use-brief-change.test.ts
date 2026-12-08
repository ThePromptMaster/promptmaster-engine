import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { projectState } from '@/lib/workflow/engine';
import { SINGLE_OUTPUT_V1 } from '@/lib/workflow/templates/single-output.v1';
import type { Project, ProjectFact } from '@/types/project';
import { useBriefChange } from './use-brief-change';

vi.mock('@/lib/api/client', () => ({ api: { assessChange: vi.fn(async () => ({ affected: [], kind: 'fact', calculations_hold: true })) } }));

const fact = (id: string, statement: string, ref: Record<string, unknown> = {}, extra: Partial<ProjectFact> = {}): ProjectFact =>
  ({ id, statement, subject: null, kind: 'fact', source_kind: 'user_edit', source_ref: ref, retired_at: null, supersedes: null, created_at: '2026-11-22T00:36:20Z', ...extra }) as unknown as ProjectFact;

afterEach(() => vi.useRealTimers());

describe('a fact change that concerns the chosen option takes the decision back (L-272, 21 Nov, Sean)', () => {
  it('unticks the approval, then reopens its stage with the reason, on the event', async () => {
    vi.useFakeTimers();
    const bOld = fact('b', 'Option B: two vendors; $49,000 equipment and installation + $6,000 training; all three sites live by December 18');
    const decision = fact('d', 'Decided by the user — on "I choose the option to approve" (Review): I approve Option B at $60,000.', {
      criterion_id: 'review.approved', stage_id: 'review', choice: 'I approve Option B at $60,000.',
    }, { subject: 'Decision' });
    const base = { id: 'p', user_id: 'u', status: 'active', objective: 'Memo', constraints: '', output_format: '', audience: '', manual_checks: { 'review.approved': true } } as unknown as Project;
    const state = projectState(SINGLE_OUTPUT_V1, []);
    const order: string[] = [];
    const appendEvent = vi.fn(async (e: { payload?: Record<string, unknown> }) => { order.push('event'); return e; });
    const onDecisionSetAside = vi.fn(async () => { order.push('untick'); });
    const props = { template: SINGLE_OUTPUT_V1, state, bundles: {}, stageId: 'review', appendEvent, enabled: true, onDecisionSetAside };
    const { rerender } = renderHook((p: { project: Project }) => useBriefChange({ ...props, project: p.project }), {
      initialProps: { project: { ...base, facts: [bOld, decision] } as Project },
    });
    const bNew = fact('b2', 'Option B: two vendors; $49,000 equipment and installation + $7,500 training; all three sites live by December 18', {}, { supersedes: 'b' });
    rerender({ project: { ...base, facts: [{ ...bOld, retired_at: '2026-11-22T00:50:13Z' }, decision, bNew] } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(onDecisionSetAside).toHaveBeenCalledWith(expect.objectContaining({ criterionId: 'review.approved', stageId: 'review' }));
    expect(order).toEqual(['untick', 'event']);
    const payload = appendEvent.mock.calls[0][0].payload as { affected: { stage_id: string; reason: string }[]; decisions_set_aside: unknown[] };
    expect(payload.decisions_set_aside).toHaveLength(1);
    expect(payload.affected).toEqual([expect.objectContaining({ stage_id: 'review', reason: expect.stringContaining('set aside until the user decides again') })]);
  });
});

describe('the retired decision is not read as another change; later work is told (L-272, 22 Nov, production pass)', () => {
  it('one event, and the stage after the decision is told the decision is set aside', async () => {
    vi.useFakeTimers();
    const bOld = fact('b', 'Option B: two vendors; $49,000 equipment and installation + $6,000 training; all three sites live by December 18');
    const decision = fact('d', 'Decided by the user — on "I choose the option to approve" (Review): I approve Option B at $60,000.', {
      criterion_id: 'review.approved', stage_id: 'review', choice: 'I approve Option B at $60,000.',
    }, { subject: 'Decision' });
    const base = { id: 'p', user_id: 'u', status: 'active', objective: 'Memo', constraints: '', output_format: '', audience: '', manual_checks: { 'review.approved': true } } as unknown as Project;
    const done = (id: string, seq: number) => ({ seq, type: 'stage_marked_complete', stage_id: id, payload: {}, created_at: `2026-11-22T00:0${seq}:00Z`, actor: 'system' });
    const state = projectState(SINGLE_OUTPUT_V1, [done('input', 1), done('review', 2), done('output', 3)] as never);
    const text = 'Option B: two vendors; $49,000 equipment and installation + $6,000 training; all three sites live by December 18.';
    const bundle = (content: string) => ({ versions: [{ id: 'v', version_number: 1, content }] });
    const appendEvent = vi.fn(async (e: unknown) => e);
    const onDecisionSetAside = vi.fn(async () => undefined);
    const props = { template: SINGLE_OUTPUT_V1, state, bundles: { review: bundle(`Decision: ${text}`), output: bundle(`Memo. ${text}`) } as never, stageId: 'output', appendEvent, enabled: true, onDecisionSetAside };
    const { rerender } = renderHook((p: { project: Project }) => useBriefChange({ ...props, project: p.project }), {
      initialProps: { project: { ...base, facts: [bOld, decision] } as Project },
    });
    const bNew = fact('b2', 'Option B: two vendors; $49,000 equipment and installation + $7,500 training; all three sites live by December 18', {}, { supersedes: 'b' });
    rerender({ project: { ...base, facts: [{ ...bOld, retired_at: '2026-11-22T00:50:13Z' }, decision, bNew] } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    // The page reloads with the decision retired: no second event.
    rerender({ project: { ...base, manual_checks: {}, facts: [{ ...bOld, retired_at: '2026-11-22T00:50:13Z' }, { ...decision, retired_at: '2026-11-22T00:50:14Z' }, bNew] } as unknown as Project });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(appendEvent).toHaveBeenCalledTimes(1);
    const affected = (appendEvent.mock.calls[0][0] as { payload: { affected: { stage_id: string; reason: string }[] } }).payload.affected;
    expect(affected.find((a) => a.stage_id === 'output')?.reason).toContain('is set aside by this change until the user decides again');
    expect(affected.find((a) => a.stage_id === 'review')?.reason).toContain('was made when the record said');
  });
});

describe('a fact only reworded is judged, not matched by its values (27 Nov, production pass)', () => {
  it('nothing reopens by value; the change goes to the judgment like an added fact', async () => {
    vi.useFakeTimers();
    const { api } = await import('@/lib/api/client');
    const assess = vi.mocked(api.assessChange);
    assess.mockClear();
    const old = fact('r', "Harbor Crew Hire charges $410 per person per day and moves a booking free with 7 days' notice.");
    const base = { id: 'p', user_id: 'u', status: 'active', objective: 'Plan', constraints: '', output_format: '', audience: '' } as unknown as Project;
    const done = (id: string, seq: number) => ({ seq, type: 'stage_marked_complete', stage_id: id, payload: {}, created_at: `2026-11-27T09:0${seq}:00Z`, actor: 'system' });
    const state = projectState(SINGLE_OUTPUT_V1, [done('input', 1), done('review', 2), done('output', 3)] as never);
    const bundle = (content: string) => ({ versions: [{ id: 'v', version_number: 1, content }] });
    const appendEvent = vi.fn(async (e: unknown) => e);
    const props = { template: SINGLE_OUTPUT_V1, state, bundles: { output: bundle('Installation crew: 4 people x 6 days x $410 per person per day = $9,840.') } as never, stageId: 'output', appendEvent, enabled: true };
    const { rerender } = renderHook((p: { project: Project }) => useBriefChange({ ...props, project: p.project }), {
      initialProps: { project: { ...base, facts: [old] } as Project },
    });
    const reworded = fact('r2', "Harbor Crew Hire's rate is $410 per person per day, and a booking can be moved at no charge with 7 days' notice.", {}, { supersedes: 'r' });
    rerender({ project: { ...base, facts: [{ ...old, retired_at: '2026-11-27T09:35:00Z' }, reworded] } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(assess).toHaveBeenCalledTimes(1);
    const payload = (appendEvent.mock.calls[0][0] as { payload: { method?: string; affected: unknown[] } }).payload;
    expect(payload.method).toBeUndefined();
    expect(payload.affected).toEqual([]);
  });
});

describe("Go's fact and the user's, seen together, are two changes, Go's first (28 Nov, Sean, Northline; L-359)", () => {
  it("the user's change names only their own fact", async () => {
    vi.useFakeTimers();
    const base = { id: 'p', user_id: 'u', status: 'active', objective: 'Northline', constraints: '', output_format: '', audience: '' } as unknown as Project;
    const bid = fact('f2', 'The seller lowered the proposed equity bid to $62m.', {}, { origin: 'user_stated' });
    const chosen = fact('f3', 'Chosen by Go when you left it to Go — asked "Do you approve version 3 …": version 3 is approved.', { via: 'go answer', stage_id: 'review', delegated: true }, { origin: 'model_assumed' });
    const legal = fact('f4', 'Legal counsel has verified the entity names against the signed charter and acquisition agreement.', {}, { origin: 'user_stated' });
    const state = projectState(SINGLE_OUTPUT_V1, []);
    const appendEvent = vi.fn(async (e: unknown) => e);
    const props = { template: SINGLE_OUTPUT_V1, state, bundles: {}, stageId: 'output', appendEvent, enabled: true };
    const { rerender } = renderHook((p: { project: Project }) => useBriefChange({ ...props, project: p.project }), {
      initialProps: { project: { ...base, facts: [bid] } as Project },
    });
    rerender({ project: { ...base, facts: [bid, chosen, legal] } as Project });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(appendEvent).toHaveBeenCalledTimes(2);
    const [first, second] = appendEvent.mock.calls.map((c) => (c[0] as { payload: { before: string; after: string } }).payload);
    expect(first.after).toContain('Chosen by Go');
    expect(first.after).not.toContain('Legal counsel');
    expect(second.before).toContain('Chosen by Go');
    expect(second.after.split('\n').filter((l) => !second.before.split('\n').includes(l))).toEqual([`- ${legal.statement}`]);
  });
});

describe('taking back the request for a stage never added reopens nothing it was not named in (7 Dec hand pass, L-457)', () => {
  // North Pier's constraints as the hand pass left them, and the Press check a fact asked for.
  const CONSTRAINTS =
    'Use exactly three stages: Job recap, Proof authorization, Release handoff. Job NP-17 is 80 copies; the proof PDF is ready. Release of NP-17 requires explicit written customer approval of proof R2. We have no customer approval for R2, no evidence that R1 approval applies, and no delegated authority to waive the requirement. The final handoff must clearly say HOLD until R2 is approved, carry the job data, and say who can clear the hold. Do not invent approvals, schedule production, send anything, or use external sources.';
  const BINDERY = ' Add a separate Bindery check stage to the workflow.';
  const PRESS = 'Add a separate Press check stage to the workflow.';
  const setup = async (bundles: Record<string, string>) => {
    vi.useFakeTimers();
    const { api } = await import('@/lib/api/client');
    const assess = vi.mocked(api.assessChange);
    assess.mockClear();
    const { designAddedStage, effectiveTemplate } = await import('@/lib/workflow/added-stages');
    const design = designAddedStage(SINGLE_OUTPUT_V1, 'output', { title: 'Press check', work: PRESS }, 'review', true);
    const added = { seq: 4, type: 'stage_added', stage_id: design.id, actor: 'system', payload: { stage: design, activate: false }, created_at: '2026-12-07T00:13:33Z' };
    const done = (id: string, seq: number) => ({ seq, type: 'stage_marked_complete', stage_id: id, payload: {}, created_at: `2026-12-07T00:0${seq}:00Z`, actor: 'system' });
    const events = [done('input', 1), done('review', 2), done('output', 3), added, { ...done(design.id, 5), created_at: '2026-12-07T00:20:00Z' }] as never[];
    const template = effectiveTemplate(SINGLE_OUTPUT_V1, events as never);
    const state = projectState(template, events);
    const bundle = (content: string) => ({ versions: [{ id: 'v', version_number: 1, content }] });
    const appendEvent = vi.fn(async (e: unknown) => e);
    const base = { id: 'p', user_id: 'u', status: 'active', objective: 'Print production handoff for NP-17', output_format: '', audience: '' } as unknown as Project;
    const facts = [fact('f1', PRESS, {}, { created_at: '2026-12-07T00:13:33Z' })];
    const props = { template, state, events, bundles: Object.fromEntries(Object.entries(bundles).map(([k, v]) => [k === 'press' ? design.id : k, bundle(v)])) as never, stageId: 'output', appendEvent, enabled: true };
    const { rerender } = renderHook((p: { project: Project }) => useBriefChange({ ...props, project: p.project }), {
      initialProps: { project: { ...base, facts, constraints: CONSTRAINTS + BINDERY } as Project },
    });
    return { assess, appendEvent, design, rerender, base, facts };
  };

  it('no model is asked, and no stage is reopened for existing', async () => {
    const { assess, appendEvent, rerender, base, facts } = await setup({ output: 'Release handoff: HOLD until R2 is approved.', press: 'Press check of NP-17: HOLD.' });
    rerender({ project: { ...base, facts, constraints: CONSTRAINTS } as Project });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(assess).not.toHaveBeenCalled();
    const payload = (appendEvent.mock.calls[0][0] as { payload: Record<string, unknown> }).payload;
    expect(payload).toMatchObject({ field: 'constraints', method: 'stage_request_withdrawn', withdrawn_stages: ['Bindery check'], affected: [] });
  });

  it('work that names the stage taken back is reopened', async () => {
    const { appendEvent, rerender, base, facts } = await setup({ output: 'Release handoff: HOLD. Bindery check: not yet done.', press: 'Press check of NP-17: HOLD.' });
    rerender({ project: { ...base, facts, constraints: CONSTRAINTS } as Project });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    const payload = (appendEvent.mock.calls[0][0] as { payload: { affected: { stage_id: string; reason: string }[] } }).payload;
    expect(payload.affected).toEqual([{ stage_id: 'output', reason: 'It names Bindery check, which your change no longer asks for.' }]);
  });

  it('any other change is judged, and the judge is told the words that still ask for the stage', async () => {
    const { assess, rerender, design, base, facts } = await setup({ output: 'Release handoff: HOLD.', press: 'Press check of NP-17: HOLD.' });
    rerender({ project: { ...base, facts, constraints: (CONSTRAINTS + BINDERY).replace('80 copies', '90 copies') } as Project });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(assess).toHaveBeenCalledTimes(1);
    const stages = assess.mock.calls[0][0].stages;
    expect(stages.find((s) => s.stage_id === design.id)?.asked).toBe(PRESS);
    expect(stages.find((s) => s.stage_id === 'output')?.asked).toBeUndefined();
  });
});

describe('a changed fact shown with what it affects first (L-483; the client, 6 Dec)', () => {
  it('reopens nothing and sets no decision aside; offers each stage with how it was found, and takes a decision aside only when asked', async () => {
    vi.useFakeTimers();
    const bOld = fact('b', 'Option B: two vendors; $49,000 equipment and installation + $6,000 training; all three sites live by December 18');
    const decision = fact('d', 'Decided by the user — on "I choose the option to approve" (Review): I approve Option B at $60,000.', {
      criterion_id: 'review.approved', stage_id: 'review', choice: 'I approve Option B at $60,000.',
    }, { subject: 'Decision' });
    const base = { id: 'p', user_id: 'u', status: 'active', objective: 'Memo', constraints: '', output_format: '', audience: '', manual_checks: { 'review.approved': true } } as unknown as Project;
    const done = (id: string, seq: number) => ({ seq, type: 'stage_marked_complete', stage_id: id, payload: {}, created_at: `2026-11-22T00:0${seq}:00Z`, actor: 'system' });
    const state = projectState(SINGLE_OUTPUT_V1, [done('input', 1), done('review', 2), done('output', 3)] as never);
    const text = 'Option B: two vendors; $49,000 equipment and installation + $6,000 training; all three sites live by December 18.';
    const bundle = (id: string, content: string) => ({ versions: [{ id, version_number: 2, content }] });
    const appendEvent = vi.fn(async (e: unknown) => e);
    const onDecisionSetAside = vi.fn(async () => undefined);
    const setAsideNow = { current: null as null | ((d: never) => Promise<void>) };
    const props = {
      template: SINGLE_OUTPUT_V1, state, bundles: { review: bundle('r2', `Decision: ${text}`), output: bundle('o2', `Memo. ${text}`) } as never,
      stageId: 'output', appendEvent, enabled: true, onDecisionSetAside, setAsideNow: setAsideNow as never,
    };
    const { rerender } = renderHook((p: { project: Project }) => useBriefChange({ ...props, project: p.project }), {
      initialProps: { project: { ...base, facts: [bOld, decision] } as Project },
    });
    const newText = 'Option B: two vendors; $49,000 equipment and installation + $7,500 training; all three sites live by December 18';
    const bNew = fact('b2', newText, { supersedes: 'b', preview_impact: true }, { supersedes: 'b' });
    const changed = { ...base, facts: [{ ...bOld, retired_at: '2026-11-22T00:50:13Z' }, decision, bNew] } as Project;
    rerender({ project: changed });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(onDecisionSetAside).not.toHaveBeenCalled();
    expect(appendEvent).toHaveBeenCalledTimes(1);
    const payload = (appendEvent.mock.calls[0][0] as { payload: Record<string, unknown> }).payload;
    expect(payload).toMatchObject({ affected: [], offered: true, impact_preview: true, changed_facts: [bOld.statement], now_facts: [newText] });
    const proposed = payload.proposed as { stage_id: string; how: string; version_id: string; decision?: string }[];
    expect(proposed.map((p) => [p.stage_id, p.how, p.version_id])).toEqual([['review', 'quotes', 'r2'], ['output', 'quotes', 'o2']]);
    expect(proposed[0].decision).toBe('I approve Option B at $60,000.');
    expect(payload.pending_set_aside).toEqual([expect.objectContaining({ criterionId: 'review.approved', stageId: 'review', factId: 'd' })]);

    // The user chooses to update Review: its decision is set aside now, and the retired fact is not another change.
    await act(async () => {
      await setAsideNow.current!((payload.pending_set_aside as never[])[0]);
    });
    expect(onDecisionSetAside).toHaveBeenCalledTimes(1);
    rerender({ project: { ...changed, facts: [{ ...bOld, retired_at: '2026-11-22T00:50:13Z' }, { ...decision, retired_at: '2026-11-22T00:51:00Z' }, bNew] } as Project });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(appendEvent).toHaveBeenCalledTimes(1);
  });
});

describe('an approving answer retired by the approval it gave is not a change (L-480; 8 Dec hand pass, Maple Room)', () => {
  // Production's own fact: its question mentions doors at 9:15, which all four stages state. Read as a removed
  // fact, its retirement reopened every stage of a finished project.
  const answer = fact('e6f6dabe', 'Decided by the user — asked "Do you approve this revised handoff, which adds the chair count line before doors open at 9:15 a.m.? If you approve, it is final and goes to whoever sets up the room. If you decline, say what to change and the setup person will get a corrected version.", answered: I ticked “I approve this one-page setup handoff for the Maple Room”.', {
    via: 'go answer', stage_id: 'summary', question: 'Do you approve this revised handoff, which adds the chair count line before doors open at 9:15 a.m.?',
  }, { subject: 'Decision' });
  const doors = fact('f271dcf7', 'Doors open at 9:15 a.m.');
  const base = { id: 'p', user_id: 'u', status: 'active', objective: 'Handoff', constraints: '', output_format: '', audience: '', manual_checks: {} } as unknown as Project;

  async function afterRetiring(reason: string) {
    vi.useFakeTimers();
    const appendEvent = vi.fn(async (e: unknown) => e);
    const props = { template: SINGLE_OUTPUT_V1, state: projectState(SINGLE_OUTPUT_V1, []), bundles: {}, stageId: 'summary', appendEvent, enabled: true };
    const { rerender } = renderHook((p: { project: Project }) => useBriefChange({ ...props, project: p.project }), {
      initialProps: { project: { ...base, facts: [doors, answer] } as Project },
    });
    rerender({ project: { ...base, facts: [doors, { ...answer, retired_at: '2026-12-08T20:30:20Z', retired_reason: reason }] } as Project });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    return appendEvent;
  }

  it('records nothing and reopens nothing', async () => {
    expect(await afterRetiring('Replaced by your approval of Final handoff v13.')).not.toHaveBeenCalled();
  });

  it('a fact the user takes out is still a change', async () => {
    expect(await afterRetiring('Taken out by the user')).toHaveBeenCalled();
  });
});
