import { describe, expect, it } from 'vitest';

import { approvalsByVersion, projectTimeline, viewedVersionLine } from './timeline';
import type { WorkflowEvent } from './types';

const template = { stages: [{ id: 'memo', label: 'Final memo' }] } as never;
const v = (n: number, at: string) => ({ id: `v${n}`, version_number: n, source_operation: n === 1 ? 'agent_draft' : 'agent_revise', change_summary: null, created_at: at });
const given = (n: number, at: string, by?: string) => ({ type: 'approval_given', stage_id: 'memo', actor: 'user', created_at: at, payload: { criterion_id: 'memo.approved', version_id: `v${n}`, version_number: n, label: 'I approve this exact memo version', ...(by ? { by } : {}) } }) as unknown as WorkflowEvent;

describe('who approved which version, and when (L-377, Copper Fern)', () => {
  const events = [given(1, '2026-11-29T17:52:00Z'), given(3, '2026-11-29T18:34:00Z', 'Investment committee')];
  it('each approval is its own entry, opening the version it was given on', () => {
    const entries = projectTimeline(template, events, { memo: { versions: [v(1, '2026-11-29T17:50:00Z'), v(3, '2026-11-29T18:30:00Z')] } });
    const approvals = entries.filter((e) => e.title.startsWith('Approved'));
    expect(approvals.map((e) => [e.title, e.versionId])).toEqual([['Approved v3', 'v3'], ['Approved v1', 'v1']]);
    expect(approvals[0].detail).toContain('Investment committee');
  });
  it('a version row says it was approved, and by whom', () => {
    const entries = projectTimeline(template, events, { memo: { versions: [v(1, '2026-11-29T17:50:00Z'), v(3, '2026-11-29T18:30:00Z')] } });
    expect(entries.find((e) => e.versionId === 'v1' && e.kind === 'version')?.approved).toBe('approved by you, 29 Nov');
    expect(approvalsByVersion(events).get('v3')).toEqual(['approved by Investment committee, 29 Nov']);
  });
  it("an earlier version read says its own approval, not the current one's", () => {
    expect(viewedVersionLine({ viewed: { id: 'v1', version_number: 1 }, current: { id: 'v4', version_number: 4 }, events, currentAwaits: true }))
      .toBe('Reading v1 · approved by you, 29 Nov · v4 is current, awaiting approval');
    expect(viewedVersionLine({ viewed: { id: 'v2', version_number: 2 }, current: { id: 'v4', version_number: 4 }, events }))
      .toBe('Reading v2 · not approved · v4 is current');
  });
  it("Go's stops are on the timeline", () => {
    const entries = projectTimeline(template, [], { memo: { versions: [] } }, [{ at: '2026-11-30T01:24:00Z', status: 'awaiting_decision', reason: "Couldn't finish repairing Objective and confirmed timeline: …" }]);
    expect(entries[0]).toMatchObject({ title: 'Go stopped for you', detail: expect.stringContaining("Couldn't finish repairing") });
  });
});
