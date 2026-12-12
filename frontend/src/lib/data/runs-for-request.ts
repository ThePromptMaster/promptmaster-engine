/**
 * What code PromptMaster ran for the project, as every writer and check is told it (L-508).
 *
 * The client, 9–11 Dec: a run Go made at the start of a research project (Aster Exact Threshold) was step 0, and the
 * final check, which saw only Go's last eight steps, proposed deleting the true references to it; Analysis v1 used the
 * attached CSV, its check (which saw neither the files nor the runs) called the data invented, and Go applied that. The
 * runs are on record in `sandbox_runs`: each writer and check is sent them, numbered [X1], [X2], … in the order they
 * ran, with what each printed.
 */
import type { WorkflowTemplate } from '@/lib/workflow/types';

/** One run as the project holds it: enough to cite, not the whole log. */
export interface RunRecord {
  id: string;
  /** Its number in the project, oldest first: [X n]. */
  number: number;
  stage_id: string;
  /** The stage's name, put on by the workspace from its template (`withRunStages`). */
  stage_label?: string;
  created_at: string;
  exit_code: number | null;
  status: string;
  timed_out: boolean;
  /** The script's opening lines. */
  code: string;
  stdout: string;
}

/** One run as a prompt is told it (`PMInput.runs`). */
export interface RunBrief {
  ref: string;
  stage: string;
  when: string;
  exit_code: number | null;
  first_line: string;
  output: string;
}

/** How many runs a request carries, newest first, and how much of each one's output. */
export const RUNS_SENT = 6;
export const RUN_OUTPUT_CHARS = 1_500;

export function ranCleanly(run: Pick<RunRecord, 'status' | 'exit_code' | 'timed_out'>): boolean {
  return run.status === 'ok' && run.exit_code === 0 && !run.timed_out;
}

/** The script's first line that says something: a comment or the first statement, never a bare import. */
export function scriptFirstLine(code: string): string {
  const lines = code.split('\n').map((l) => l.trim()).filter(Boolean);
  const said = lines.find((l) => l.startsWith('#') && l.replace(/^#+/, '').trim()) ?? lines.find((l) => !/^(import|from)\s/.test(l)) ?? lines[0] ?? '';
  return said.replace(/^#+\s*/, '').slice(0, 160);
}

/** What a run printed, whole when short; otherwise the lines that carry figures, in order, to the limit. */
export function runOutput(stdout: string, max = RUN_OUTPUT_CHARS): string {
  const text = stdout.trim();
  if (text.length <= max) return text;
  const lines = text.split('\n');
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (!/\d/.test(line)) continue;
    if (used + line.length + 1 > max) break;
    kept.push(line);
    used += line.length + 1;
  }
  const left = lines.length - kept.length;
  return [...kept, ...(left > 0 ? [`[… ${left} more line${left === 1 ? '' : 's'} not shown]`] : [])].join('\n');
}

function whenUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()} ${hh}:${mm} UTC`;
}

/** The runs a request is sent: the newest that executed, oldest first, each with its stage's name. */
export function runsForRequest(runs: readonly RunRecord[] | undefined, template?: Pick<WorkflowTemplate, 'stages'> | null): RunBrief[] {
  const ran = (runs ?? []).filter((r) => r.exit_code !== null || r.timed_out).sort((a, b) => a.number - b.number);
  return ran.slice(-RUNS_SENT).map((r) => {
    const stage = template?.stages.find((s) => s.id === r.stage_id);
    return {
      ref: `X${r.number}`,
      stage: stage ? (stage.short_label || stage.label) : r.stage_label || r.stage_id,
      when: whenUtc(r.created_at),
      exit_code: r.timed_out ? null : r.exit_code,
      first_line: scriptFirstLine(r.code),
      output: runOutput(r.stdout),
    };
  });
}

/** The project with each run's stage named from the template, so `inputsFrom` can say where it ran. */
export function withRunStages<P extends { runs?: RunRecord[] }>(project: P, template: Pick<WorkflowTemplate, 'stages'>): P {
  if (!project.runs?.length) return project;
  return {
    ...project,
    runs: project.runs.map((r) => {
      const stage = template.stages.find((s) => s.id === r.stage_id);
      return stage ? { ...r, stage_label: stage.short_label || stage.label } : r;
    }),
  };
}

/** The runs as lines, for a check that is sent text rather than inputs (the claim check). '' when none. */
export function runsText(briefs: readonly RunBrief[]): string {
  if (!briefs.length) return '';
  return [
    'Code PromptMaster ran for this project (each run is on record; what it printed is the project\'s own result):',
    ...briefs.map((b) => `[${b.ref}] ${b.stage}, ${b.when}, ${b.exit_code === 0 ? 'ran cleanly' : b.exit_code === null ? 'hit the time limit' : `exit code ${b.exit_code}`}: ${b.first_line}${b.output ? `\n${b.output}` : ''}`),
  ].join('\n');
}
