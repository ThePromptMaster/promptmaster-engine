/**
 * L-403 (3 Dec): a revision after a change never gets back what the change moved. The texts are a
 * client's Cedar Span versions from production (projects 5896d38a, 4cea2910, 6803604b).
 */
import { describe, expect, it } from 'vitest';

import { askedOfStage, instructionSetsValue, keepUnasked, rowSubject } from './preservation';

const V1 = `# Cedar Span Installation Schedule (Internal Draft)

| # | Step | Date | Day |
|---|------|------|-----|
| 1 | Delivery | December 7, 2026 | Monday |
| 2 | Inspection | December 8, 2026 | Tuesday |
| 3 | Installation | December 9, 2026 | Wednesday |
| 4 | Testing | December 10, 2026 | Thursday |
| 5 | Handoff | December 11, 2026 | Friday |

The schedule does not cross a weekend: all five steps fall on consecutive working days from Monday, December 7 to Friday, December 11, 2026.`;

const REVISED = `# Cedar Span Installation Schedule (Internal Draft)

| # | Step | Date | Day |
|---|------|------|-----|
| 1 | Delivery | December 10, 2026 | Thursday |
| 2 | Inspection | December 11, 2026 | Friday |
| 3 | Installation | December 14, 2026 | Monday |
| 4 | Testing | December 15, 2026 | Tuesday |
| 5 | Handoff | December 16, 2026 | Wednesday |

The schedule crosses a weekend: no work happens on Saturday, December 12 and Sunday, December 13, 2026.`;

const rows = (text: string) => text.split('\n').filter((l) => /^\| \d/.test(l));

describe('rows dated by the old delivery are not put back', () => {
  it('reads what a row is about without its values', () => {
    expect(rowSubject('| 2 | Inspection | December 8, 2026 | Tuesday |')).toBe('inspection');
    expect(rowSubject('| Installation (day 2 of 2) | Wednesday | March 3, 2027 | 1 working day |')).toBe('installation day of | working day');
    expect(rowSubject('| Decision | Marketing | 4 |')).toBe('decision | marketing');
  });

  it('Go: the first revision holds exactly the five new rows', () => {
    const kept = keepUnasked(V1, REVISED, 'RECHECK AFTER A CHANGE. Delivery is now Thursday, December 10, 2026, superseding Monday, December 7.', () => true, false, true);
    expect(rows(kept.text)).toEqual(rows(REVISED));
    expect(kept.restored).toEqual([]);
  });

  it('Change it → Apply and record: the same, from the typed instruction alone', () => {
    const instruction = 'Move delivery to Thursday, December 10, 2026. Keep the one-stage workflow, the same five steps, the Monday–Friday rule, and the existing format.';
    expect(instructionSetsValue(instruction)).toBe(true);
    const kept = keepUnasked(V1, REVISED, instruction, () => true, false, instructionSetsValue(instruction));
    expect(rows(kept.text)).toHaveLength(5);
    expect(kept.text).not.toContain('December 8');
    expect(kept.text).not.toContain('does not cross a weekend');
  });
});

describe('a claim about the whole schedule is not put back after a change (6803604b)', () => {
  const before = `| Step | Day | Date |
|---|---|---|
| Crate arrives | Monday | March 1, 2027 |
| Cutover | Friday | March 5, 2027 |

All steps fall in one working week, so no weekend days are crossed.

**Owners:** to confirm for each step.`;
  const after = `| Step | Day | Date |
|---|---|---|
| Crate arrives | Thursday | March 4, 2027 |
| Cutover | Wednesday | March 10, 2027 |

Installation crosses the weekend of March 6–7, so the schedule spans two working weeks.`;

  it('drops the one-week sentence and keeps the unrelated owners line', () => {
    const kept = keepUnasked(before, after, 'The crate now arrives Thursday, March 4, 2027. Update the schedule.', () => true, false, true);
    expect(kept.text).not.toContain('one working week');
    expect(kept.restored).toEqual(['**Owners:** to confirm for each step.']);
  });

  it('with nothing changed, a dropped line still comes back as before', () => {
    const kept = keepUnasked(before, after, 'Use plain language in the notes.', () => true, false, false);
    expect(kept.restored).toContain('All steps fall in one working week, so no weekend days are crossed.');
  });
});

describe('askedOfStage says whether anything changed since the version', () => {
  it('a fact recorded after the version is a change; none is not', () => {
    const facts = [{ statement: 'Delivery is now Thursday, December 10.', created_at: '2026-12-01T12:00:00Z', retired_at: null }];
    expect(askedOfStage('Recheck', facts, '2026-12-01T10:00:00Z', []).changed).toBe(true);
    expect(askedOfStage('Recheck', facts, '2026-12-01T13:00:00Z', []).changed).toBe(false);
  });
});
