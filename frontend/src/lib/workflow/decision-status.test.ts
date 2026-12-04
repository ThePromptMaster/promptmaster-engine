import { describe, expect, it } from 'vitest';

import { approverName, decisionWritten, pendingWords } from './decision-status';

/**
 * 28 Nov (L-346 follow-up, a peer's production pass on a Northline rebuild): the user approved
 * Committee v3, which said "Committee decision pending.", and Go asked whether to reword it, a v4
 * needing approval again. The words are written from the decision, in code.
 */
describe('the decision status written from the decision', () => {
  const v3 = '**Status:** Implied equity value is $64m against the $62m bid, so the coverage condition is met. Committee decision pending. The scope is in Section 2.';
  it('names the approver as the writers were told', () => {
    expect(approverName('the committee')).toBe('Committee');
    expect(approverName('the operations lead')).toBe('Operations lead');
    expect(pendingWords('the committee')).toBe('Committee decision pending.');
    expect(pendingWords('')).toBe('Approval pending.');
  });
  it('approved: only the pending words change', () => {
    const out = decisionWritten(v3, 'the committee', 'approved', 3, '28 Nov');
    expect(out.changed).toBe(true);
    expect(out.content).toBe(v3.replace('Committee decision pending.', 'Committee approved v3 (28 Nov).'));
  });
  it('declined, and bold or a missing full stop are read', () => {
    expect(decisionWritten('Result. **Committee decision pending**', 'the committee', 'declined', 5, '28 Nov').content).toBe('Result. **Committee declined v5 (28 Nov).**');
  });
  it('nothing to write when the record states no pending decision, or another approver’s', () => {
    expect(decisionWritten('The committee is asked to approve.', 'the committee', 'approved', 3, '').changed).toBe(false);
    expect(decisionWritten('Board decision pending.', 'the committee', 'approved', 3, '').changed).toBe(false);
  });
});

// 4 Dec, L-424, a client's Marsh Point: "Approved on v2" appeared beside the source question the handoff left open.
describe('a bare pending line is the approval’s only where it says so', () => {
  const draft = 'Decision owner: the requester of this handoff. Decision pending.\n\n**Which source governs the pickup dock and time: Source A or Source B?**';
  it('leaves an open choice’s "Decision pending." alone', () => {
    expect(decisionWritten(draft, '', 'approved', 2, '')).toEqual({ content: draft, changed: false });
    expect(decisionWritten('Plan status: Decision pending.', '', 'approved', 4, '').changed).toBe(false);
  });
  it('writes the approval where the record says it', () => {
    expect(decisionWritten('Approval of the fact-check: Decision pending.', '', 'approved', 4, '').content).toBe('Approval of the fact-check: Approved on v4.');
    expect(decisionWritten('Status: Approval pending.\nDecision owner: the requester. Decision pending.', '', 'approved', 2, '').content)
      .toBe('Status: Approved on v2.\nDecision owner: the requester. Decision pending.');
  });
});

