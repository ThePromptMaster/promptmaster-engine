import { describe, expect, it } from 'vitest';

import { supersededFactValues } from './facts';
import { leftoverMentions } from './fact-values';
import { replacedValues } from './superseded-rows';
import type { ProjectFact } from '@/types/project';

/**
 * A client's Lakeside (76cbeec8, 7 Dec): delivery moved March 3 → 5 → 9 → 11, each change recorded as
 * "changed from X to Y" superseding the one before. The newest fact's predecessor still said "from March 5", so March
 * 5 was read as a value the March 11 change replaced; and March 5 is also the crew's notice deadline worked out from
 * the current dates (start March 12, 7 days' notice). Every repair wrote the deadline back and every recheck failed it
 * (L-495).
 */
const fact = (id: string, created_at: string, statement: string, supersedes: string | null = null, retired = false): ProjectFact =>
  ({ id, statement, created_at, supersedes, retired_at: retired ? created_at : null, origin: 'user_stated', kind: 'fact', source_ref: {} }) as unknown as ProjectFact;
const S = 'Sample supplier schedule Cooling unit delivery: Northwind Refrigeration delivery date changed from';
const FACTS = [
  fact('d5780a9a', '2026-12-07T10:37:37Z', 'Northwind Refrigeration delivers the two cooling units on March 3, 2027.'),
  fact('a188c1c4', '2026-12-07T10:37:37Z', "Harbor Crew Hire charges $360 per person per day and moves a booking free with 7 days' notice."),
  fact('d2f4270e', '2026-12-07T10:38:14Z', `${S} March 3, 2027 to March 5, 2027 (read from Sample supplier schedule on 2026-12-07).`, null, true),
  fact('72dc0e08', '2026-12-07T10:57:41Z', `${S} March 5, 2027 to March 9, 2027 (read from Sample supplier schedule on 2026-12-07).`, 'd2f4270e', true),
  fact('2861400d', '2026-12-07T13:20:25Z', `${S} March 9, 2027 to March 11, 2027 (read from Sample supplier schedule on 2026-12-07).`, '72dc0e08'),
];
const dates = (vs: { kind: string; value: string }[]) => [...new Set(vs.filter((v) => v.kind === 'dates').map((v) => v.value))].sort();

describe('a change replaces only what the fact before it stated now (L-495, Lakeside)', () => {
  it('March 11 replaces March 9, never the March 5 an earlier change had already moved from', () => {
    // Dates are read as month-day.
    expect(dates(supersededFactValues(FACTS))).toEqual(['3-9']);
  });
  it('the same in the rows a review carries', () => {
    // March 11, the date the newest fact sets, is never read as replaced by it.
    expect(dates(replacedValues(FACTS))).toEqual(['3-9']);
  });
});

describe("the crew's notice deadline is not the old delivery date (L-495, Lakeside Operations plan v14)", () => {
  const PLAN =
    '**The Harbor deadline is the crew start minus 7 calendar days.** Delivery is on Thursday, March 11, 2027, so the crew starts on Friday, March 12, 2027. The deadline is worked out from the crew start, not from the delivery date: Friday, March 12, 2027 − 7 days = Friday, March 5, 2027. Harbor Crew Hire moves a booking free with 7 days\' notice.';
  it('the plan as written leaves nothing behind', () => {
    expect(leftoverMentions(PLAN, supersededFactValues(FACTS))).toEqual([]);
  });
  it('and a plan still giving March 9 as the delivery is found', () => {
    const stale = PLAN.replace('Delivery is on Thursday, March 11, 2027', 'Delivery is on Tuesday, March 9, 2027');
    expect(leftoverMentions(stale, supersededFactValues(FACTS)).map((m) => m.value.value)).toEqual(['3-9']);
  });
});
