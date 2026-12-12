import { describe, expect, it } from 'vitest';
import { ITEM_SCHEMAS, awaitsAttempt, isTriaged } from '@/lib/workflow/stage-artifact';
import { withoutSettledRuns } from './policy';
import { nextRunToAttempt } from './needs';
import type { StageFacts } from './facts';

// L-508, 12 Dec pass on production: Go asked for the queue log at Experiment, the user attached it and said so, and
// Go moved past the table with no run ("None of the moves open to me on this stage runs code"). The draft had left
// every row "not run" for want of data, and those rows already counted as decided.
const schema = ITEM_SCHEMAS.runs;
const waiting = (id: string, extra = {}) => ({
  id,
  run: 'Step 1: load the queue log CSV and confirm the columns are present.',
  observed: 'Not carried out. The project holds no data file.',
  producible_by: 'Needs data — the queue log CSV has not been attached to the project',
  status: 'not_run',
  status_source: 'model',
  reason: 'The queue log CSV the step reads has not been attached.',
  ...extra,
});

describe('a row left for want of data is run once the data is attached (L-508)', () => {
  it('counts as decided while the project holds no file, and as still to run once it does', () => {
    expect(isTriaged(waiting('r1'), schema)).toBe(true);
    expect(awaitsAttempt(waiting('r1'), schema, true)).toBe(true);
    expect(isTriaged(waiting('r1'), schema, true)).toBe(false);
  });

  it('keeps the code run on offer with the file attached', () => {
    const review = { schema, items: [waiting('r1'), waiting('r2')] };
    expect(withoutSettledRuns(['run_computation', 'advance_stage'], review)).not.toContain('run_computation');
    expect(withoutSettledRuns(['run_computation', 'advance_stage'], review, true)).toContain('run_computation');
  });

  it('picks the first such row, saying the file is attached now', () => {
    const facts = { review: { schema, items: [waiting('r1'), waiting('r2')] } } as unknown as StageFacts;
    expect(nextRunToAttempt(facts)).toBeNull();
    expect(nextRunToAttempt(facts, true)).toMatchObject({ row: 1, why: 'the data file it needed is attached now' });
  });

  it('leaves alone a row a run or the user settled, and one that needs people', () => {
    expect(awaitsAttempt(waiting('r1', { status: 'completed', status_source: 'sandbox' }), schema, true)).toBe(false);
    expect(awaitsAttempt(waiting('r1', { status_source: 'user' }), schema, true)).toBe(false);
    expect(awaitsAttempt(waiting('r1', { producible_by: 'Needs a person — interviewers' }), schema, true)).toBe(false);
  });
});
