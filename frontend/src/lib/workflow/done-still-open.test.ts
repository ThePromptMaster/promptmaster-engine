import { describe, expect, it } from 'vitest';

import { doneStillOpen, usersOwnFacts } from './done-still-open';
import { withGoFacts } from './brief-change';
import { factLine, factsText } from './facts';
import type { ProjectFact } from '@/types/project';

/** 28 Nov (Sean, Northline): Legal v4 recorded the verification and kept the task Open (L-358). */
const LEGAL_V4 = `# Northline PE: Legal Checklist

## Tasks

| # | Task | Status | Owner |
|---|---|---|---|
| 1 | Verify entity names | Open | Owner: to confirm |

## Record status

Legal counsel has verified the entity names against the signed charter and acquisition agreement. Task 1 stays open because the checklist requires it to be left open.`;
const VERIFIED = { statement: 'Legal counsel has verified the entity names against the signed charter and acquisition agreement.' };

describe('a task the user said is done, still marked open (L-358)', () => {
  it('Legal v4: the verified task is still Open', () => {
    expect(doneStillOpen(LEGAL_V4, [VERIFIED])).toEqual([{ task: 'Verify entity names', status: 'Open', fact: VERIFIED.statement }]);
  });

  it('marked done, it is not', () => {
    expect(doneStillOpen(LEGAL_V4.replace('| Open |', '| Done |'), [VERIFIED])).toEqual([]);
  });

  it('a fact that does not say it was done, or is about something else, changes nothing', () => {
    expect(doneStillOpen(LEGAL_V4, [{ statement: 'Legal counsel will verify the entity names next week.' }])).toEqual([]);
    expect(doneStillOpen(LEGAL_V4, [{ statement: 'The seller confirmed the $62m bid.' }])).toEqual([]);
  });

  it('an approval is never done by a fact', () => {
    const table = '| Item | Status |\n|---|---|\n| Committee approval of the $62m bid | Pending |';
    expect(doneStillOpen(table, [{ statement: 'The committee approval of the $62m bid was confirmed by email.' }])).toEqual([]);
  });

  it("only the user's own facts count, not Go's or the setup's", () => {
    const facts = [
      { ...VERIFIED, origin: 'user_stated', retired_at: null },
      { statement: 'Chosen by Go …', origin: 'model_assumed', retired_at: null },
      { statement: 'old', origin: 'user_stated', retired_at: '2026-11-28T13:00:00Z' },
    ] as Pick<ProjectFact, 'statement' | 'origin' | 'retired_at'>[];
    expect(usersOwnFacts(facts).map((f) => f.statement)).toEqual([VERIFIED.statement]);
  });
});

const fact = (id: string, statement: string, origin: ProjectFact['origin'], created_at: string) =>
  ({ id, statement, origin, kind: 'fact', subject: null, source_ref: {}, retired_at: null, created_at }) as unknown as ProjectFact;

describe("Go's facts and the user's are two changes (L-359)", () => {
  // Northline seq 23: Go's 13:48 "Chosen by Go" fact arrived with Sean's 13:52 Legal fact.
  const addBack = fact('f1', 'Final quality-of-earnings finding: The $2m add-back is recurring and is rejected for underwriting.', 'user_stated', '2026-11-28T13:39:18Z');
  const bid = fact('f2', 'The seller lowered the proposed equity bid to $62m.', 'user_stated', '2026-11-28T13:45:01Z');
  const chosen = fact('f3', 'Chosen by Go when you left it to Go — asked "Do you approve version 3 of the Committee Recommendation …": version 3 is approved.', 'model_assumed', '2026-11-28T13:48:08Z');
  const legal = fact('f4', VERIFIED.statement, 'user_stated', '2026-11-28T13:52:46Z');
  const was = factsText([addBack, bid]);
  const is = factsText([addBack, bid, chosen, legal]);

  it("the text between them has Go's fact and not the user's", () => {
    const mid = withGoFacts(was, is, [addBack, bid, chosen, legal]);
    expect(mid).toBe(factsText([addBack, bid, chosen]));
    // So the user's change, from there, adds only their own line.
    expect(is.split('\n').filter((l) => !mid.split('\n').includes(l))).toEqual([factLine(legal)]);
  });

  it('with no fact of Go new since, it is the text before', () => {
    expect(withGoFacts(was, factsText([addBack, bid, legal]), [addBack, bid, legal])).toBe(was);
    // A Go fact already in the baseline is not new.
    const had = factsText([addBack, bid, chosen]);
    expect(withGoFacts(had, is, [addBack, bid, chosen, legal])).toBe(had);
  });

  it('a fact the user took out stays in it, for the user’s own change to take out', () => {
    const mid = withGoFacts(was, factsText([addBack, chosen, legal]), [addBack, chosen, legal]);
    expect(mid.split('\n')).toEqual([factLine(addBack), factLine(chosen), factLine(bid)]);
  });
});
