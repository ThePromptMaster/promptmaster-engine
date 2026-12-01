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
