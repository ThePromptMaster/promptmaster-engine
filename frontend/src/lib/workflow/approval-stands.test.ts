import { describe, expect, it } from 'vitest';

import { approvalStandsOn } from './approval-stands';
import { approvalsOnEarlierVersion, effectiveManualChecks } from './approvals';
import { approvalBlocker } from './approval-on-screen';
import { recordStatus } from './record-status';
import { outstandingWork } from './engine';
import { approvalOnHead } from '@/lib/agent/facts';
import type { WorkflowTemplate } from './types';

// A client's Larch QA "Recount" (8 Dec, a5206fad): Final equipment note v3 checked and approved, v4 changed
// "record LW-24" to "job LW-24" and its check flagged it, v5 put v3's words back by hand, v7 by a kept fix.
const V3 = 'DRAFT: Internal equipment note, record LW-24.\n\nJob LW-24 needs 16 clamps.\n\nOn hand: 12 bench clamps and 3 portable clamps, 15 in total.\n\nShortfall: 1 more clamp is needed.';
const V4 = V3.replace('record LW-24.', 'job LW-24.');
const note = (n: number, content: string, source_operation = 'stage_edit') => ({ id: `v${n}`, version_number: n, content, source_operation, change_summary: '' });
const larch = [note(1, V3, 'stage_draft'), note(2, V3, 'agent_revise'), note(3, V3, 'agent_apply'), note(4, V4), note(5, V3)];
const stage = {
  id: 'final_equipment_note', label: 'Final equipment note',
  exit_criteria: [{ id: 'final.approved', label: 'I approve this note as the current revision.', check: 'manual', authority: 'reserved', blocking: true }],
} as unknown as WorkflowTemplate['stages'][number];
const tpl = { stages: [stage] };
const project = { manual_checks: { 'final.approved': true }, manual_check_versions: { 'final.approved': 'v3' } };
const bundles = (versions: typeof larch) => ({ final_equipment_note: { artifact: null, versions } }) as never;

describe('an approval stands only while the text it approved stayed (L-488, Larch)', () => {
  it('carries across identical saves straight after it', () => {
    expect(approvalStandsOn(larch, 'v1', larch[2])).toBe(true);
    expect(approvalStandsOn(larch, 'v3', larch[2])).toBe(true);
  });
  it('does not carry to the same words put back after a different version', () => {
    expect(approvalStandsOn(larch, 'v3', larch[4])).toBe(false);
    const kept = [...larch, note(6, V4), note(7, V3, 'applied_findings')];
    expect(approvalStandsOn(kept, 'v3', kept[6])).toBe(false);
  });
  it('the checklist, the earlier-version list and the record all ask for v5', () => {
    expect(effectiveManualChecks(project as never, tpl, bundles(larch))).toEqual({});
    expect(approvalsOnEarlierVersion(project as never, tpl, bundles(larch))).toMatchObject([{ criterionId: 'final.approved', version: 3, current: 5 }]);
    expect(approvalOnHead(project as never, stage, larch)).toMatchObject({ approvedHead: false, reapprovalDue: true });
    const status = recordStatus(stage, larch, project as never);
    expect(status.kind).toBe('reapprove');
    expect(status.line).toContain('v5 pending approval');
  });
  it('Finish lists it as awaiting approval of v5 instead of opening on "approved v3"', () => {
    const earlier = approvalsOnEarlierVersion(project as never, tpl, bundles(larch));
    const state = { current_stage_id: 'final_equipment_note', stages: { final_equipment_note: { status: 'completed' } } } as never;
    const out = outstandingWork(tpl as never, state, {}, { approvalsOnEarlier: earlier });
    expect(out).toContainEqual(expect.objectContaining({ kind: 'approval_on_earlier_version', stageId: 'final_equipment_note', version: 3, current: 5 }));
  });
  it('an approval given on v5 itself stands', () => {
    const given = { manual_checks: { 'final.approved': true }, manual_check_versions: { 'final.approved': 'v5' } };
    expect(effectiveManualChecks(given as never, tpl, bundles(larch))).toEqual({ 'final.approved': true });
  });
});

describe('a press drawn for a version the stage no longer holds records nothing (L-488, Oak Hall)', () => {
  it('names both versions', () => {
    expect(approvalBlocker({ stageId: 'final_handoff', current: 10, asked: 9 }, { stageId: 'final_handoff', shown: 10 })).toEqual({ kind: 'moved', stageId: 'final_handoff', asked: 9, current: 10 });
  });
  it('holds even with no stage on screen (Go\'s card on another page)', () => {
    expect(approvalBlocker({ stageId: 'final_handoff', current: 10, asked: 9 }, null)?.kind).toBe('moved');
  });
  it('a version the page has not loaded is refused too', () => {
    expect(approvalBlocker({ stageId: 'final_handoff', current: 10, asked: 0 }, null)).toMatchObject({ kind: 'moved', asked: 0 });
  });
  it('the current version passes as before', () => {
    expect(approvalBlocker({ stageId: 'final_handoff', current: 10 }, { stageId: 'final_handoff', shown: 10 })).toBeNull();
  });
});

describe('no approval while Go writes the stage (L-489, Larch)', () => {
  it('is held wherever the control is, with the stage named', () => {
    expect(approvalBlocker({ stageId: 'final_equipment_note', current: 2, goWriting: true }, null)).toEqual({ kind: 'go_working', stageId: 'final_equipment_note', current: 2 });
    expect(approvalBlocker({ stageId: 'final_equipment_note', current: 2, goWriting: true }, { stageId: 'final_equipment_note', shown: 2 })?.kind).toBe('go_working');
  });
  it('is not held once the step ends', () => {
    expect(approvalBlocker({ stageId: 'final_equipment_note', current: 3, goWriting: false }, { stageId: 'final_equipment_note', shown: 3 })).toBeNull();
  });
});
