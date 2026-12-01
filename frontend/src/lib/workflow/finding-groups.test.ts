import { describe, expect, it } from 'vitest';

import type { ProjectFact } from '@/types/project';
import { supersededFactValues } from './facts';
import { groupFindings } from './finding-groups';
import birch from './finding-groups.fixture.json';

const fact = (statement: string) =>
  ({ id: 'a', statement, created_at: '2026-11-27T23:15:38Z', retired_at: null, supersedes: null }) as unknown as ProjectFact;
const SEATS = fact('- Confirmed 3 p.m. update. Each session now has exactly 15 participant seats, replacing the earlier figure of 20. There are still 34 people and two sessions. No extra room or session has been approved.');

describe('a check\'s findings grouped by the change they come from and the passage they are about (L-395, Sean 29 Nov, Birch Room)', () => {
  const groups = groupFindings(birch.findings, birch.content, supersededFactValues([SEATS]));

  it('the sixteen findings of Sean\'s run are one change, 20 → 15 seats, in six passages', () => {
    expect(groups).toHaveLength(1);
    expect(groups[0].change).toMatchObject({ was: '20', now: '15' });
    expect(groups[0].ids).toHaveLength(16);
    expect(groups[0].places.map((p) => [p.passage?.slice(0, 24), p.ids])).toEqual([
      ['Total capacity: two sess', ['f1', 'stale-conclusion-1']],
      ['Spare or short: with 34 ', ['f2', 'stale-conclusion-2']],
      ['Does everyone fit? Yes, ', ['f3', 'stale-conclusion-3', 'unsupported-claim-2']],
      ['Recommendation: split th', ['f4', 'stale-conclusion-4', 'stale-conclusion-5', 'stale-conclusion-6', 'stale-conclusion-7']],
      ['How these results stand:', ['f6', 'stale-conclusion-8', 'unsupported-claim-1']],
      ['What would change this: ', ['f5']],
    ]);
  });

  it('with no change of fact on record the findings stay ungrouped, still by passage', () => {
    const plain = groupFindings(birch.findings, birch.content, []);
    expect(plain).toHaveLength(1);
    expect(plain[0].change).toBeNull();
    expect(plain[0].places[0].ids).toEqual(['f1', 'stale-conclusion-1']);
  });

  it('a finding about something else is not pulled into the change', () => {
    const findings = [
      ...birch.findings.filter((f) => f.id === 'f1' || f.id === 'stale-conclusion-1'),
      { id: 'x1', summary: 'The title should name the venue.', suggested_change: 'Call it "Birch Room seating for 3 March".' },
    ];
    const out = groupFindings(findings, birch.content, supersededFactValues([SEATS]));
    expect(out.map((g) => g.ids)).toEqual([['f1', 'stale-conclusion-1'], ['x1']]);
    expect(out[1]).toMatchObject({ change: null, places: [{ passage: null, ids: ['x1'] }] });
  });
});
