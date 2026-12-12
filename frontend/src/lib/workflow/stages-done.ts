/**
 * Every stage done, the project not finished (L-526, 11 Dec, the client's Juniper Room: the project "displayed
 * Complete while it was still listed under In progress", and moved to Finished only after Finish project). The list
 * and the workspace say "All stages done · Finish to close" in that state, read from the log like every status.
 */

import { effectiveTemplate } from './added-stages';
import { projectState } from './engine';
import { isDone, type WorkflowEvent, type WorkflowTemplate } from './types';

export function allStagesDone(pinned: WorkflowTemplate, events: WorkflowEvent[]): boolean {
  const template = effectiveTemplate(pinned, events);
  const state = projectState(template, events);
  if (state.project_status === 'finalized' || !template.stages.length) return false;
  return template.stages.every((s) => {
    const st = state.stages[s.id];
    return isDone(st?.status) || st?.status === 'skipped' || (st?.status === 'in_progress' && Boolean(st.left_open));
  });
}
