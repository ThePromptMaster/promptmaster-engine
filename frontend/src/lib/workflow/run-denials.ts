/**
 * A sentence saying no code ran, when a run is on record, is a finding (L-508).
 *
 * The client, 9–11 Dec (Aster Exact Threshold): Go ran the threshold script at step 0; Validation said "independently
 * reproduced", and the final check, which never saw the run, proposed deleting the references to it. Read in code: the
 * runs are `sandbox_runs` rows, and a denial is a sentence about code, scripts or the analysis not being run.
 */
import type { AuditFinding } from '@/types';
import { ranCleanly, type RunRecord } from '@/lib/data/runs-for-request';

export const RUN_DENIED = 'States that no code ran';

const WHAT = String.raw`(?:code|scripts?|analys(?:is|es)|computations?|simulations?|calculations?|python)`;
const DENIALS: RegExp[] = [
  new RegExp(String.raw`\bno\s+(?:\w+\s+){0,2}${WHAT}\b[^.\n]{0,40}?\b(?:was|were|has been|have been|had been)\s+(?:run|executed|performed|carried out)\b`, 'i'),
  new RegExp(String.raw`\b${WHAT}\b[^.\n]{0,30}?\b(?:was|were|has|have|had)\s+not\s+(?:yet\s+)?(?:been\s+)?(?:run|executed|performed)\b`, 'i'),
  new RegExp(String.raw`\bwithout\s+(?:running|executing)\s+(?:any\s+)?${WHAT}\b`, 'i'),
  new RegExp(String.raw`\b(?:did not|didn't|never)\s+(?:run|execute)\s+(?:any\s+)?(?:the\s+)?${WHAT}\b`, 'i'),
  /\bno\s+(?:code|sandbox|script)\s+(?:runs?|execution)\b/i,
];

/** Sentences of `text` that say no code was run, when a clean run is on record; none otherwise. */
export function runDenials(text: string, runs: readonly RunRecord[] | undefined): string[] {
  if (!(runs ?? []).some(ranCleanly)) return [];
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.replace(/^[\s|*#>\-–]+/, '').trim()).filter(Boolean);
  const found: string[] = [];
  for (const s of sentences) {
    if (DENIALS.some((re) => re.test(s)) && !found.includes(s)) found.push(s.slice(0, 300));
  }
  return found.slice(0, 4);
}

function cited(runs: readonly RunRecord[]): string {
  const clean = runs.filter(ranCleanly).slice(-3);
  return clean.map((r) => `[X${r.number}]${r.stage_label ? ` (${r.stage_label})` : ''}`).join(', ');
}

export function runDenialFindings(denials: readonly string[], runs: readonly RunRecord[] | undefined): AuditFinding[] {
  if (!denials.length || !runs?.length) return [];
  const which = cited(runs);
  return denials.map((d, i) => ({
    id: `run-denied-${i + 1}`,
    category: RUN_DENIED,
    summary: `Says no code ran, but the project's record shows ${which} ran: "${d}"`,
    suggested_change: `Keep the run and correct this sentence to say what ${which} printed.`,
  }));
}

const REMOVES_RUN = /\b(?:remove|delete|drop|strike|take out|cut)\b[^.\n]{0,100}\b(?:\[X\d+\]|sandbox|code runs?|the runs?|executions?|executed|script output|reproduc\w*)\b/i;
const CALLS_RUN_UNSUPPORTED = /\bno\s+(?:\w+\s+){0,2}(?:runs?|executions?|code runs?)\b[^.\n]{0,30}\b(?:on record|recorded|exists?|was found|is shown)\b|\b(?:no|not|nothing|without)\b[^.\n]{0,50}\b(?:record|evidence|shown|supplied|supports?)\b[^.\n]{0,50}\b(?:runs?|ran|execut\w*|reproduc\w*)\b|\b(?:runs?|ran|execut\w*|reproduc\w*)\b[^.\n]{0,50}\b(?:unsupported|not supported|invented|fabricated|not on record|unverified)\b/i;

/**
 * The model's findings without those that would delete or doubt a run the record holds: the run stands, and a sentence
 * denying it is found by `runDenials` instead.
 */
export function withoutRunRemovals<F extends Pick<AuditFinding, 'summary' | 'suggested_change'>>(findings: readonly F[], runs: readonly RunRecord[] | undefined): F[] {
  if (!(runs ?? []).some(ranCleanly)) return [...findings];
  return findings.filter((f) => !REMOVES_RUN.test(f.suggested_change ?? '') && !CALLS_RUN_UNSUPPORTED.test(`${f.summary} ${f.suggested_change ?? ''}`));
}
