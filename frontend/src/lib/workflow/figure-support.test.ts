import { describe, expect, it } from 'vitest';
import { derivedNumbers, figureFindings, figureSources, unsupportedFigures, workedResults, sectionLabels } from './figure-support';

const brief = 'Northstar: revenue $412m in FY25, up from $388.5m. Gross margin fell from 31.2% to 24.6%. Plant 3 runs at 61% utilisation.';

describe('unsupportedFigures (4 Oct, item 11: invented recovery ranges)', () => {
  it('flags ranges and percentages no source contains — the memo\'s 15–25% and 5/10/15%', () => {
    const memo = 'Recovery could be 15–25% in year one. Options deliver 5/10/15% respectively.';
    expect(unsupportedFigures(memo, [brief])).toEqual(['15–25%', '5/10/15%']);
  });

  it('passes figures quoted from the brief, however written', () => {
    expect(unsupportedFigures('Revenue reached $412m while margin fell to 24.6% and Plant 3 sat at 61%.', [brief])).toEqual([]);
    expect(unsupportedFigures('Revenue of $412 million.', [brief])).toEqual([]);
  });

  it('a plant number is not a source for a percentage (E2E, 4 Oct brief)', () => {
    expect(unsupportedFigures('Recovery of 15–25%.', ['Plant 15 and Plant 25 report monthly.'])).toEqual(['15–25%']);
  });

  it('a range is supported only if both ends are', () => {
    expect(unsupportedFigures('Margin moved between 24.6% and 31.2%.', [brief])).toEqual([]);
    expect(unsupportedFigures('Margin of 24.6–40%.', [brief])).toEqual(['24.6–40%']);
  });

  it('does not judge plain counts, years, labels or list numbers', () => {
    const text = '1. Close 2 plants within 18 months.\n2. In 2026, Stage 3 and FY27 targets apply; Option 2 keeps 400 staff.';
    expect(unsupportedFigures(text, [])).toEqual([]);
  });

  it('a figure labelled as an assumption in its sentence is allowed', () => {
    expect(unsupportedFigures('Assumption: a 12% price rise holds.', [])).toEqual([]);
    expect(unsupportedFigures('An illustrative 20% cut is shown.', [])).toEqual([]);
    expect(unsupportedFigures('A bounded scenario of 20% applies.', [])).toEqual(['20%']);
  });

  it('becomes one finding that names the figures', () => {
    const [finding] = figureFindings('Upside of 15–25% and $3.5m in savings.', [brief]);
    expect(finding.category).toBe('Unsupported figures');
    expect(finding.summary).toBe('2 figures have no source in the project: 15–25%, $3.5m.');
    expect(finding.suggested_change).toContain('Assumption:');
    expect(figureFindings('Revenue was $412m.', [brief])).toEqual([]);
  });
});

describe('calculated figures and mathematics (8 Oct; Sean, portfolio and physics tests)', () => {
  it('a total of supplied costs is supported, not "unsupported"', () => {
    const brief = 'Costs: A $3,000, B $5,000, C $4,000, D $2,000, E $3,000. Benefits: A 6, B 7, C 5, D 4, E 7.';
    expect(unsupportedFigures('B + D + E costs $10,000; A + B costs $8,000; B + C costs $9,000.', [brief])).toEqual([]);
    expect(unsupportedFigures('A recovery of $41,500 is expected.', [brief])).toEqual(['$41,500']);
  });

  it('a percentage is never "calculated" from other figures: invented ranges stay reported', () => {
    expect(unsupportedFigures('Recovery could reach 15–25%.', ['Plant 1 margin 20.4%; Plant 2 margin 35.4%; Plant 3 margin 45.4%.'])).toEqual(['15–25%']);
  });

  it('LaTeX is not money: $2$, $x_1 = 0.5$ and display maths are skipped', () => {
    const text = 'The root is $2$, with $x_1 = 0.5$ and\n$$E = \\frac{1}{2} m v^2 = 4.5$$\nso the loss is $3.2m.';
    expect(unsupportedFigures(text, [])).toEqual(['$3.2m']);
  });
});

