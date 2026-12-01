import { describe, expect, it } from 'vitest';

import { figureChanges, readableMath } from './figure-changes';

const APPROVED = `# Valuation memo

**EBITDA:** $4.0M for the year.

**Leverage:** the $16M price is 4.0× EBITDA.

$$
16 \\div 4.0 = 4.0\\times
$$

| Item | Value |
|---|---|
| EBITDA | $4.0M |
| Ceiling at 4.5× | $18.0M |

The board meets on Thursday.`;

const CURRENT = `# Valuation memo

**EBITDA:** $3.8M for the year, after the audit adjustment.

**Leverage:** the $16M price is 4.21× EBITDA.

$$
16 \\div 3.8 = 4.21\\times
$$

| Item | Value |
|---|---|
| EBITDA | $3.8M |
| Ceiling at 4.5× | $17.1M |

The board meets on Thursday.`;

describe('the figures an approval card shows changed since the approved version (L-394, Sean 29 Nov, Copper Fern)', () => {
  it('pairs each changed line with its new line: labelled lines, table rows by their first cell, formulas', () => {
    const out = figureChanges(APPROVED, CURRENT);
    expect(out.map((c) => [c.before, c.after])).toEqual([
      ['EBITDA: $4.0M for the year.', 'EBITDA: $3.8M for the year, after the audit adjustment.'],
      ['Leverage: the $16M price is 4.0× EBITDA.', 'Leverage: the $16M price is 4.21× EBITDA.'],
      ['16 ÷ 4.0 = 4.0×', '16 ÷ 3.8 = 4.21×'],
      ['EBITDA | $4.0M', 'EBITDA | $3.8M'],
      ['Ceiling at 4.5× | $18.0M', 'Ceiling at 4.5× | $17.1M'],
    ]);
    expect(out[0]).toMatchObject({ was: ['$4.0m'], now: ['$3.8m'] });
    expect(out[4]).toMatchObject({ was: ['$18.0m'], now: ['$17.1m'] });
  });

  it('a line whose words changed but not its figures, and an unchanged text, show nothing', () => {
    expect(figureChanges(APPROVED, APPROVED)).toEqual([]);
    expect(figureChanges('The fee is $500 per site.', 'The fee per site is $500.')).toEqual([]);
  });

  it('a new line with nothing like it before is not paired with an unrelated one', () => {
    expect(figureChanges('Crew arrives at 08:00.', 'Parking opens at 07:30 for the visitors.')).toEqual([]);
  });
});

describe('formulas read as a reader writes them (1 Dec hand pass, Copper Fern v8 → v10)', () => {
  it('\\text, \\frac, \\approx and inline delimiters', () => {
    expect(readableMath('\\text{Multiple} = \\frac{\\text{Purchase price}}{\\text{EBITDA}} = \\frac{16}{3.8} \\approx 4.21\\text{x}')).toBe('Multiple = Purchase price / EBITDA = 16 / 3.8 ≈ 4.21x');
    expect(readableMath('With 34 people, there are \\(40 - 34 = 6\\) spare seats.')).toBe('With 34 people, there are 40 - 34 = 6 spare seats.');
  });
});

