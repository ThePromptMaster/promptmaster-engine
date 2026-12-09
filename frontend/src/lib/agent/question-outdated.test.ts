import { describe, expect, it } from 'vitest';

import { isClearedNote, needVersionMoved, questionAsks, questionOutdated, type ApprovalsNow, type NeedsUser } from './needs';
import { en as stopEn } from '@/lib/i18n/messages/areas/stop';
import { shownStopReason } from '@/lib/i18n/stop-reasons';

type Question = Extract<NeedsUser, { kind: 'answer_question' }>;

// A client's Birch Hall (8 Dec, dba6f5e8): Go asked at 20:04:51, the user approved Summary v8 from the checklist
// at 20:10:16, and the Finish dialog still listed the question as its only open item.
const BIRCH: Question = {
  kind: 'answer_question',
  question: 'Do you accept version 8 of the final review, with the note "Birch Hall has 8 spare badges.", as finished? If yes, tick "I accept this output as finished". The project can then be finished.',
  control: 'I accept this output as finished',
};
const birchNow = (given: boolean): ApprovalsNow => ({
  given: given ? { 'summary.accepted': true } : {},
  head: () => 'summary-v8',
  criteria: [{ id: 'summary.accepted', stageId: 'summary', label: 'I accept this output as finished' }],
});

// Oak Hall (6 Dec, 9b2e7243): asked of Final handoff v9 at 20:37:36; v10 was saved at 20:39:26 and checked.
const OAK: Question = {
  kind: 'answer_question',
  question: 'Do you approve the revised install handoff (v9)?',
  asks: [{ criterionId: 'final_handoff.approved', stageId: 'final_handoff', versionId: 'handoff-v9' }],
};
const oakNow = (head: string, given = false): ApprovalsNow => ({ given: given ? { 'final_handoff.approved': true } : {}, head: () => head });

describe('a question asking for an approval is over once it is given (Birch Hall)', () => {
  it('found by the control it named, for a question asked before asks were recorded', () => {
    expect(questionAsks(BIRCH, birchNow(false))).toEqual([{ criterionId: 'summary.accepted', stageId: 'summary' }]);
  });
  it('given on the current version: over', () => {
    expect(questionOutdated(BIRCH, birchNow(true))).toBe('given');
  });
  it('not given yet: it stands', () => {
    expect(questionOutdated(BIRCH, birchNow(false))).toBeNull();
  });
  it('a question that asks for no approval is never read this way', () => {
    expect(questionOutdated({ kind: 'answer_question', question: 'Which supplier?' }, birchNow(true))).toBeNull();
  });
});

describe('a question asked of a version the stage has moved past is asked again (Oak Hall)', () => {
  it('v10 saved after the question about v9: moved', () => {
    expect(questionOutdated(OAK, oakNow('handoff-v10'))).toBe('moved');
  });
  it('still on v9: it stands', () => {
    expect(questionOutdated(OAK, oakNow('handoff-v9'))).toBeNull();
  });
  it('the user approved v10 on the stage: given, not moved', () => {
    expect(questionOutdated(OAK, oakNow('handoff-v10', true))).toBe('given');
  });
  it('says so in the words the screen translates', () => {
    const note = needVersionMoved('Final handoff', 10);
    expect(note).toBe(stopEn['stop.versionMoved'].replace('{stage}', 'Final handoff').replace('{n}', '10'));
    expect(shownStopReason('es', note)).toContain('v10');
    expect(shownStopReason('es', note)).not.toBe(note);
  });
  it('is a note with nothing asked, so the card offers Resume and no answer', () => {
    expect(isClearedNote(needVersionMoved('Final equipment note', 6))).toBe(true);
    expect(isClearedNote('Final equipment note is now v6. Do you approve it?')).toBe(false);
  });
});
