import type { StageDefinition, WorkflowEvent } from '@/lib/workflow/types';

/**
 * Whether the objective was judged on this version of the deliverable, whatever it found, with nothing
 * in the brief or the facts changed since (L-489).
 */
export function objectiveJudgedOn(
  events: readonly WorkflowEvent[],
  facts: readonly { created_at: string }[],
  versionId: string | null | undefined
): boolean {
  if (!versionId) return false;
  const last = [...events].reverse().find((e) => e.type === 'objective_assessed');
  const basis = (last?.payload as { basis?: { version_id?: string } } | undefined)?.basis;
  if (!last || basis?.version_id !== versionId) return false;
  const at = Date.parse(last.created_at ?? '');
  if (Number.isNaN(at)) return false;
  const after = (iso: string | undefined) => Boolean(iso) && Date.parse(iso!) > at;
  return !events.some((e) => after(e.created_at) && e.type === 'brief_changed') && !facts.some((f) => after(f.created_at));
}

/**
 * The last approval is asked once the objective is judged on the version it approves (L-489, a client's
 * Birch Hall, 8 Dec: Go asked "Do you approve the current badge note as finished?" before judging the
 * objective. The user approved; Go then found it not met, revised the approved version and asked again).
 *
 * On the workflow's last stage, with the deliverable written and nothing left on the stage but the user's
 * approval, Go's next move is the objective check of the version now current. Met, it asks for the approval
 * with that verdict, and finishing reuses it for the same version (`stillMet`); not met, it repairs first.
 */
export function judgeObjectiveFirst(input: {
  stage: Pick<StageDefinition, 'transitions'>;
  allowed: readonly string[];
  deliverableDone: boolean;
  /** The stage's unmet criteria (`evaluateStage(...).unmet`). */
  unmet: readonly { manual?: boolean }[];
  /** The objective was judged on the deliverable's current version (`objectiveJudgedOn`). */
  judged: boolean;
}): boolean {
  return (
    input.deliverableDone &&
    !input.stage.transitions.default_next &&
    input.allowed.includes('declare_objective_complete') &&
    !input.judged &&
    input.unmet.length > 0 &&
    input.unmet.every((c) => c.manual)
  );
}
