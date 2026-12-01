import { describe, expect, it, vi } from 'vitest';

import type { ProjectFact } from '@/types/project';
import { factValues } from './fact-values';
import { applyChangesLabel, describeFactChange, factChangeGroup, factChangesFromRevision, newFactNote, newFactSource, revertsUserVersion, withMeaningChanges } from './fact-reconcile';

const fact = (id: string, statement: string, kind: ProjectFact['kind'] = 'fact'): ProjectFact =>
  ({ id, statement, subject: null, kind, source_kind: 'chat', source_ref: {}, retired_at: null, supersedes: null, created_at: '2026-10-10T00:00:00Z' }) as unknown as ProjectFact;

const BEFORE = 'Hi team, join me for lunch on Thursday at 12:30 in the big room. Attendance is optional; bring your own lunch.';
const AFTER = 'Hi team, join me for lunch on Wednesday at 1:00 p.m. in the big room. Attendance is optional; bring your own lunch.';
const INSTRUCTION = 'Change it to Wednesday at 1:00 p.m., under 70 words, keep the warm tone, optional attendance and bring-your-own-lunch.';

describe('weekdays, times and length limits are values (10 Oct, Sean: lunch invitation)', () => {
  it('reads them however they are written', () => {
    expect(factValues('Thursday at 12:30').weekdays).toEqual(['thursday']);
    expect(factValues('Thursday at 12:30').times).toEqual(['12:30']);
    expect(factValues('1:00 p.m.').times).toEqual(['13:00']);
    expect(factValues('1 pm').times).toEqual(['13:00']);
    expect(factValues('Keep it under 120 words').limits).toEqual(['word:120']);
    expect(factValues('70 words or fewer').limits).toEqual(['word:70']);
    expect(factValues('a one-page plan').limits).toEqual(['page:1']);
  });

  it('a time or a limit is not also read as bare numbers', () => {
    expect(factValues('Thursday at 12:30, under 120 words').numbers).toEqual([]);
  });
});

describe('the facts a "Change it" revision changes', () => {
  const facts = [
    fact('a', 'The lunch is on Thursday at 12:30.'),
    fact('b', 'Invitation must be under 120 words.', 'requirement'),
    fact('c', 'Attendance is optional.'),
    fact('d', 'Budget is $200 for drinks.'),
  ];

  it('offers each fact whose value the revision replaced, with the user\'s words', () => {
    const out = factChangesFromRevision({ facts, instruction: INSTRUCTION, before: BEFORE, after: AFTER });
    expect(out.map((c) => c.fact.id)).toEqual(['a', 'b']);
    expect(out[0].proposed).toBe('The lunch is on Wednesday at 1:00 p.m.');
    expect(describeFactChange(out[0])).toBe('Thursday → Wednesday; 12:30 p.m. → 1:00 p.m.');
    expect(out[1].proposed).toBe('Invitation must be under 70 words.');
  });

  it('leaves a fact alone when the revision did not touch its value', () => {
    const out = factChangesFromRevision({ facts, instruction: 'Make it warmer.', before: BEFORE, after: BEFORE.replace('Hi team', 'Hello everyone') });
    expect(out).toEqual([]);
  });

  it('a value the old version never stated is not changed by a new one appearing', () => {
    const out = factChangesFromRevision({
      facts: [fact('d', 'Budget is $200 for drinks.')],
      instruction: 'Mention that parking costs $5.',
      before: BEFORE,
      after: `${BEFORE} Parking costs $5.`,
    });
    expect(out).toEqual([]);
  });

  it('a limit on another unit is not replaced', () => {
    const out = factChangesFromRevision({ facts: [fact('p', 'The plan fits on one page.', 'requirement')], instruction: 'Keep it under 300 words.', before: BEFORE, after: BEFORE });
    expect(out).toEqual([]);
  });

  it('a retired fact is not offered', () => {
    const retired = { ...fact('a', 'The lunch is on Thursday at 12:30.'), retired_at: '2026-10-10T01:00:00Z' } as ProjectFact;
    expect(factChangesFromRevision({ facts: [retired], instruction: INSTRUCTION, before: BEFORE, after: AFTER })).toEqual([]);
  });
});

