import { describe, expect, it } from 'vitest';

import { approverName, decisionWritten, otherApprovalWritten, pendingWords } from './decision-status';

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


/**
 * L-518 (10 Dec): approval words the writers wrote in other forms. A client's Birch Dock memo said "Approval status:
 * Pending" under its approval; Maple v6 said "It has not been approved, sent or shared" on the text approved; Silver
 * Alder's handoff said of Outreach "Not given for v3" while Outreach v3 stood approved.
 */
describe('approval words in other forms', () => {
  it('a label form reads as the approval on record, bold or not', () => {
    expect(decisionWritten('Approval status: Pending', '', 'approved', 2, '').content).toBe('Approval status: Approved on v2.');
    expect(decisionWritten('**Approval status:** Pending.', '', 'approved', 2, '').content).toBe('**Approval status:** Approved on v2.');
    expect(decisionWritten('Sign-off: awaiting approval', '', 'declined', 4, '').content).toBe('Sign-off: Declined on v4.');
  });
  it('a bare "Status: pending" is not about approval and stays', () => {
    expect(decisionWritten('Status: pending', '', 'approved', 2, '').changed).toBe(false);
    expect(decisionWritten('Status: pending approval', '', 'approved', 2, '').content).toBe('Status: Approved on v2.');
  });
  it('"has not been approved" about this record says it was, and keeps what was not done', () => {
    expect(decisionWritten('It has not been approved, sent or shared.', '', 'approved', 6, '').content).toBe('It was approved on v6; it has not been sent or shared.');
    expect(decisionWritten('This memo has not yet been approved.', '', 'approved', 6, '').content).toBe('This memo was approved on v6.');
  });
  it('a line about another record says its standing approval, at that version only', () => {
    const text = 'Outreach v3: approval Not given for v3.\nScreening guide v2: approval pending.';
    const out = otherApprovalWritten(text, ['Outreach'], ['Screening guide'], 3);
    expect(out).toContain('Outreach v3: approval Approved on v3.');
    expect(out).toContain('Screening guide v2: approval pending.');
    expect(otherApprovalWritten('Outreach v2: not yet approved.', ['Outreach'], [], 3)).toBe('Outreach v2: not yet approved.');
  });
});
