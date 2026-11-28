import { describe, expect, it } from 'vitest';

import { decisionIdsOf, seriesCited, stagesExtendingSeries } from './fact-dependencies';

// 28 Nov (Sean, Quartz Transit; L-338): "In the no-recap handoff, side chat cited Final pack v10 and
// flagged that Brief v5 still lacked Q9 and Q10. I'd like the project view itself to show that the
// brief is stale." Q9 and Q10 were judged to concern the drafts, check and pack only.
describe('a decision that continues a series reopens the record of that series', () => {
  it('reads the ids a fact introduces, not the ones it only mentions', () => {
    expect(decisionIdsOf('Simulated Dec 8, Q9. The director authorizes purchasing exactly nine replacement bundles.').map((d) => d.id)).toEqual(['Q9']);
    expect(decisionIdsOf('Simulated Dec 10, Q10. An email forwarded today quotes the authorization from Q9 and adds “please proceed.”').map((d) => d.id)).toEqual(['Q10']);
    expect(decisionIdsOf('Confirmed decision Q2: the launch moves to Thursday December 10 at 11 a.m.').map((d) => d.id)).toEqual(['Q2']);
    expect(decisionIdsOf('D5: Director restores Milwaukee relocation. P4 for List A and P5 for List B have the same text. D6: Director releases P4.').map((d) => d.id)).toEqual(['D5', 'P4', 'D6']);
    expect(decisionIdsOf('Decision A3, simulated Jan 8: two Fern kits were received.').map((d) => d.id)).toEqual(['A3']);
    // Not a model number, a quarter in passing, or a version.
    expect(decisionIdsOf('Revenue in the B2B segment rose; see v5 of the memo.')).toEqual([]);
  });

  it('reads a range as its two ends', () => {
    expect([...seriesCited('Decisions Q1–Q8 are recorded below; Q4 approved the wording.', 'Q')].sort((a, b) => a - b)).toEqual([1, 4, 8]);
  });

  it('the brief that records Q1–Q8 is reopened by Q9; a stage that cites none, or Q9 already, is not', () => {
    const brief = { stage_id: 'brief', label: 'Brief', text: '## Decisions\n| Q1 | Wording v1 approved |\n| Q7 | Damaged bundles |\n| Q8 | Annex for planning only |\nMoving the launch there is not approved (Q7, Q8).' };
    const stock = { stage_id: 'stock', label: 'Stock', text: 'Count 24 sealed map bundles.' };
    const pack = { stage_id: 'pack', label: 'Final pack', text: 'Q9 authorizes nine bundles. Q1 and Q8 stand.' };
    const q9 = 'Simulated Dec 8, Q9. The director authorizes purchasing exactly nine replacement bundles at $40 each.';
    const out = stagesExtendingSeries([q9], [brief, stock, pack]);
    expect(out.map((a) => a.stage_id)).toEqual(['brief']);
    expect(out[0].reason).toMatch(/^It records Q1–Q8, and Q9 was recorded after it: "Simulated Dec 8, Q9\./);
  });

  it('one earlier id is not a series', () => {
    expect(stagesExtendingSeries(['D7: The director withdraws D6.'], [{ stage_id: 'x', label: 'X', text: 'D6 releases P4.' }])).toEqual([]);
  });
});
