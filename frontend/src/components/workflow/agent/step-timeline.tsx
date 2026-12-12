'use client';

import { tr } from '@/lib/i18n/store';
import { useEffect, useState } from 'react';

import { MarkdownOutput } from '@/components/shared/markdown-output';
import { shownCost } from '@/lib/observability/spent';
import { shownStepLabel as stepLabel } from '@/lib/i18n/go';
import { collapseSteps } from '@/lib/agent/labels';
import { createClient } from '@/lib/supabase/client';
import { getSandboxRun } from '@/lib/supabase/agent';
import { useProjectStore } from '@/stores/project-store';
import { keptConflictsOf } from '@/lib/workflow/routine-conflicts';
import type { AgentStep } from '@/types/agent';
import { ExecutionBadge } from './execution-badge';

const STATUS_ICON: Record<AgentStep['status'], string> = {
  running: 'progress_activity',
  succeeded: 'check_circle',
  failed: 'error',
  blocked: 'block',
  awaiting_decision: 'pending',
  cancelled: 'cancel',
  interrupted: 'report',
};

/**
 * A run's record: what it printed, in full, read from `sandbox_runs` (L-508; the client asked to see the raw output,
 * which the step's own text cut at 6,000 characters), and the plots and files it wrote to /out, from the owner-only
 * bucket.
 */
function SandboxFiles({ runId }: { runId: string }) {
  const [files, setFiles] = useState<{ name: string; url: string }[]>([]);
  const [printed, setPrinted] = useState<{ stdout: string; stderr: string } | null>(null);
  const runNumber = useProjectStore((st) => st.runRecords.find((r) => r.id === runId)?.number ?? null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const run = await getSandboxRun(runId).catch(() => null);
      if (live && run) setPrinted({ stdout: run.stdout ?? '', stderr: run.stderr ?? '' });
      const artifacts = (run?.artifacts ?? []) as { name: string; path?: string }[];
      const out: { name: string; url: string }[] = [];
      for (const a of artifacts) {
        if (!a.path) continue;
        const { data } = await createClient().storage.from('sandbox-artifacts').createSignedUrl(a.path, 600);
        if (data?.signedUrl) out.push({ name: a.name, url: data.signedUrl });
      }
      if (live) setFiles(out);
    })();
    return () => {
      live = false;
    };
  }, [runId]);
  const stdout = printed?.stdout.trimEnd() ?? '';
  const stderr = printed?.stderr.trimEnd() ?? '';
  return (
    <>
      {(stdout || stderr) && (
        <details className="mt-2" data-run-output={runId}>
          <summary className="cursor-pointer text-label text-[var(--pm-primary)]">
            {tr('tl.fullOutput', { lines: stdout ? stdout.split('\n').length : 0 })}
          </summary>
          {runNumber !== null && <p className="mt-1 text-label text-[var(--on-surface-variant)]">{tr('tl.runRef', { n: runNumber })}</p>}
          {stdout && (
            <pre className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--surface-container-low)] p-3 text-xs">{stdout}</pre>
          )}
          {stderr && (
            <>
              <p className="mt-2 text-label text-[var(--on-surface-variant)]">{tr('tl.runErrors')}</p>
              <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--surface-container-low)] p-3 text-xs">{stderr}</pre>
            </>
          )}
        </details>
      )}
      {files.length > 0 && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {files.map((f) =>
            f.name.endsWith('.png') ? (
              // eslint-disable-next-line @next/next/no-img-element -- a signed, short-lived URL; next/image cannot optimise it
              <img key={f.name} src={f.url} alt={tr('tl.output', { name: f.name })} className="w-full rounded-lg bg-white" />
            ) : (
              <a key={f.name} href={f.url} className="text-label text-[var(--pm-primary)] underline">
                {f.name}
              </a>
            )
          )}
        </div>
      )}
    </>
  );
}

export function StepTimeline({
  steps,
  stageName,
  onApplyAnyway,
}: {
  steps: AgentStep[];
  stageName?: (id: string) => string;
  /** L-93: a step that kept the record under the routine-decision policy offers the usual question back. */
  onApplyAnyway?: (step: AgentStep) => void;
}) {
  if (!steps.length) return null;
  // Repeated identical steps are one row with a count (2 Oct, screenshot 7).
  const rows = collapseSteps(steps);
  return (
    <ol aria-label={tr('tl.label')} className="space-y-2">
      {rows.map(({ step: s, repeats }) => (
        <li key={s.id} data-step-status={s.status} data-repeats={repeats > 1 ? repeats : undefined} className="rounded-xl bg-[var(--surface-container-low)] px-4 py-3">
          <details open={s.status === 'running' || s.idx === steps.at(-1)?.idx}>
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
              <span
                aria-hidden
                className={`material-symbols-outlined text-[1.1rem] ${s.status === 'running' ? 'animate-spin' : ''} ${
                  s.status === 'succeeded' ? 'text-[var(--pm-secondary)]' : s.status === 'blocked' || s.status === 'failed' ? 'text-[var(--pm-tertiary)]' : 'text-[var(--on-surface-variant)]'
                }`}
              >
                {STATUS_ICON[s.status]}
              </span>
              <span className="text-label text-[var(--on-surface-variant)]">{s.idx + 1}.</span>
              <span className="text-title text-[var(--on-surface)]">
                {stepLabel(s)}
                {/* A repair says which stage it repaired (13 Oct). */}
                {stageName && typeof s.params?.stage_id === 'string' && s.params.stage_id !== s.stage_id ? ` — ${stageName(s.params.stage_id)}` : ''}
              </span>
              {repeats > 1 && <span className="text-label text-[var(--on-surface-variant)]">×{repeats}</span>}
              <ExecutionBadge label={s.execution_label} />
              <span className="ms-auto text-label text-[var(--on-surface-variant)]">{tr(`stepStatus.${s.status}`)}</span>
            </summary>
            <div className="mt-2 space-y-2 ps-7">
              {s.rationale && <p className="text-label text-[var(--on-surface-variant)]">{tr('tl.why')}{s.rationale}</p>}
              {s.output && <MarkdownOutput content={s.output} />}
              {/* What the step cost (31 Oct); a step that called no model shows nothing. */}
              {s.status !== 'running' && s.cost_usd !== null && s.cost_usd !== undefined && Number(s.cost_usd) > 0 && (
                <p className="text-label text-[var(--on-surface-variant)]">{tr('cost.step', { cost: shownCost(Number(s.cost_usd)) ?? '' })}</p>
              )}
              {s.changes?.sandbox_run_id && <SandboxFiles runId={s.changes.sandbox_run_id} />}
              {onApplyAnyway && keptConflictsOf(s.params) && (
                <button
                  onClick={() => onApplyAnyway(s)}
                  className="rounded-lg bg-[var(--surface-container-highest)] px-3 py-1.5 text-label text-[var(--on-surface)]"
                >
                  {tr('tl.applyAnyway')}
                </button>
              )}
            </div>
          </details>
        </li>
      ))}
    </ol>
  );
}
