import { describe, expect, it } from 'vitest';

import { stagesStatingReplaced } from './fact-dependencies';

const SEATS = 'Confirmed 3 p.m. update. Each session now has exactly 15 participant seats, replacing the earlier figure of 20. There are still 34 people and two sessions. No extra room or session has been approved.';
const ANSWER = `# Birch Room Seating Recommendation

**Capacity:** The two sessions have 20 participant seats each. Total capacity is 2 × 20 = 40 seats.

**Spare or short:** With 34 people, there are 6 spare seats. No seats are short.`;

describe('an added fact naming the value it replaces reopens a draft still stating it (L-396, 1 Dec second pass, Birch Room)', () => {
  it('the quick answer that still gives 20 seats is reopened, with its sentence', () => {
    const out = stagesStatingReplaced([SEATS], [{ stage_id: 'answer', label: 'Answer', text: ANSWER }]);
    expect(out).toHaveLength(1);
    expect(out[0].stage_id).toBe('answer');
    expect(out[0].reason).toContain('It still states 20');
    expect(out[0].reason).toContain('The two sessions have 20 participant seats each.');
  });

  it('a draft already giving the new value, or a fact naming nothing replaced, reopens nothing', () => {
    const updated = ANSWER.replace('have 20 participant', 'have 15 participant').replace('2 × 20 = 40', '2 × 15 = 30');
    expect(stagesStatingReplaced([SEATS], [{ stage_id: 'answer', label: 'Answer', text: updated }])).toEqual([]);
    expect(stagesStatingReplaced(['There are still 34 people.'], [{ stage_id: 'answer', label: 'Answer', text: ANSWER }])).toEqual([]);
  });
});
