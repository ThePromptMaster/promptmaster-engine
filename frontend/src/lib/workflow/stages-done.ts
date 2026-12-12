/**
 * Every stage done, the project not finished (L-526, 11 Dec, the client's Juniper Room: the project "displayed
 * Complete while it was still listed under In progress", and moved to Finished only after Finish project). The list
 * and the workspace say "All stages done · Finish to close" in that state, read from the log like every status.
 */

import { effectiveTemplate } from './added-stages';
import { projectState } from './engine';
import { isDone, type WorkflowEvent, type WorkflowTemplate } from './types';

/**
 * The approvals on record, for the list, which loads no stage text: a required approval counts only when it was
 * given on its stage's newest version. An approval the workspace would carry to an identical later version reads as
 * not given here, so the list shows the stage's name, never "All stages done" for a stage awaiting its approval
 * (12 Dec production pass: an Oak Hall copy with Final handoff awaiting approval read "All stages done").
 */
export interface ApprovalsOnRecord {
  ticked: Record<string, boolean>;
  given: Record<string, string>;
  /** Each stage's newest version id. */
  heads: Record<string, string>;
}

export function allStagesDone(pinned: WorkflowTemplate, events: WorkflowEvent[], approvals?: ApprovalsOnRecord): boolean {
  const template = effectiveTemplate(pinned, events);
  const state = projectState(template, events);
  if (state.project_status === 'finalized' || !template.stages.length) return false;
  return template.stages.every((s) => {
    const st = state.stages[s.id];
    if (st?.status === 'skipped' || (st?.status === 'in_progress' && st.left_open)) return true;
    if (!isDone(st?.status)) return false;
    if (!approvals) return true;
    const head = approvals.heads[s.id];
    return s.exit_criteria.every((c) => c.check !== 'manual' || !c.blocking || (approvals.ticked[c.id] && (!head || approvals.given[c.id] === head)));
  });
}
