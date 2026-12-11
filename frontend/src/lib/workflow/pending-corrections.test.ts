import { describe, expect, it } from 'vitest';
import { applyCorrections, correctionWords, pendingCorrections, replacementIn } from './pending-corrections';
import type { StageDefinition, WorkflowTemplate } from './types';

const stage = (id: string, label: string, renderer: StageDefinition['renderer'], extra: Partial<StageDefinition> = {}): StageDefinition =>
  ({ id, label, renderer, exit_criteria: [], transitions: { default_next: null }, ...extra }) as unknown as StageDefinition;

// The client's Cedar Span (9638ae7a, 9 Dec): Objective → Step dates → Check dates → Schedule.
const template = {
  stages: [
    stage('objective', 'Objective', 'prose'),
    stage('step_dates', 'Step dates', 'prose'),
    stage('check_dates', 'Check dates', 'review'),
    stage('schedule', 'Schedule', 'prose'),
  ],
} as unknown as WorkflowTemplate;

const STEP_DATES_V1 = `# Cedar Span Mock-up: Step Dates

## Basis for the count

- **Assumed start date: Monday 2 June 2025.** The objective gives no start date. 1 January 2025 was a Wednesday. 1 June 2025 falls 151 days later, and 151 = 21 × 7 + 4, so 1 June is four weekdays on from Wednesday: a Sunday. That makes 2 June a Monday.
- **Durations are estimates.**`;

const checkDates = (status: Record<string, string> = { status: 'accepted', status_source: 'user' }) => JSON.stringify({
  kind: 'stage_items',
  items: [
    {
      id: 'i1',
      finding: 'Step dates, Basis for the count, says 1 June 2025 is "four weekdays on from Wednesday: a Sunday." The arithmetic is right, but it moves four calendar days.',
      suggested_change: 'Replace "so 1 June is four weekdays on from Wednesday: a Sunday" with "so 1 June is four days on from Wednesday: a Sunday."',
      severity: 'minor',
      ...status,
    },
    { id: 'i2', finding: 'Weekday labels pass.', suggested_change: 'No change.', severity: 'minor', status: 'accepted', status_source: 'model' },
  ],
});

const bundles = (stepDates: string, check = checkDates()) => ({
  step_dates: { versions: [{ content: stepDates, version_number: 1 }] },
  check_dates: { versions: [{ content: check, version_number: 2 }] },
});

describe('pendingCorrections (L-505, Cedar Span)', () => {
  it('reads the replacement a suggested change quotes', () => {
    expect(replacementIn('Replace "so 1 June is four weekdays on from Wednesday: a Sunday" with "so 1 June is four days on from Wednesday: a Sunday."'))
      .toEqual({ old: 'so 1 June is four weekdays on from Wednesday: a Sunday', replacement: 'so 1 June is four days on from Wednesday: a Sunday' });
    expect(replacementIn('Delete “Owner: to confirm” from step 6.')).toEqual({ old: 'Owner: to confirm', replacement: null });
    expect(replacementIn('No change.')).toBeNull();
  });

  it('is pending on Step dates while v1 still holds the old wording', () => {
    const list = pendingCorrections(template, bundles(STEP_DATES_V1));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ stageId: 'step_dates', fromStageId: 'check_dates', fromVersion: 2, rowId: 'i1', byUser: true, key: 'check_dates:i1' });
    expect(correctionWords(list)).toEqual(['correction accepted in Check dates v2 not applied yet']);
  });

  it('is not pending once the text holds the new wording, nor for an undecided, rejected or superseded row', () => {
    const fixed = STEP_DATES_V1.replace('four weekdays on', 'four days on');
    expect(pendingCorrections(template, bundles(fixed))).toEqual([]);
    expect(pendingCorrections(template, bundles(STEP_DATES_V1, checkDates({})))).toEqual([]);
    expect(pendingCorrections(template, bundles(STEP_DATES_V1, checkDates({ status: 'rejected', status_source: 'user' })))).toEqual([]);
    expect(pendingCorrections(template, bundles(STEP_DATES_V1, checkDates({ status: 'accepted', status_source: 'user', superseded_by: 'No longer applies to Step dates v3' })))).toEqual([]);
    expect(pendingCorrections(template, bundles(STEP_DATES_V1), new Set(['step_dates']))).toEqual([]);
  });

  it('makes the correction in code when the old wording occurs once', () => {
    const [c] = pendingCorrections(template, bundles(STEP_DATES_V1));
    const out = applyCorrections(STEP_DATES_V1, [c]);
    expect(out).toContain('so 1 June is four days on from Wednesday: a Sunday. That makes 2 June a Monday.');
    expect(out).not.toContain('four weekdays');
    expect(applyCorrections(`${STEP_DATES_V1}\n${STEP_DATES_V1}`, [c])).toBeNull();
  });

  it('leaves a review of chapters to the manuscript path', () => {
    const book = { stages: [stage('drafting', 'Drafting', 'long_form'), stage('critique', 'Critique', 'review')] } as unknown as WorkflowTemplate;
    expect(pendingCorrections(book, { drafting: { versions: [{ content: STEP_DATES_V1, version_number: 1 }] }, critique: { versions: [{ content: checkDates(), version_number: 1 }] } })).toEqual([]);
  });
});

describe('a correction written with single quotes (11 Dec hand pass, Cedar rebuild)', () => {
  it('reads the wording and its replacement', () => {
    expect(replacementIn("In the Step 2 sentence, replace 'starts on Thursday 3 June 2026' with 'starts on Wednesday 3 June 2026'."))
      .toEqual({ old: 'starts on Thursday 3 June 2026', replacement: 'starts on Wednesday 3 June 2026' });
    // An apostrophe inside a word opens nothing.
    expect(replacementIn("Replace Step 2's start date with the next working day's date.")).toBeNull();
    expect(replacementIn("Delete 'subject to the lender's sign-off' from Step 3.")).toBeNull();
    expect(replacementIn("Delete 'subject to final sign-off' from Step 3.")).toEqual({ old: 'subject to final sign-off', replacement: null });
  });
});
