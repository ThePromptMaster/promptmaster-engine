import { describe, expect, it } from 'vitest';

import { exportParts, INTERNAL_RECORD, outwardParts, withInternalNote } from './parts';

// 4 Dec, L-434, a client's Briar Crossing: the final stage's v3, as saved.
const BRIAR = `**CUSTOMER-FACING EMAIL (Draft)**

Subject: Update on your Briar Crossing exhibit delivery

Dear Customer,

We are writing about the delivery of your exhibit. The delivery date of December 10, 2026 has been cancelled.

A replacement delivery date has not been confirmed. We will send you our next update on December 9 at noon Central.

We are sorry for the disruption to your plans. Thank you for your patience.

Sincerely,
Briar Crossing

---

**STAFF-ONLY HANDOFF (Internal, do not forward to the customer. Draft)**

**Subject:** Exhibit delivery handoff, BC-7419

**1. Incident reference:** BC-7419

**2. Cause:** packaging quality failure

**3. Rework estimate:** $850

**6. Next customer update:** December 9 at noon Central. Owner: to confirm.

Approval of both drafts: Decision pending.`;

describe('a deliverable with a part for staff only exports the other part alone (L-434, Briar Crossing)', () => {
  it('finds the customer email and the staff-only handoff', () => {
    const parts = exportParts(BRIAR);
    expect(parts.map((p) => [p.label, p.internal])).toEqual([
      ['CUSTOMER-FACING EMAIL (Draft)', false],
      ['STAFF-ONLY HANDOFF (Internal, do not forward to the customer. Draft)', true],
    ]);
  });
  it('the customer part is the subject and body, with nothing of the staff part', () => {
    const [customer] = outwardParts(exportParts(BRIAR));
    expect(customer.body.startsWith('Subject: Update on your Briar Crossing exhibit delivery')).toBe(true);
    expect(customer.body.endsWith('Briar Crossing')).toBe(true);
    for (const internal of ['BC-7419', 'packaging', '$850', 'CUSTOMER-FACING', 'Decision pending', 'Draft']) expect(customer.body).not.toContain(internal);
  });
  it('the whole document says it is an internal record, under its title', () => {
    const whole = withInternalNote(`# Briar Crossing\n\n${BRIAR}`, exportParts(BRIAR));
    expect(whole.startsWith(`# Briar Crossing\n\n${INTERNAL_RECORD}\n\n**CUSTOMER-FACING`)).toBe(true);
    expect(withInternalNote(whole, exportParts(BRIAR))).toBe(whole);
  });
  it('parts under headings, below the document title', () => {
    const doc = '# Vendor notice\n\n## Letter to the vendor\n\nDear vendor, the order stands.\n\n## Internal notes (confidential)\n\nMargin is 12%.';
    const parts = exportParts(doc);
    expect(parts.map((p) => p.internal)).toEqual([false, true]);
    expect(outwardParts(parts).map((p) => p.body)).toEqual(['Dear vendor, the order stands.']);
  });
  it('a document with no internal part, or no parts, is exported whole as before', () => {
    expect(outwardParts(exportParts('## Chapter 1\n\nText.\n\n## Chapter 2\n\nMore.'))).toEqual([]);
    expect(exportParts('One memo with a rule\n\n---\n\nand no labels.')).toEqual([]);
    expect(exportParts('A memo that opens with prose.\n\n## Notes (internal)\n\nx\n\n## Letter\n\ny')).toEqual([]);
    expect(withInternalNote('# Memo\n\nText.', exportParts('# Memo\n\nText.'))).toBe('# Memo\n\nText.');
  });
});