// 28 Nov (Sean, Tern; L-337): "Go paused to ask whether to restore $100 of headroom even though the
// update supplied a $300 cap, $120 room cost, and $80 in supplies."
describe('three figures, one taken away from two or two from one', () => {
  it('$100 left under a $300 cap after $120 and $80 is supported', () => {
    expect(unsupportedFigures('Budget: $120 room, $80 supplies, $100 remaining under the cap.', ['Cap $300. Room costs $120. Supplies cost $80.'])).toEqual([]);
    expect(derivedNumbers(new Set(['300|money', '120|money', '80|money'])).has('100|money')).toBe(true);
    // a + b − c too.
    expect(derivedNumbers(new Set(['300|money', '120|money', '80|money'])).has('340|money')).toBe(true);
  });

  it('a figure from nowhere is still unsupported', () => {
    expect(unsupportedFigures('Budget: $120 room, $80 supplies, $135 remaining.', ['Cap $300. Room costs $120. Supplies cost $80.'])).toEqual(['$135']);
  });

  it('a result the text works out from supported figures is supported; a wrong sum is not', () => {
    const sources = ['Cap $300. Room $120. Supplies $80. Printing $45. Badges $15.'];
    expect(unsupportedFigures('Headroom: $300 − $120 − $80 − $45 − $15 = $40.', sources)).toEqual([]);
    expect(workedResults('Headroom: $300 − $120 − $80 − $45 − $15 = $40.', () => true)).toEqual(new Set(['40']));
    expect(workedResults('Headroom: $300 − $120 − $80 = $90.', () => true).size).toBe(0);
    // An operand from nowhere does not make its result supported.
    expect(workedResults('Headroom: $300 − $125 = $175.', (n) => n !== '125').size).toBe(0);
  });
});

// 4 Dec, L-432, a client's Briar Crossing: the brief check flagged "2.1, 2.2, 4.1, 4.2, 4.3" and, once the
// labels were renamed, "2B, 4B" as figures with no source.
describe('a section label is a name, not a figure (L-432, Briar Crossing)', () => {
  const v1 = [
    '**2.1 Customer-permitted facts.** The email may state these and nothing else of substance:',
    '**2.2 Internal facts.** The handoff must retain all three:',
    '**4.1 Customer email: read every line, including the subject, greeting and sign-off.**',
    '| E10 | Are C1, C2 and C3 each stated? | Yes | 2.1 |',
    '**4.2 Staff-only handoff: read every line.**',
    '**4.3 Whole-set check**',
    'The replacement costs $850, as supplied.',
  ].join('\n');
  const v2 = '### 2B. Internal facts\n\n### 4B. Staff-only handoff\n\nThe replacement costs $850.';
  it('labels and the cells that cite them are not checked', () => {
    expect(unsupportedFigures(v1, ['The replacement costs $850.'])).toEqual([]);
    expect(unsupportedFigures(v2, ['The replacement costs $850.'])).toEqual([]);
    expect(sectionLabels(v1)).toEqual(new Set(['2.1', '2.2', '4.1', '4.2', '4.3']));
  });
  it('a figure is still checked, and a magnitude letter beside a currency sign is still money', () => {
    expect(unsupportedFigures(v1, ['The replacement costs $900.']).map((f) => f.replace(/,$/, ''))).toEqual(['$850']);
    expect(unsupportedFigures('Revenue reached $2B and margin 4.1%.', ['Revenue was $3B.'])).toEqual(['$2B', '4.1%']);
  });
});

describe('a figure a run printed is sourced (12 Dec production pass, L-508)', () => {
  it('reads clean runs as sources, not failed ones', () => {
    const project = { objective: 'Pendulum periods.', constraints: '', audience: '', output_format: '', context: '', data_files: [], facts: [] };
    const run = { id: 'r5', number: 5, stage_id: 'analysis', created_at: '', status: 'ok', timed_out: false, code: '', stdout: 'Delta_T_75_s: 0.238639763766920' };
    const text = 'ΔT(75°) = 0.238639763766920 s.';
    expect(figureFindings(text, figureSources({ ...project, runs: [{ ...run, exit_code: 0 }] }, {}, 'analysis'))).toEqual([]);
    expect(figureFindings(text, figureSources({ ...project, runs: [{ ...run, exit_code: 1 }] }, {}, 'analysis'))).toHaveLength(1);
  });
});