describe('a revision that would undo the user\'s own version', () => {
  const facts = [fact('a', 'The lunch is on Thursday at 12:30.')];
  it('is found when it puts back what the stale fact says', () => {
    const out = revertsUserVersion({ facts, userText: AFTER, generated: BEFORE });
    expect(out.map((c) => `${c.was} → ${c.now}`)).toEqual(['Wednesday → Thursday', '1:00 p.m. → 12:30 p.m.']);
  });
  it('is not found when the revision keeps the user\'s values', () => {
    expect(revertsUserVersion({ facts, userText: AFTER, generated: AFTER.replace('Hi team', 'Hello all') })).toEqual([]);
  });
  it('a fact recorded after the user\'s version is their later word', () => {
    expect(revertsUserVersion({ facts, userText: AFTER, generated: BEFORE, userChosenAt: '2026-10-09T00:00:00Z' })).toEqual([]);
  });
  it('a value no fact states is not a reversal', () => {
    expect(revertsUserVersion({ facts: [], userText: AFTER, generated: BEFORE })).toEqual([]);
  });
});

describe('a change of meaning, not a value (L-72, 11 Oct: in-office to fully remote)', () => {
  const facts = [fact('o', 'The team is five people, initially in-office.'), fact('a', 'The lunch is on Thursday at 12:30.')];
  const before = 'Day one happens at the office on Thursday at 12:30.';
  const after = 'Day one happens on video on Wednesday at 1:00 p.m. The team works fully remote.';
  it('asks only about the facts the value matcher did not offer, and adds what comes back', async () => {
    const values = factChangesFromRevision({ facts, instruction: 'Make it remote, Wednesday at 1:00 p.m.', before, after });
    const check = vi.fn(async (req: { facts: { id: string }[] }) => {
      expect(req.facts.map((f) => f.id)).toEqual(['o']);
      return { changes: [{ fact_id: 'o', proposed: 'The team is five people, fully remote.', quote: 'The team works fully remote.', why: 'now remote' }] };
    });
    const all = await withMeaningChanges(values, { facts, instruction: 'Make it remote, Wednesday at 1:00 p.m.', before, after }, check);
    expect(all.map((c) => [c.fact.id, c.proposed])).toEqual([
      ['a', 'The lunch is on Wednesday at 1:00 p.m.'],
      ['o', 'The team is five people, fully remote.'],
    ]);
    expect(describeFactChange(all[1])).toBe('now remote — “The team works fully remote.”');
  });
  it('a failed check leaves the value changes as they were', async () => {
    const values = factChangesFromRevision({ facts, instruction: 'x', before, after });
    expect(await withMeaningChanges(values, { facts, instruction: 'x', before, after }, async () => { throw new Error('down'); })).toEqual(values);
  });
});

describe('the facts review keeps changed values, new facts and requests apart (17 Oct, Sean, HARBOR)', () => {
  it('groups each change by kind and labels the button by count', async () => {
    const facts = [fact('f1', 'Lunch is Thursday at 12:30.')];
    const values = factChangesFromRevision({ facts, instruction: INSTRUCTION, before: BEFORE, after: AFTER });
    const check = vi.fn(async () => ({
      changes: [],
      additions: [
        { statement: 'Elena approved a November 24 launch.', kind: 'fact' as const, quote: 'Elena approved a November 24 launch' },
        { statement: 'Omar proposes moving testing to November 20.', kind: 'fact' as const, quote: 'Omar proposes moving testing to November 20', request: true },
      ],
    }));
    const all = await withMeaningChanges(values, { facts, instruction: 'Elena approved a November 24 launch. Omar proposes moving testing to November 20.', before: BEFORE, after: AFTER }, check);
    expect(all.map(factChangeGroup)).toEqual(['changed', 'new', 'request']);
    expect(applyChangesLabel(all.length)).toBe('Apply and record 3 changes');
    expect(applyChangesLabel(1)).toBe('Apply and record 1 change');
  });
});

