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
