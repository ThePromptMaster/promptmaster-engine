import { describe, expect, it } from 'vitest';

import { approvesApproval } from './declines';
import { reservedApprovalAsked } from './left-to-go-approvals';
import { RESEARCH_V1 } from './templates/research.v1';

const QUESTION = `Do you accept the four 'Inconclusive: not tested' verdicts as they stand, or should I first reword the H4 section so it says directly that treating H4 as inconclusive is an interpretation of the plan? If you accept, you tick "I accept the verdict given for each hypothesis as supported by the evidence shown" and the work moves on to Alternative explanations.`;

describe('an approval Go asks for in words of its own, answered "I accept" (1 Dec second pass, research retest)', () => {
  it('a question quoting the approval word for word asks for it', () => {
    const asked = reservedApprovalAsked(RESEARCH_V1, QUESTION, { stageId: 'analysis', open: () => true });
    expect(asked?.criterion.id).toBe('ana.verdicts');
  });

  it('"I accept the verdicts as they stand" gives it; a refusal or a condition does not', () => {
    const label = 'I accept the verdict given for each hypothesis as supported by the evidence shown';
    expect(approvesApproval('I accept the verdicts as they stand on this version of the Analysis. No rewording needed.', label)).toBe(true);
    expect(approvesApproval('I agree with them as written.', label)).toBe(true);
    expect(approvesApproval("I don't accept the H4 verdict.", label)).toBe(false);
    expect(approvesApproval('I accept them once H4 is reworded.', label)).toBe(false);
  });

  it('a question that only mentions accepting something, quoting no approval, asks for none', () => {
    expect(reservedApprovalAsked(RESEARCH_V1, 'Should I accept the reviewer’s suggestion to drop H3?', { stageId: 'analysis', open: () => false })).toBeNull();
  });
});

describe('the user answering Go\'s question about a routine approval gives it (1 Dec second pass, book retest)', () => {
  const template = {
    stages: [{ id: 'draft_chapters', label: 'Draft chapters', exit_criteria: [{ id: 'chapters.approved', label: 'I approve these three chapters as the draft manuscript', check: 'manual', authority: 'delegable', blocking: true }] }],
  } as never;
  const q = 'Are these three chapters ready to approve as the draft manuscript? If yes, tick "I approve these three chapters as the draft manuscript" in the checklist.';

  it('read for the user\'s answer, the quoted routine approval is the one asked', () => {
    expect(reservedApprovalAsked(template, q, { stageId: 'draft_chapters', anyAuthority: true })?.criterion.id).toBe('chapters.approved');
  });

  it('read for what Go may answer itself, it is still not a reserved one', () => {
    expect(reservedApprovalAsked(template, q, { stageId: 'draft_chapters' })).toBeNull();
  });
});