describe('an authority granting something is an approval, not a request (18 Oct, Sean, Ridgeway)', () => {
  const CEO = 'The CEO authorizes the process-improvement initiative for up to 75 staff hours over five weeks, using the existing team with no incremental spending.';
  const COO = 'The COO asks purchasing to order the $900,000 inspection system immediately.';
  it('lists the CEO line under approvals, with who granted it, and the COO line as a request', async () => {
    const check = vi.fn(async () => ({
      changes: [],
      additions: [
        { statement: 'The CEO authorized up to 75 staff hours. This supersedes the proposed 100 hours.', kind: 'requirement' as const, quote: CEO, approval: true, approved_by: 'CEO' },
        { statement: 'The COO has asked purchasing to order the $900,000 inspection system.', kind: 'fact' as const, quote: COO, request: true },
      ],
    }));
    const [ceo, coo] = await withMeaningChanges([], { facts: [], instruction: `${CEO} ${COO}`, before: 'a', after: 'b' }, check);
    expect([factChangeGroup(ceo), factChangeGroup(coo)]).toEqual(['approval', 'request']);
    expect(newFactNote(ceo)).toBe(`Approved by the CEO, from your instruction — “${CEO}”`);
    expect(newFactNote(coo)).toMatch(/^Recorded as a request, not an approval/);
    expect(newFactSource(ceo, { via: 'revision' })).toEqual({ via: 'revision', approval: true, approved_by: 'CEO' });
    expect(newFactSource(coo, { via: 'revision' })).toEqual({ via: 'revision', request: true });
  });

  it('names a person without "the"', () => {
    const c = { fact: { id: 'new:0', statement: '', subject: null, kind: 'fact' as const }, changes: [{ kind: 'new' as const, was: '', now: 'from your instruction — “x”' }], proposed: 'Elena approved it.', approvedBy: 'Elena' };
    expect(newFactNote(c)).toBe('Approved by Elena, from your instruction — “x”');
  });
});

describe('a replaced value takes the new value written in its place (18 Oct, production pass)', () => {
  const facts = [
    fact('d', 'As of November 6, 2026.'),
    fact('e', 'Sponsor Elena approved a November 20 launch and a $40,000 budget. Only Elena can approve date or budget changes.'),
  ];
  const before = '## Status Project TIDEWATER is approved for a November 20 launch. The approved budget is $40,000. ## Key facts As of November 6, 2026.';
  const after = '## Status Project TIDEWATER is approved for a November 24, 2026 launch. The approved budget is $44,000. ## Key facts As of November 7, 2026.';
  const instruction = 'Update as of November 7, 2026. Elena approved changing the launch to November 24, 2026 and increasing the approved budget to $44,000.';

  it('the launch moves to November 24, the report date to November 7', () => {
    const changes = factChangesFromRevision({ facts, instruction, before, after });
    expect(changes.map((c) => [c.fact.id, c.proposed])).toEqual([
      ['d', 'As of November 7, 2026.'],
      ['e', 'Sponsor Elena approved a November 24 launch and a $44,000 budget. Only Elena can approve date or budget changes.'],
    ]);
  });

  it('a new fact that repeats a changed value is offered once', async () => {
    const values = factChangesFromRevision({ facts, instruction, before, after });
    const all = await withMeaningChanges(values, { facts, instruction, before, after }, async () => ({
      changes: [],
      additions: [
        { statement: 'As of November 7, 2026.', kind: 'fact', quote: 'Update as of November 7, 2026.' },
        { statement: 'Elena approved changing the launch to November 24, 2026.', kind: 'fact', quote: 'Elena approved changing the launch to November 24, 2026' },
      ],
    }));
    expect(all.map((c) => c.proposed)).toEqual([
      'As of November 7, 2026.',
      'Sponsor Elena approved a November 24 launch and a $44,000 budget. Only Elena can approve date or budget changes.',
      'Elena approved changing the launch to November 24, 2026.',
    ]);
  });
});

describe('a recorded answer is matched on its answer only (18 Oct, pilot)', () => {
  it('a figure inside the question Go asked is not offered for change', () => {
    const facts = [fact('q', 'Decided by the user — asked "Should I add the remaining-budget calculation ($40,000 − $15,000 = $25,000) to the status summary?", answered: No, keep the pack as it is')];
    const before = 'Budget $40,000. Spent $15,000. Remaining $25,000.';
    const after = 'Budget $40,000. Spent $18,000. Remaining $22,000.';
    expect(factChangesFromRevision({ facts, instruction: 'Spending to date is $18,000.', before, after })).toEqual([]);
  });
});

/**
 * 2 Nov, production pass on Sean's photography brief. His instruction:
 * "Replace the $400 minimum unspent reserve with $800. Replace the $40 ticket
 * price with $30. … Keep the complete final plan under 600 words and the
 * promotional message under 80 words." The facts were offered as "Tickets cost
 * $800 per person", the plan's limit as 80 words and the message's as 600.
 */
