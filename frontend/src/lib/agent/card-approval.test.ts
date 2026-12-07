import { describe, expect, it } from 'vitest';

import { cardApproval } from './needs';

// 7 Dec production pass, a Maple Room rebuild (L-460). Go stopped on Final handoff v13 with "The check of this
// version found 1 problem(s) Go has not fixed … Approving accepts it as it stands"; on v8 it asked with no word
// of its check's three findings, and "Approve and resume" was saved "over its check" all the same.
const need = {
  kind: 'tick_criterion' as const, stageId: 'final_handoff', criterionId: 'final_handoff.approved',
  label: 'I approve this one-page setup handoff for the Maple Room', authority: 'reserved' as const,
};

describe("a press of Go's approval card", () => {
  it('that showed what the check found is given over the check, with the finding as its reason', () => {
    const pressed = cardApproval({ ...need, checkFound: { count: 1, finding: '"This whole handoff is approved for setup." says more than the supplied facts' } });
    expect(pressed.overCheck).toBe(true);
    expect(pressed.reason).toBe('Approved as it stands; its check found 1 problem: "This whole handoff is approved for setup." says more than the supplied facts');
  });
  it("keeps the user's own words when they gave a reason", () => {
    expect(cardApproval({ ...need, checkFound: { count: 3, finding: 'x' } }, 'The setup lead has read it.')).toEqual({ reason: 'The setup lead has read it.', overCheck: true });
  });
  it('that said nothing of a check is an ordinary tick, held on the stage if the check found problems', () => {
    expect(cardApproval(need)).toEqual({ reason: undefined, overCheck: false });
  });
});
