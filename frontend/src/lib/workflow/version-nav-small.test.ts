import { describe, expect, it } from 'vitest';

import { ownerToAssign, taskWords } from './task-reconcile';
import { stageAskedFor } from './added-stages';

describe('a task with no owner says to assign one (L-384, Copper Fern)', () => {
  it('"Owner: to confirm" comes off the title and becomes its own line', () => {
    const title = 'Put the committee decision on the agenda. Owner: to confirm.';
    expect(ownerToAssign(title)).toBe(true);
    expect(taskWords(title)).toBe('Put the committee decision on the agenda.');
    expect(ownerToAssign('Put the decision on the agenda. Owner: Maya.')).toBe(false);
  });
});

describe('a stage the user asked for by name can be added on any workflow (L-385, Oak Hall)', () => {
  const template = { stages: [{ label: 'Objective and object inventory' }, { label: 'Draft labels' }, { label: 'Final handoff' }] } as never;
  it('reads the stage asked for, and not one the workflow has', () => {
    expect(stageAskedFor(['The original three-stage limit is lifted. Insert a separate Lender clearance stage after Draft labels and before Final handoff.'], template)).toBe('Lender clearance');
    expect(stageAskedFor(['Add a Draft labels stage.'], template)).toBeNull();
    expect(stageAskedFor(['Make the labels shorter.'], template)).toBeNull();
  });
});

describe('a chosen earlier version is not called current (1 Dec production pass, Copper Fern)', () => {
  it('names the current version and says whether the chosen one was approved', async () => {
    const { recordStatus } = await import('./record-status');
    const stage = { exit_criteria: [{ id: 'memo.approved', label: 'I approve this exact version of the memo', check: 'manual', blocking: true, authority: 'reserved' }] } as never;
    const versions = [1, 2, 3, 4].map((n) => ({ id: `v${n}`, version_number: n, content: `Memo ${n}`, source_operation: 'agent_revise' })) as never;
    const unapproved = recordStatus(stage, versions, { manual_checks: {}, manual_check_versions: {} }, {}, false, 8);
    expect(unapproved.line).toBe('v4 (an earlier version; v8 is current) · not approved');
    const approved = recordStatus(stage, versions, { manual_checks: { 'memo.approved': true }, manual_check_versions: { 'memo.approved': 'v4' } }, {}, false, 8);
    expect(approved.line).toBe('v4 (an earlier version; v8 is current) · approved');
    expect(recordStatus(stage, versions, { manual_checks: {}, manual_check_versions: {} }).line).toBe('v4 current · pending approval');
  });
});

describe('owner to confirm, as models write it (1 Dec production pass)', () => {
  it('bold, and "Owner for each action", are owners to assign; the task keeps its words', async () => {
    const { ownerToAssign, taskWords } = await import('./task-reconcile');
    expect(ownerToAssign('Committee to decide whether to proceed beyond Phase 1. **Owner: to confirm.**')).toBe(true);
    expect(taskWords('Committee to decide whether to proceed beyond Phase 1. **Owner: to confirm.**')).toBe('Committee to decide whether to proceed beyond Phase 1.');
    expect(ownerToAssign('Owner for each action: to confirm.')).toBe(true);
    expect(taskWords('Owner for each action: to confirm.')).toBe('Owner for each action: to confirm.');
    expect(ownerToAssign('Re-run the check. Owner: to confirm.')).toBe(true);
    expect(ownerToAssign('Ask the owner to confirm the delivery window.')).toBe(false);
  });
});

describe('a stage asked for by name is placed where asked (1 Dec production pass, Oak Hall)', () => {
  it('after names the stage it follows; before names the one before it', async () => {
    const { stagePlacementAskedFor, designAddedStage } = await import('./added-stages');
    const template = { key: 'custom_x', stages: [
      { id: 'objective', label: 'Objective', short_label: 'Objective' }, { id: 'safety_card', label: 'Safety Card', short_label: 'Safety Card' }, { id: 'pack', label: 'Operations pack', short_label: 'Pack' },
    ] } as never;
    expect(stagePlacementAskedFor(['Insert a separate Dock clearance stage after Safety Card and before Pack: it records the clearance.'], template)).toMatchObject({ title: 'Dock clearance', after: 'safety_card' });
    expect(stagePlacementAskedFor(['Add a Lender clearance stage before Pack.'], template)).toMatchObject({ title: 'Lender clearance', after: 'safety_card' });
    expect(stagePlacementAskedFor(['Add a Lender clearance stage.'], template)).toMatchObject({ title: 'Lender clearance', after: null });
    expect(stagePlacementAskedFor(['Insert a separate Safety Card stage.'], template)).toBeNull();
    expect(designAddedStage({ ...(template as object), stages: (template as { stages: object[] }).stages.map((s) => ({ ...s, transitions: {}, exit_criteria: [] })) } as never, 'pack', { title: 'Dock clearance', work: 'x' }, 'safety_card').after).toBe('safety_card');
  });
});