describe('a value is replaced by the one the user names in its place (2 Nov, photography workshop)', () => {
  const facts = [
    fact('t', 'Tickets cost $40 per person.'),
    fact('r', 'At least $400 must remain unspent.'),
    fact('c', 'Check whether either workshop can operate at capacity while preserving the $400 reserve.', 'requirement'),
    fact('w', 'Whole document under 600 words, including headings and tables.', 'requirement'),
    fact('p', 'Promotional message under 80 words, counted within the 600-word limit.', 'requirement'),
    fact('f', 'The organizer has $1,200 available.'),
    fact('m', 'Each attendee incurs $5 in materials.'),
  ];
  const instruction =
    'Replace the $400 minimum unspent reserve with $800. Replace the $40 ticket price with $30. Funds remain $1,200. Materials remain $5 per attendee.\n\n' +
    'Keep the complete final plan under 600 words and the promotional message under 80 words.';
  const before = '| Fact | $1,200 available; at least $400 must remain unspent |\n| Fact | Ticket $40 per person; materials $5 |\nUnder 600 words.';
  const after = '| Fact | $1,200 available; at least $800 must remain unspent |\n| Fact | Ticket $30 per person; materials $5 |\nSpendable: $1,200 − $800 = $400.';

  it('the ticket takes $30 and the reserve $800; the restated limits and amounts are kept', () => {
    const out = factChangesFromRevision({ facts, instruction, before, after });
    expect(out.map((c) => [c.fact.id, c.proposed])).toEqual([
      ['t', 'Tickets cost $30 per person.'],
      ['r', 'At least $800 must remain unspent.'],
      ['c', 'Check whether either workshop can operate at capacity while preserving the $800 reserve.'],
    ]);
  });

  it('pairs each old value with the new one nearest it in one sentence', () => {
    const out = factChangesFromRevision({
      facts,
      instruction: 'Raise the unspent reserve from $400 to $800 and cut the ticket price from $40 to $30.',
      before, after,
    });
    expect(out.find((c) => c.fact.id === 't')?.proposed).toBe('Tickets cost $30 per person.');
    expect(out.find((c) => c.fact.id === 'r')?.proposed).toBe('At least $800 must remain unspent.');
  });

  it('a fact that already holds the new value is not offered the old one back', () => {
    const updated = [fact('r2', 'At least $800 must remain unspent.'), fact('c2', 'Check capacity while preserving the $800 reserve.', 'requirement'), fact('t', 'Tickets cost $40 per person.')];
    const out = factChangesFromRevision({ facts: updated, instruction, before: after, after });
    expect(out.map((c) => [c.fact.id, c.proposed])).toEqual([['t', 'Tickets cost $30 per person.']]);
    const said = factChangesFromRevision({ facts: [fact('s', 'The ticket price is $30 per person, replacing $40.')], instruction: 'The ticket price is $35, replacing $30.', before: 'Ticket $30.', after: 'Ticket $35.' });
    expect(said.map((c) => c.proposed)).toEqual(['The ticket price is $35 per person, replacing $40.']);
  });

  it('what a fact records it replaced is its history, never changed (2 Nov, production pass)', () => {
    const recorded = [fact('n', 'The ticket price is $30 per person, replacing $40.'), fact('t', 'Tickets cost $40 per person.')];
    const out = factChangesFromRevision({ facts: recorded, instruction, before: after, after });
    expect(out.map((c) => [c.fact.id, c.proposed])).toEqual([['t', 'Tickets cost $30 per person.']]);
    // "not" and "from" in a fact's own words are not a record of replacement.
    const capped = factChangesFromRevision({ facts: [fact('x', 'Do not spend more than $300.')], instruction: 'Replace the $300 spending cap with $250.', before: 'Spend at most $300.', after: 'Spend at most $250.' });
    expect(capped.map((c) => c.proposed)).toEqual(['Do not spend more than $250.']);
  });

  it('a sentence about something else does not change a fact that happens to share the value', () => {
    const venue = fact('v', 'The venue deposit is $400.');
    const out = factChangesFromRevision({ facts: [venue], instruction: 'Replace the $400 minimum unspent reserve with $800.', before: 'Deposit $400.', after: 'Deposit $400.' });
    expect(out).toEqual([]);
  });

  it('a limit the instruction changes is still changed', () => {
    const out = factChangesFromRevision({ facts, instruction: 'Change the whole document limit to under 500 words.', before, after: before });
    expect(out.map((c) => [c.fact.id, c.proposed])).toEqual([['w', 'Whole document under 500 words, including headings and tables.']]);
  });
});

