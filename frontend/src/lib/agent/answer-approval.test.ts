import { describe, expect, it } from 'vitest';

import { approvalInAnswer } from './answer-approval';

// 7 Dec hand pass, a Kestrel Hall rebuild (production): Go asked this of Chair count v2 while v1 was on screen.
const kestrel = {
  stages: [
    { id: 'chair_count', label: 'Chair count', renderer: 'prose', exit_criteria: [
      { id: 'chair_count.objective', label: 'Objective is stated', check: 'auto' },
      { id: 'chair_count.written', label: 'Chair count is written', check: 'auto' },
      { id: 'chair_count.approved', label: 'I approve the chair count', check: 'manual', authority: 'reserved' },
    ] },
    { id: 'setup_note', label: 'Setup note', renderer: 'prose', exit_criteria: [
      { id: 'setup_note.written', label: 'Setup note is written', check: 'auto' },
      { id: 'setup_note.approved', label: 'I approve the setup note', check: 'manual', authority: 'reserved' },
    ] },
  ],
} as never;
const QUESTION = 'Do you approve the chair count as written, so the work can move on to the setup note for the hall manager? You can also tick "I approve the chair count" in the "To finish this stage" checklist.\n\nThe button is "I approve the chair count", in the "To finish this stage" checklist.';
const versions = (id: string) => (id === 'chair_count' ? [{ id: 'cc1', version_number: 1 }, { id: 'cc2', version_number: 2 }] : []);
const ask = (answer: string) =>
  approvalInAnswer({ template: kestrel, stageId: 'chair_count', question: QUESTION, answer, choices: ['I approve the chair count', 'I want changes to the chair count first'], open: () => true, versions });

describe('the approval an answer at Go\'s question would give or decline (L-438)', () => {
  it('the offered choice and a typed approval give the chair count\'s approval', () => {
    expect(ask('I approve the chair count')).toEqual({ criterionId: 'chair_count.approved', stageId: 'chair_count', gives: 'approval' });
    expect(ask('I approve the chair count as written.')).toEqual({ criterionId: 'chair_count.approved', stageId: 'chair_count', gives: 'approval' });
  });

  it('a version named in the answer is the one it would be given on', () => {
    expect(ask('I approve the chair count v1')?.versionId).toBe('cc1');
  });

  it('an answer that only sequences the work gives nothing', () => {
    expect(ask('Draft the setup note first. I will decide on the chair count later.')).toBeNull();
    expect(ask('I want changes to the chair count first')).toBeNull();
  });

  it('a decline is one too', () => {
    expect(ask('I decline the chair count: the bench count is wrong.')?.gives).toBe('decline');
  });
});
