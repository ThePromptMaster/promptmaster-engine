/**
 * Which version each check of a stage read (L-507). Pure.
 *
 * The client's Silver Alder, 11 Dec: Go judged the objective met on Recruiter handoff v5 (an `objective_assessed`
 * event) while the stage's header said "v5 not checked yet": the header read only `evaluations`, the stage check,
 * and Go had saved v4 and v5 with no stage check. Both checks are named, each with the version it read.
 */
import type { WorkflowEvent } from './types';

export interface ChecksOnStage {
  /** The newest version a stage check read, or null. */
  stage: number | null;
  /** The version Go's latest objective check of this stage read. */
  objective: number;
}

/** Null unless Go's objective check has read a version of this stage: the stage check alone is said as before. */
export function checksOnStage(
  stageId: string,
  versions: readonly { id: string; version_number: number }[],
  stageChecked: (versionId: string) => boolean,
  events: readonly WorkflowEvent[] | null | undefined
): ChecksOnStage | null {
  const assessed = [...(events ?? [])].reverse().find((e) => {
    if (e.type !== 'objective_assessed') return false;
    const basis = (e.payload as { basis?: { stage_id?: string } } | undefined)?.basis;
    return basis?.stage_id === stageId;
  });
  const basis = (assessed?.payload as { basis?: { version_id?: string | null; version_number?: number | null } } | undefined)?.basis;
  const objective = basis?.version_number ?? versions.find((v) => v.id === basis?.version_id)?.version_number;
  if (!objective) return null;
  const stage = [...versions].reverse().find((v) => stageChecked(v.id))?.version_number ?? null;
  return { stage, objective };
}
