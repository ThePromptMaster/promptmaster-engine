import { describe, expect, it } from 'vitest';

import { en } from '@/lib/i18n/messages/en';
import { approvalBlocker, approvalBlockLabel } from './approval-on-screen';

const t = (key: string, vars: Record<string, string | number> = {}) =>
  ((en as Record<string, string>)[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
const names = (id: string) => ({ final_handoff: 'Final handoff', count: 'Count' })[id] ?? id;

/**
 * L-437. A client's Maple Annex (6 Dec): Final handoff v2 on screen, v3 current; Go's pinned "Approve and
 * resume" recorded the approval on v3. Juniper Depot (4 Dec): v2 open, v4 approved and the project finished.
 * The Maple library move (6 Dec): the handoff awaited its recheck, and its box was still enabled on v2.
 */
describe('approvalBlocker', () => {
  it('blocks an approval while an earlier version of its stage is on screen (Maple Annex)', () => {
    const b = approvalBlocker({ stageId: 'final_handoff', current: 3 }, { stageId: 'final_handoff', shown: 2 });
    expect(b).toEqual({ kind: 'older', stageId: 'final_handoff', shown: 2, current: 3 });
    expect(approvalBlockLabel(b!, names, t as never)).toBe('You are reading v2. Open v3 to approve it');
  });

  it('blocks an approval of v4 while the approved v2 is open (Juniper Depot)', () => {
    expect(approvalBlocker({ stageId: 'final_handoff', current: 4 }, { stageId: 'final_handoff', shown: 2 })?.kind).toBe('older');
  });

  it('blocks an approval of a stage that is not on screen, and names it', () => {
    const b = approvalBlocker({ stageId: 'count', current: 3 }, { stageId: 'final_handoff', shown: 2 });
    expect(b).toEqual({ kind: 'elsewhere', stageId: 'count', current: 3 });
    expect(approvalBlockLabel(b!, names, t as never)).toBe('Open Count v3 to approve it');
  });

  it('blocks a stage awaiting its recheck, with the reason (Maple library move)', () => {
    const b = approvalBlocker(
      { stageId: 'crew_handoff', current: 2, staleReason: 'MRR-24 and MRR-25 swapped batches.' },
      { stageId: 'crew_handoff', shown: 2 }
    );
    expect(b).toEqual({ kind: 'stale', stageId: 'crew_handoff', current: 2, reason: 'MRR-24 and MRR-25 swapped batches.' });
    expect(approvalBlockLabel(b!, names, t as never)).toBe(
      'v2 is awaiting a recheck: MRR-24 and MRR-25 swapped batches. Approval opens once it is updated and checked.'
    );
    expect(approvalBlockLabel({ ...b!, reason: '' } as never, names, t as never)).toMatch(/^v2 is awaiting a recheck after a change/);
  });

  it('lets the current, checked version on screen be approved', () => {
    expect(approvalBlocker({ stageId: 'final_handoff', current: 3, staleReason: null }, { stageId: 'final_handoff', shown: 3 })).toBeNull();
    // Nothing written yet on the stage: there is no other version to be reading.
    expect(approvalBlocker({ stageId: 'final_handoff', current: 0 }, { stageId: 'final_handoff', shown: null })).toBeNull();
  });

  it('opens the current version before a recheck is offered', () => {
    expect(approvalBlocker({ stageId: 's', current: 3, staleReason: 'x' }, { stageId: 's', shown: 2 })?.kind).toBe('older');
  });
});

/**
 * L-460. A client's Maple fixture (6 Dec, f633d46b): "Written v2, checked v1, Checking Inventory", and the box
 * for v2 was enabled while Go checked it.
 */
describe('nothing is approved while a check of the version runs', () => {
  it('a check running on the stage: held, said in words', () => {
    const b = approvalBlocker({ stageId: 'inventory', current: 2, checking: true }, { stageId: 'inventory', shown: 2 });
    expect(b).toEqual({ kind: 'checking', stageId: 'inventory', current: 2 });
    expect(approvalBlockLabel(b!, names, t as never)).toBe('Checking v2… approval opens when the check is done');
  });
  it('an earlier version on screen, another stage or a recheck waiting is said first', () => {
    expect(approvalBlocker({ stageId: 'inventory', current: 2, checking: true }, { stageId: 'inventory', shown: 1 })?.kind).toBe('older');
    expect(approvalBlocker({ stageId: 'inventory', current: 2, checking: true }, { stageId: 'final_handoff', shown: 3 })?.kind).toBe('elsewhere');
    expect(approvalBlocker({ stageId: 'inventory', current: 2, checking: true, staleReason: 'x' }, { stageId: 'inventory', shown: 2 })?.kind).toBe('stale');
  });
  it('the check done: nothing holds it here', () => {
    expect(approvalBlocker({ stageId: 'inventory', current: 2, checking: false }, { stageId: 'inventory', shown: 2 })).toBeNull();
  });
});
