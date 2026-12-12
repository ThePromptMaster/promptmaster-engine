'use client';

/**
 * Evaluating a stage's artifact — FR-11, FR-12.
 *
 * The counterpart to `use-stage-generation`, and deliberately its opposite in
 * one respect: **nothing here fires on its own**. Drafting auto-starts because
 * a blank stage is useless; evaluation does not, because it is a model call the
 * user should choose to spend. That is the product decision, and the copy on
 * the control says so.
 *
 * Two other properties carried over from drafting, for the same reasons:
 *
 * - **Interruptible.** An AbortController per run, aborted on unmount, so an
 *   evaluation the user walked away from cannot attach itself to the stage
 *   they moved to.
 * - **It writes to the version it judged.** The evaluation is attached to the
 *   existing head version rather than appended as a new one — the content did
 *   not change, and a version whose only novelty is that it was scored would
 *   pollute every history view from then on.
 */

import { runDenialFindings, runDenials } from '@/lib/workflow/run-denials';
import { reproducedClaimFindings } from '@/lib/workflow/reproduced-claims';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '@/lib/api/client';
import {
  localFailure,
  stageFailure,
  type PreservedContext,
  type StageFailure,
} from '@/lib/errors/recovery';
import type { StageArtifactBundle } from '@/lib/workflow/digest';
import { evaluationRecord, evaluationRequest, withoutHandCounts } from '@/lib/workflow/stage-requests';
import type { StageDefinition, WorkflowEvent, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import type { NewEvaluation } from '@/lib/supabase/versions';
import type { Evaluation, Project } from '@/types/project';
import type { OutlineSection, StageRecommendation } from '@/types';
import { approverFindings, approverSources } from '@/lib/workflow/approver-support';
import { figureFindings, figureSources } from '@/lib/workflow/figure-support';
import { writtenClaimFindings } from '@/lib/workflow/claim-support';
import { versionConflicts, versionRefFindings } from '@/lib/workflow/version-refs';
import { citedQuoteConflicts, citedQuoteFindings } from '@/lib/workflow/cited-quotes';
import { decisionClaimFindings, pendingOn } from '@/lib/workflow/decision-claims';
import { approvalClaimFindings } from '@/lib/workflow/approval-claims';
import { rendererHoldsItems } from '@/lib/workflow/stage-artifact';
import { freshOrPage } from '@/lib/workflow/fresh-manuscript';
import { claimRecord } from '@/lib/workflow/check-record';

interface Options {
  project: Project;
  template: WorkflowTemplate;
  state: WorkflowState;
  stage: StageDefinition | undefined;
  bundles: Record<string, StageArtifactBundle>;
  /** FR-12's fourth axis, when the project has an approved outline. */
  approvedOutline: OutlineSection[];
  /** Browsing an earlier stage must not let you spend a call on it. */
  enabled: boolean;
  /** The event log, for the record the check is sent (L-505). */
  events?: readonly WorkflowEvent[] | null;
  recordStageEvaluation?: (
    stageId: string,
    versionId: string,
    evaluation: NewEvaluation
  ) => Promise<Evaluation>;
}

export { inputsFrom } from '@/lib/workflow/stage-requests';

export function useStageEvaluation({
  project,
  template,
  state,
  stage,
  bundles,
  approvedOutline,
  enabled,
  recordStageEvaluation,
  events,
}: Options) {
  const [evaluating, setEvaluating] = useState(false);
  const [failure, setFailure] = useState<StageFailure | null>(null);
  /**
   * The recommendation lives here rather than in the database.
   *
   * M4.2 owns the `recommendations` table and the accept/dismiss surface;
   * writing rows into it now would mean writing rows nothing can yet triage.
   * So it is shown alongside the evaluation that produced it and goes away on
   * reload — the evaluation itself, findings included, is persisted.
   */
  const [recommendation, setRecommendation] = useState<StageRecommendation | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const latest = useRef({ project, template, state, bundles, approvedOutline, recordStageEvaluation, events });
  latest.current = { project, template, state, bundles, approvedOutline, recordStageEvaluation, events };

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setEvaluating(false);
  }, []);

  useEffect(() => cancel, [cancel]);

  // A recommendation describes one stage's artifact. Carrying it across a
  // stage change would attach last stage's advice to this stage's work.
  const [checked, setChecked] = useState<string | null>(null);
  const stageId = stage?.id ?? null;
  useEffect(() => {
    setRecommendation(null);
    setFailure(null);
    setChecked(null);
  }, [stageId]);

  const evaluate = useCallback(async (opts?: { simulate?: 'empty' }) => {
    const {
      project: p,
      template: t,
      state: s,
      bundles: b,
      approvedOutline: outline,
      recordStageEvaluation: record,
      events: log,
    } = latest.current;

    if (!stage || !record) return;

    const preserved: PreservedContext = {
      savedVersions: b[stage.id]?.versions.length ?? 0,
      label: stage.label.toLowerCase(),
    };

    const version = b[stage.id]?.versions.at(-1);
    if (!version?.content.trim()) {
      setFailure(
        localFailure(
          'Nothing to evaluate yet',
          'This stage has no content, so there is nothing to score.',
          preserved,
          ['details']
        )
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setEvaluating(true);
    setFailure(null);

    try {
      const request = {
        ...evaluationRequest(p, t, s, await freshOrPage(t, stage, b, p.id), stage, version.content, outline, log ?? undefined),
        // A test account's simulated empty check (4 Nov); the server refuses anyone else.
        ...(opts?.simulate ? { simulate: opts.simulate } : {}),
      };
      const response = withoutHandCounts(await api.evaluateStageArtifact(request, controller.signal), request.measured ?? []);

      if (controller.signal.aborted) return;

      // 'manual' is the source this is: a user pressed a button, rather than
      // the four-call pipeline producing one as a side effect.
      await record(
        stage.id, version.id,
        evaluationRecord(response, p.model, 'manual', [
          ...figureFindings(version.content, figureSources(p, b, stage.id)),
          ...approverFindings(version.content, approverSources(p)),
          // Versions it names that the saved stages contradict (L-341).
          ...(rendererHoldsItems(stage.renderer) ? [] : versionRefFindings(versionConflicts(t, b, p, stage.id, version.content).map((c) => (c.kind === 'self' ? { ...c, current: version.version_number } : c)))),
          // A quote that contradicts the version it cites (L-480).
          ...(rendererHoldsItems(stage.renderer) ? [] : citedQuoteFindings(citedQuoteConflicts(t, b, stage.id, version.content))),
          // A decision this record still waits on, stated as made (L-346).
          ...(rendererHoldsItems(stage.renderer) ? [] : decisionClaimFindings(version.content, pendingOn(p, stage.label), [p.objective, p.constraints].filter(Boolean).join('\n'))),
          // Another record called approved with no approval of it on record (L-528).
          ...(rendererHoldsItems(stage.renderer) ? [] : approvalClaimFindings(version.content, t.stages, stage.id, log ?? undefined, p.manual_checks ?? {})),
          ...(rendererHoldsItems(stage.renderer) ? [] : await writtenClaimFindings(p, stage.label, version.content, undefined, log ? claimRecord(t, b, log, stage.id, version.content) : undefined)),
          // A sentence saying no code ran, when a run is on record (L-508).
          ...runDenialFindings(runDenials(version.content, p.runs), p.runs),
          // "Independently reproduced" where the validation rows say otherwise (L-508).
          ...reproducedClaimFindings(t, b, stage.id, version.content),
        ], p.runs)
      );

      setRecommendation(response.recommendation);
      setChecked(version.id);
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
      setFailure(stageFailure(err, preserved));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (!controller.signal.aborted) setEvaluating(false);
    }
  }, [stage]);

  return {
    evaluating,
    failure,
    /** The plain string, for surfaces that have not adopted the panel. */
    error: failure?.message ?? null,
    dismissFailure: useCallback(() => setFailure(null), []),
    recommendation,
    dismissRecommendation: useCallback(() => setRecommendation(null), []),
    evaluate: enabled && recordStageEvaluation ? evaluate : undefined,
    /** The version this hook last checked, so the page can say it was checked. */
    checked,
    cancel,
  };
}