describe('a change to one item stays with that item (L-270, 21 Nov, Sean, scanner replacement)', () => {
  // His facts and instruction, word for word; Final memo v3 → v4, the table and the sums.
  const facts = [
    fact('b', 'Option B: two vendors; $49,000 equipment and installation + $6,000 training; all three sites live by December 18'),
    fact('c', 'Option C: in-house installation; $44,000 equipment and labor + $6,000 training; two sites live by December 18, third site live December 22'),
    fact('a', 'Option A: one vendor; $47,000 equipment and installation + $6,000 training; two sites live by December 16, third site live December 21'),
    fact('cap', 'Requirement: Hard $60,000 all-in budget, including a mandatory $5,000 contingency', 'requirement'),
  ];
  const instruction =
    'The Option B vendor has corrected the training charge from $6,000 to $7,500. All other quoted costs, dates, and requirements stay the same. Please update the memo to reflect the corrected quote.';
  const rowA = '| A: one vendor | $47,000 | $6,000 | $5,000 | **$58,000** | $2,000 under (pass) |';
  const rowC = '| C: in-house install | $44,000 | $6,000 | $5,000 | **$55,000** | $5,000 under (pass) |';
  const before = [
    rowA,
    '| B: two vendors | $49,000 | $6,000 | $5,000 | **$60,000** | At the cap (pass) |',
    rowC,
    '- **A:** $47,000 + $6,000 + $5,000 = $58,000.',
    '- **B:** $49,000 + $6,000 + $5,000 = $60,000.',
    '- **C:** $44,000 + $6,000 + $5,000 = $55,000.',
  ].join('\n');
  const after = [
    rowA,
    '| B: two vendors | $49,000 | $7,500 | $5,000 | **$61,500** | $1,500 over (fail) |',
    rowC,
    '- **A:** $47,000 + $6,000 + $5,000 = $58,000.',
    '- **B:** $49,000 + $7,500 + $5,000 = $61,500. $61,500 − $60,000 = $1,500 over the cap.',
    '- **C:** $44,000 + $6,000 + $5,000 = $55,000.',
  ].join('\n');

  it('only Option B\'s fact is offered for $7,500; A and C keep $6,000', () => {
    const out = factChangesFromRevision({ facts, instruction, before, after });
    expect(out.map((c) => c.fact.id)).toEqual(['b']);
    expect(out[0].proposed).toBe('Option B: two vendors; $49,000 equipment and installation + $7,500 training; all three sites live by December 18');
  });

  it('a revision that also rewrote Option A\'s row does not get Option A\'s fact changed', () => {
    const wrong = after.replace(rowA, '| A: one vendor | $47,000 | $7,500 | $5,000 | **$59,500** | $500 under (pass) |').replace('**A:** $47,000 + $6,000 + $5,000 = $58,000', '**A:** $47,000 + $7,500 + $5,000 = $59,500');
    const out = factChangesFromRevision({ facts, instruction, before, after: wrong });
    expect(out.map((c) => c.fact.id)).toEqual(['b']);
  });

  it('a sentence about every option changes them all', () => {
    const all = after.replaceAll('$6,000', '$7,500');
    const out = factChangesFromRevision({ facts, instruction: 'Every option\'s training charge is now $7,500 instead of $6,000.', before, after: all });
    expect(out.map((c) => c.fact.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('one option\'s change does not rewrite a fact about every option', () => {
    const general = [fact('g', 'Each option includes a $6,000 training charge.')];
    const out = factChangesFromRevision({ facts: general, instruction, before, after });
    expect(out).toEqual([]);
  });

  it('a change the model reads in meaning is dropped for an option the instruction does not name', async () => {
    const check = vi.fn(async () => ({
      changes: [
        { fact_id: 'a', proposed: 'Option A: … + $7,500 training', quote: '$7,500', why: 'training corrected' },
        { fact_id: 'cap', proposed: 'Requirement: Hard $61,500 all-in budget', quote: '$61,500', why: 'budget' },
      ],
    }));
    const out = await withMeaningChanges([], { facts: facts.filter((f) => f.id !== 'b'), instruction, before, after }, check);
    expect(out.map((c) => c.fact.id)).toEqual(['cap']);
  });
});

describe('the user\'s decision is never offered for change (L-278, 22 Nov, production pass of Sean\'s scanner case)', () => {
  // Project 90ef866a: Option B decided at $60,000 by the option button, then Sean's correction to B's training.
  const decision = {
    ...fact('d', 'Decided by the user — on "I choose the option to approve" (Decision): Option B: two vendors, $60,000 all-in, all three sites live by December 18.'),
    source_kind: 'user_edit',
    source_ref: { criterion_id: 'approver_decision.approved', choice: 'Option B: two vendors, $60,000 all-in, all three sites live by December 18', stage_id: 'approver_decision' },
  } as unknown as ProjectFact;
  const optionB = fact('b', 'Option B: two vendors; $49,000 equipment and installation + $6,000 training; all three sites live by December 18');
  const instruction =
    'The Option B vendor has corrected the training charge from $6,000 to $7,500. All other quoted costs, dates, and requirements stay the same. Please update the memo to reflect the corrected quote.';
  const before = 'Option B is approved: two vendors, $60,000 all-in, all three sites live by December 18.\n- **B:** $49,000 + $6,000 + $5,000 = $60,000.';
  const after = 'No option qualifies. Option B was approved at $60,000 all-in; it is now $61,500 all-in.\n- **B:** $49,000 + $7,500 + $5,000 = $61,500.';
  // What the model's meaning check offered on production, ticked by default.
  const rewrite = {
    fact_id: 'd',
    proposed: 'Decided by the user — on "I choose the option to approve" (Decision): Option B: two vendors, $60,000 all-in as approved, now $61,500 all-in after the vendor\'s corrected training charge, all three sites live by December 18',
    quote: 'which raises Option B\'s all-in total to $61,500',
    why: 'Option B\'s all-in total rose from $60,000 to $61,500',
  };

  it('the value pass offers Option B\'s fact and not the decision', () => {
    const out = factChangesFromRevision({ facts: [decision, optionB], instruction, before, after });
    expect(out.map((c) => c.fact.id)).toEqual(['b']);
  });

  it('the meaning check is not shown the decision, and a change it returns for it is dropped', async () => {
    const check = vi.fn(async (_req: { facts: { id: string }[] }) => ({ changes: [rewrite] }));
    const values = factChangesFromRevision({ facts: [decision, optionB], instruction, before, after });
    const out = await withMeaningChanges(values, { facts: [decision, optionB], instruction, before, after }, check);
    expect(out.map((c) => c.fact.id)).toEqual(['b']);
    expect(check.mock.calls[0]![0].facts.map((f) => f.id)).not.toContain('d');
  });

  it('a decision line with no criterion on it is the user\'s decision too', async () => {
    const typed = fact('t', 'Decided by the user: Approve Option B at $60,000 all-in.');
    const check = vi.fn(async () => ({ changes: [{ ...rewrite, fact_id: 't' }] }));
    const out = await withMeaningChanges(factChangesFromRevision({ facts: [typed], instruction, before, after }), { facts: [typed], instruction, before, after }, check);
    expect(out).toEqual([]);
  });
});

describe('going back to the value a fact records as replaced (L-393, 30 Nov production pass, Copper Fern)', () => {
  const corrected = fact('e', 'Copper Fern confirmed correction: EBITDA is $3.8m, superseding $4m. Purchase price remains $16m and the maximum remains 4.5x EBITDA.');
  const before = 'Adjusted EBITDA is $3.8m. At a $16m price that is 4.21x EBITDA, within the 4.5x maximum.';
  const after = 'Adjusted EBITDA is $4m. At a $16m price that is 4.0x EBITDA, within the 4.5x maximum.';

  it('the clause names the value being replaced, not the value restored', () => {
    const [change] = factChangesFromRevision({ facts: [corrected], instruction: '', before, after });
    expect(change.proposed).toBe('Copper Fern confirmed correction: EBITDA is $4m, superseding $3.8m. Purchase price remains $16m and the maximum remains 4.5x EBITDA.');
    expect(change.changes).toEqual([{ kind: 'money', was: '$3.8m', now: '$4m' }]);
  });

  it('a move to a third value keeps the clause as the fact wrote it', () => {
    const [change] = factChangesFromRevision({ facts: [corrected], instruction: '', before, after: after.replace('$4m', '$4.2m') });
    expect(change.proposed).toContain('EBITDA is $4.2m, superseding $4m.');
  });
});
