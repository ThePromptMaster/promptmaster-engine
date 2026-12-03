/**
 * L-406–L-409 (3 Dec): a stage is done only when its current version is checked and approved. Cases
 * from a client's Northline (4f0ccfc1), Birch Studio (3615f90e) and Ticket Stamp (9cdb72e7).
 */
import { describe, expect, it } from 'vitest';

import { describeNeed } from '@/lib/agent/needs';
import { designFromStages } from './stated-stages';
import { templateFromDesign } from './custom';
import { progressCaptionText, progressSummary, projectState } from './engine';
import { writtenFrom } from './evidence';
import type { WorkflowEvent } from './types';

const t = templateFromDesign(designFromStages(['Search brief', 'Screening plan', 'Client handoff'], ['Client handoff requires my approval'], 'Northline CFO search'), 'nl');
const ev = (type: string, stage_id: string, at: string, payload: Record<string, unknown> = {}, to?: string): WorkflowEvent =>
  ({ type, stage_id, actor: 'system', created_at: at, payload, ...(to ? { to_stage_id: to } : {}) }) as never;

describe('Northline: the handoff awaiting approval is not counted done', () => {
  const events = [
    ev('stage_marked_complete', 'search_brief', '2026-12-02T10:00:00Z', { evidence_version_id: 'b1' }, 'screening_plan'),
    ev('stage_marked_complete', 'screening_plan', '2026-12-02T10:01:00Z', { evidence_version_id: 's1' }, 'client_handoff'),
    ev('stage_marked_complete', 'client_handoff', '2026-12-02T10:02:00Z', { evidence_version_id: 'h4', awaiting_approval: true }),
  ];
  const state = projectState(t, events);

  it('reads "2 done · 1 awaiting your approval", with the approval not counted again as still open', () => {
    const progress = progressSummary(t, state, {}, new Set(['client_handoff']));
    expect(progress).toMatchObject({ complete: 2, awaiting: 1, remaining: 0 });
    const outstanding = [{ kind: 'unmet_blocking', stageId: 'client_handoff', label: 'Client handoff', criteria: ['I approve the client handoff as final.'] }] as never;
    expect(progressCaptionText(progress, false, outstanding)).toBe('2 done · 1 awaiting your approval · 0 to go');
  });
});

describe('Birch Studio: a repaired stage left for approval stays open, and is no longer awaiting its recheck', () => {
  it('stage_advanced with awaiting_approval clears the recheck and is not done', () => {
    const events = [
      ev('stage_marked_complete', 'search_brief', '2026-12-02T10:00:00Z', { evidence_version_id: 'b1' }, 'screening_plan'),
      ev('stage_marked_complete', 'screening_plan', '2026-12-02T10:01:00Z', { evidence_version_id: 's1' }, 'client_handoff'),
      ev('stage_marked_complete', 'client_handoff', '2026-12-02T10:02:00Z', { evidence_version_id: 'h1' }),
      ev('stage_version_saved', 'screening_plan', '2026-12-02T11:00:00Z', { version_id: 's2', version_number: 2, affected: ['client_handoff'] }),
      ev('stage_advanced', 'client_handoff', '2026-12-02T11:05:00Z', { left_version_id: 'h5', repaired_after: 'x', awaiting_approval: true }),
    ];
    const st = projectState(t, events).stages.client_handoff;
    expect(st).toMatchObject({ status: 'in_progress', left_open: true, left_version_id: 'h5' });
    expect(st?.stale).toBeUndefined();
  });
});

