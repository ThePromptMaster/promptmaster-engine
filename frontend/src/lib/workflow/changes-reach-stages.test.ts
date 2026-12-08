/**
 * L-404/L-405 (3 Dec): a change reaches every stage it concerns. Texts from a client's Willow Room
 * reversal (cdbbb329) and Maple Room (05b04cb6) on production.
 */
import { describe, expect, it } from 'vitest';

import { stagesNamedIn, stagesUsingFacts, withDigits } from './fact-dependencies';

const FEASIBILITY = '{"kind":"stage_items","items":[{"id":"i1","finding":"Seat calculation for tables: 4 tables × at most 6 people per table = 24 seats maximum. Status: Supplied."}]}';
const SEATING = `# Seating plan

| Item | Figure | Source |
|---|---|---|
| Tables | 4 | Supplied |
| Maximum seats (4 × 6) | 24 | Supplied, with arithmetic |

| Table 4 | Seats 19–24 | 6 |`;

describe('the Willow reversal reopens both stages built on four tables', () => {
  it('reads number words as figures, and what the fact stated, not what it replaced', () => {
    expect(withDigits('Exactly four tables, at most six people')).toBe('Exactly 4 tables, at most 6 people');
    const retired = 'Exactly four tables are now available, with at most six people per table. This replaces the three-table limit. All other constraints still apply.';
    const found = stagesUsingFacts([retired], [
      { stage_id: 'feasibility_review', label: 'Feasibility review', text: FEASIBILITY },
      { stage_id: 'seating_plan', label: 'Seating plan', text: SEATING },
    ]);
    expect(found.map((f) => f.stage_id)).toEqual(['feasibility_review', 'seating_plan']);
  });
});

describe('a requirement that names stages reopens each (Maple Room)', () => {
  const stages = [
    { stage_id: 'room_facts', label: 'Room facts', text: 'The room seats 24.' },
    { stage_id: 'setup_plan', label: 'Setup plan', text: 'Setup finished by 8:30 a.m.' },
    { stage_id: 'final_handoff', label: 'Final handoff', text: 'Setup finished by 8:30 a.m.' },
  ];
  it('names Setup plan and Final handoff, not Room facts', () => {
    const req = 'Setup plan places four tables with six seats each and finishes setup by 8:30 a.m. In both Setup plan and Final handoff, label that milestone “Room setup complete”.';
    expect(stagesNamedIn([req], stages).map((s) => s.stage_id)).toEqual(['setup_plan', 'final_handoff']);
  });
  it('a stage list or a request for a new stage is about the workflow, not these stages', () => {
    expect(stagesNamedIn(['Use exactly four separately saved project stages in this order, with these exact titles: Room facts, Setup plan, Readiness check, Final handoff.'], stages)).toEqual([]);
    expect(stagesNamedIn(['Insert Readiness check after Setup plan and before Final handoff.'], stages)).toEqual([]);
  });
  it('an answer names what it names, not what the question it quotes named (8 Dec, a two-scene book)', () => {
    const book = [
      { stage_id: 'editing', label: 'Editing', text: 'x' },
      { stage_id: 'critique', label: 'Critique', text: 'x' },
      { stage_id: 'final_review', label: 'Final review', text: 'x' },
    ];
    const fact =
      "Decision: Decided by the user — asked \"The continuity check and the critique were done on earlier copies of the story. Since then, Editing cut the middle mention of the merged warmth and replaced 'Callow Street' with 'Wrenhaven Row'. Should the current text be critiqued again before the story is closed? If yes, the work goes back to Critique, the reviewer reads the current text, and any new findings come back to you. If no, Final review states that those two reviews covered earlier copies, lists the Editing changes they did not see, and closes the record on the text as it stands.\", answered: No. Final review has already checked the current text (Editing v4). Close the record on the text as it stands.";
    expect(stagesNamedIn([fact], book).map((s) => s.stage_id)).toEqual(['final_review']);
  });
  it('a one-word name counts only as a name, not a sentence’s first word', () => {
    const one = [{ stage_id: 'schedule', label: 'Schedule', text: 'x' }];
    expect(stagesNamedIn(['Schedule the delivery for Thursday.'], one)).toEqual([]);
    expect(stagesNamedIn(['Show the new date in the Schedule as well.'], one).map((s) => s.stage_id)).toEqual(['schedule']);
  });
});
