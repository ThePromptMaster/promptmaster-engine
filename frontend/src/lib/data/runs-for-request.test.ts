import { describe, expect, it } from 'vitest';

import { runDenialFindings, runDenials, withoutRunRemovals } from '@/lib/workflow/run-denials';
import { attachCitedRuns } from '@/lib/workflow/run-result';
import { reproducedClaimFindings, saysReproduced } from '@/lib/workflow/reproduced-claims';
import { itemSchemaFor, serializeItems } from '@/lib/workflow/stage-artifact';
import { RESEARCH_V1 } from '@/lib/workflow/templates/research.v1';
import { asksForData, auditStop, briefPausesAt } from '@/lib/agent/stop-audit';
import { runOutput, runsForRequest, runsText, scriptFirstLine, type RunRecord } from './runs-for-request';

/** Shaped on the client's research runs, 9–11 Dec (L-508–L-510). */
const run = (n: number, over: Partial<RunRecord> = {}): RunRecord => ({
  id: `run-${n}`, number: n, stage_id: 'experiment', stage_label: 'Experiment', created_at: '2026-12-10T12:26:00Z',
  exit_code: 0, status: 'ok', timed_out: false, code: 'import pandas as pd\n# Threshold sweep over the queue log\nx = 1', stdout: 'threshold=0.42\nqueue_len_p95=17', ...over,
});

describe('runs on record (L-508)', () => {
  it('sends the newest six that executed, numbered, with the stage and the figure lines', () => {
    const runs = [run(1), ...Array.from({ length: 7 }, (_, i) => run(i + 2))];
    const sent = runsForRequest(runs);
    expect(sent.map((r) => r.ref)).toEqual(['X3', 'X4', 'X5', 'X6', 'X7', 'X8']);
    expect(sent[0]).toMatchObject({ stage: 'Experiment', when: '10 Dec 2026 12:26 UTC', exit_code: 0, first_line: 'Threshold sweep over the queue log', output: 'threshold=0.42\nqueue_len_p95=17' });
  });

  it('keeps the lines that carry figures when the output is long', () => {
    const long = ['Loading...', ...Array.from({ length: 400 }, (_, i) => `row ${i}: value=${i * 3}`)].join('\n');
    const out = runOutput(long, 200);
    expect(out.startsWith('row 0: value=0')).toBe(true);
    expect(out).toMatch(/more lines not shown\]$/);
    expect(out.length).toBeLessThan(260);
  });

  it('reads a script by its first comment, never a bare import', () => {
    expect(scriptFirstLine('import numpy as np\nfrom x import y\nprint(1)')).toBe('print(1)');
  });

  it('gives the claim check the runs as supplied text', () => {
    expect(runsText(runsForRequest([run(1)]))).toContain('[X1] Experiment, 10 Dec 2026 12:26 UTC, ran cleanly: Threshold sweep over the queue log\nthreshold=0.42');
  });
});

describe('a sentence denying a run on record', () => {
  it('is a finding when a clean run exists', () => {
    const text = 'Validation summary. No code was run for this project; the threshold rests on prior studies.';
    const denials = runDenials(text, [run(1)]);
    expect(denials).toEqual(['No code was run for this project; the threshold rests on prior studies.']);
    expect(runDenialFindings(denials, [run(1)])[0].summary).toContain('the project\'s record shows [X1] (Experiment) ran');
  });

  it('is nothing when no run is on record, or a row only says it was not run', () => {
    expect(runDenials('No code was run.', [])).toEqual([]);
    expect(runDenials('Row 3 was not run: the queue file was missing.', [run(1)])).toEqual([]);
  });

  it("drops a model finding that would delete or doubt a recorded run", () => {
    const findings = [
      { id: 'f1', category: 'Unsupported', summary: 'The text says the threshold was re-run, but no run is on record.', suggested_change: 'Say it was not run.' },
      { id: 'f2', category: 'Scope', summary: 'Too long.', suggested_change: 'Remove the reference to the sandbox run [X1].' },
      { id: 'f3', category: 'Clarity', summary: 'Heading unclear.', suggested_change: 'Rename the heading.' },
    ];
    expect(withoutRunRemovals(findings, [run(1)]).map((f) => f.id)).toEqual(['f3']);
    expect(withoutRunRemovals(findings, []).map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
  });
});

describe('Validation can say Independently reproduced', () => {
  const validation = RESEARCH_V1.stages.find((s) => itemSchemaFor(s).statuses?.some((o) => o.value === 'independently_reproduced'))!;
  const schema = itemSchemaFor(validation);

  it('a first-draft row that cites a clean run takes it as its execution', () => {
    const rows = [
      { id: 'r1', result: 'Threshold 0.42', attempt: 'Recalculated from queue.csv with [X1].', notes: 'Matched.', status: 'supported_by_prior', status_source: 'model' },
      { id: 'r2', result: 'p95 = 17 [X1]', attempt: 'Compared with the 2025 study.', notes: 'Agrees.', status: 'supported_by_prior', status_source: 'model' },
      { id: 'r3', result: 'Mean wait', attempt: 'Re-ran with [X1].', notes: '', status: 'consistency_check', status_source: 'user' },
    ];
    const out = attachCitedRuns(rows, schema, [run(1)]);
    expect(out[0]).toMatchObject({ status: 'independently_reproduced', status_source: 'sandbox', sandbox_run_id: 'run-1' });
    expect(out[1].status).toBe('supported_by_prior');
    expect(out[2].status).toBe('consistency_check');
  });

  it('says reproduced only when not negated', () => {
    expect(saysReproduced('The threshold was independently reproduced from the log.')).toBe('The threshold was independently reproduced from the log.');
    expect(saysReproduced('It was not independently reproduced.')).toBeNull();
  });

  it('a later text saying reproduced, when no row is, is a finding', () => {
    const later = RESEARCH_V1.stages[RESEARCH_V1.stages.indexOf(validation) + 1];
    const bundles = {
      [validation.id]: { artifact: null, versions: [{ id: 'v1', version_number: 2, content: serializeItems([{ id: 'r1', result: 'Threshold', status: 'supported_by_prior' }]) }] },
    } as never;
    const found = reproducedClaimFindings(RESEARCH_V1, bundles, later.id, 'The threshold was independently reproduced.');
    expect(found).toHaveLength(1);
    expect(found[0].summary).toContain('records no result as independently reproduced (Supported by prior evidence ×1)');
  });
});

describe('Go asks for data (L-510)', () => {
  const base = { stageLabel: 'Experiment', nextStageLabel: 'Analysis', allowed: ['advance_stage'], canAdvance: true, policy: 'autonomous' as const, routine: 'handle' as const, setAsideBefore: false, touchesObjective: false };

  it('never sets aside a question asking for a file', () => {
    expect(asksForData('Please attach the queue CSV so the threshold can be computed.')).toBe(true);
    expect(auditStop({ ...base, question: 'Please attach the queue CSV so the threshold can be computed.' }).instead).toBeNull();
    expect(auditStop({ ...base, question: 'Should rows be grouped by week?' }).instead?.key).toBe('advance_stage');
  });

  it('never sets aside a question on a stage the brief says to pause at', () => {
    expect(briefPausesAt('Run the sweep, then pause at Experiment for my review.', 'Experiment')).toBe(true);
    expect(auditStop({ ...base, question: 'Should rows be grouped by week?', brief: 'Pause at Experiment for my review.' }).instead).toBeNull();
  });
});