describe('Ticket Stamp: completing Manuscript v4 leaves Fact-check written from it alone', () => {
  const tt = templateFromDesign(designFromStages(['Brief', 'Draft manuscript', 'Fact check'], [], 'x'), 'ts');
  const bundles = {
    draft_manuscript: { versions: [{ id: 'm1', created_at: '2026-12-02T01:00:00Z' }, { id: 'm4', created_at: '2026-12-02T07:00:46Z' }] },
    fact_check: { versions: [{ id: 'f4', created_at: '2026-12-02T07:00:59Z' }] },
  } as never;

  it('names the later stage written after the version, and the projection does not reopen it', () => {
    expect(writtenFrom(tt, bundles, 'draft_manuscript', 'm4')).toEqual(['fact_check']);
    expect(writtenFrom(tt, bundles, 'draft_manuscript', 'm1')).toEqual(['fact_check']);
    const base = [
      ev('stage_marked_complete', 'brief', '2026-12-02T00:00:00Z', { evidence_version_id: 'b1' }, 'draft_manuscript'),
      ev('stage_marked_complete', 'draft_manuscript', '2026-12-02T01:30:00Z', { evidence_version_id: 'm1' }, 'fact_check'),
      ev('stage_marked_complete', 'fact_check', '2026-12-02T07:01:10Z', { evidence_version_id: 'f4' }),
    ];
    const read = projectState(tt, [...base, ev('stage_marked_complete', 'draft_manuscript', '2026-12-02T12:38:28Z', { evidence_version_id: 'm4', read_by: ['fact_check'] })]);
    expect(read.stages.fact_check?.status).toBe('completed_with_artifact');
    const unread = projectState(tt, [...base, ev('stage_marked_complete', 'draft_manuscript', '2026-12-02T12:38:28Z', { evidence_version_id: 'm4' })]);
    expect(unread.stages.fact_check?.status).toBe('stale');
  });

  it('the approval card names the source still waiting for approval', () => {
    const need = { kind: 'tick_criterion', stageId: 'fact_check', criterionId: 'fact_check.approved', label: 'I approve the fact check', authority: 'reserved' } as never;
    const said = describeNeed(need, (id: string) => id, { awaitingBefore: { fact_check: ['Draft manuscript v4 (approved v1)'] } } as never);
    expect(said.message).toContain('It rests on work still waiting for your approval: Draft manuscript v4 (approved v1).');
  });
});

describe('a stage the user moved past stays "left open"; one Go left for approval is awaiting it (second pass)', () => {
  it('counts each as what it is', () => {
    const events = [
      ev('stage_marked_complete', 'search_brief', '2026-12-02T10:00:00Z', { evidence_version_id: 'b1' }, 'screening_plan'),
      { type: 'stage_advanced', stage_id: 'screening_plan', actor: 'user', created_at: '2026-12-02T10:01:00Z', payload: { left_version_id: 's1' }, to_stage_id: 'client_handoff' } as never,
    ];
    const state = projectState(t, events);
    const both = new Set(['screening_plan', 'client_handoff']);
    expect(progressSummary(t, state, {}, both)).toMatchObject({ complete: 1, leftOpen: 1, awaiting: 1 });
    const repaired = projectState(t, [...events, ev('stage_advanced', 'screening_plan', '2026-12-02T11:00:00Z', { left_version_id: 's2', awaiting_approval: true })]);
    expect(progressSummary(t, repaired, {}, both)).toMatchObject({ complete: 1, leftOpen: 0, awaiting: 2 });
  });
});

describe('closing an earlier stage on a new version reopens a later draft written before it (3 Dec second pass, Oak Hall)', () => {
  it('reads the drafts from their saved times, and the projection reopens them', async () => {
    const { writtenBefore } = await import('./evidence');
    const stages = [{ id: 'labels', label: 'Draft labels' }, { id: 'clearance', label: 'Lender clearance' }, { id: 'handoff', label: 'Final handoff' }];
    const bundles = {
      labels: { versions: [{ id: 'l1', created_at: '2026-12-03T19:43:18Z' }, { id: 'l3', created_at: '2026-12-03T22:37:50Z' }] },
      clearance: { versions: [{ id: 'c2', created_at: '2026-12-03T19:44:00Z' }] },
      handoff: { versions: [{ id: 'h3', created_at: '2026-12-03T19:46:45Z' }] },
    } as never;
    const state = { stages: { clearance: { status: 'completed_with_artifact' }, handoff: { status: 'in_progress' } } };
    expect(writtenBefore({ stages } as never, bundles, state, 'labels', 'l3')).toEqual(['handoff']);
    // Written after the version it would be reopened for: made from it, left alone.
    expect(writtenBefore({ stages } as never, bundles, state, 'labels', 'l1')).toEqual([]);

    const events = [
      ev('stage_marked_complete', 'search_brief', '2026-12-02T10:00:00Z', { evidence_version_id: 'b1' }, 'screening_plan'),
      { type: 'stage_reopened', stage_id: 'search_brief', actor: 'user', created_at: '2026-12-02T11:00:00Z', payload: {} } as never,
      ev('stage_marked_complete', 'search_brief', '2026-12-02T11:05:00Z', { evidence_version_id: 'b2', written_before: ['screening_plan'] }),
    ];
    const reopened = projectState(t, events);
    expect(reopened.stages.screening_plan?.status).toBe('stale');
    expect(reopened.stages.screening_plan?.stale?.was).toBe('in_progress');
    // Without it, a draft in progress is left as it is.
    const kept = projectState(t, [...events.slice(0, 2), ev('stage_marked_complete', 'search_brief', '2026-12-02T11:05:00Z', { evidence_version_id: 'b2' })]);
    expect(kept.stages.screening_plan?.status).toBe('in_progress');
  });
});
