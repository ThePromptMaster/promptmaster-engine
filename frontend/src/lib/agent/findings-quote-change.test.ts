import { describe, expect, it } from 'vitest';

import { findingsQuoteChange, type UpstreamChange } from './recheck-first';

const change = (before: string, after: string): UpstreamChange => ({
  stageId: 'handoff_draft', label: 'Handoff draft',
  before: { id: 'v2', number: 2, content: before },
  after: { id: 'v3', number: 3, content: after },
});

describe('a check whose findings quote what a change took out is checked again (1 Dec second pass, Pine Bell)', () => {
  const draft = change(
    "| A | Bay 1 | 12 | **Cleared.** Thursday's Lot A clearance applies. |",
    '| A | Bay 1 | 12 | **Cleared Thursday.** |'
  );

  it('the accepted finding quoting the edited row', () => {
    expect(findingsQuoteChange(['Table, Lot A row: "Thursday\'s Lot A clearance applies." The Bay 2 and Bay 3 rows repeat it.'], [draft])).toBe(true);
  });

  it('a finding quoting text the change kept, or quoting nothing, does not', () => {
    expect(findingsQuoteChange(['Bay 1 row: "| A | Bay 1 | 12 |" is fine.'], [draft])).toBe(false);
    expect(findingsQuoteChange(['The site total should be stated once.'], [draft])).toBe(false);
  });
});
