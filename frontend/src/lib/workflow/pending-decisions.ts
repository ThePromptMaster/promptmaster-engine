/**
 * The decisions a record asks for that are not on record for its current text (28 Nov,
 * L-346). Pure.
 *
 * Sean, Northline: the committee approved Committee Recommendation v1. After the bid
 * fell to $62M, Go's repair saved v3 opening "The committee recommends proceeding with
 * the $62m equity bid." The sidebar said Re-approve (v1 approved, v3 current), but "someone
 * reading the draft on its own could reasonably think it had" decided. He asked for "The
 * $62M bid passes the valuation test. Committee decision pending."
 *
 * The writer was told only the approvals given, under a header that forbids calling them
 * pending, and never which decisions its own record still waits on. This list is sent with
 * every request (`PMInput.decisions_pending`, `project_context.pending_decisions_block`).
 */

import type { Project } from '@/types/project';
import type { StageArtifactBundle } from './digest';
import type { Decline } from './declines';
import type { ExitCriterion, StageDefinition, WorkflowTemplate } from './types';

export interface PendingDecision {
  /** The stage's name. */
  stage: string;
  /** The reserved approval, in the user's words. */
  approval: string;
  /** Whose decision it is, as the brief or the workflow names them ("the committee"); "" when nothing does. */
  approver: string;
  /** The version the approval was given on before the text changed; 0 when it was never given. */
  given_on: number;
  /** The stage's current version; 0 when nothing is written yet. */
  current: number;
  /** Declined, and on which version, by whom and why (L-347): the decision is made, and it is no. */
  declined_on?: number;
  declined_by?: string;
  declined_note?: string;
}

/** Bodies and roles that decide: the noun that ends an approver's name. */
const ROLE = String.raw`(?:investment\s+|credit\s+|steering\s+|executive\s+|review\s+|approval\s+)?(?:committee|board|council|panel|lead|director|manager|partners?|client|owner|sponsor|cfo|ceo|coo|chair|head\s+of\s+[a-z]+|team)`;
/** "As operations lead, I approve …": the role the approval is given in. */
const AS_ROLE = new RegExp(String.raw`^\s*as\s+(?:the\s+)?((?:[a-z-]+\s+){0,2}?${ROLE})\b`, 'i');
/** "The operations lead approves both …", "Committee approves the exact baseline …". */
const APPROVES = new RegExp(String.raw`\b(?:the\s+)?((?:[a-z-]+\s+){0,2}?${ROLE})\s+(?:approves?|signs?\s+off|decides?|must\s+approve|will\s+approve)\b`, 'i');
const IN_LABEL = new RegExp(String.raw`\b(${ROLE})\b`, 'i');

const the = (name: string) => {
  const n = name.trim().replace(/\s+/g, ' ').toLowerCase();
  return n ? (/^the\s/.test(n) ? n : `the ${n}`) : '';
};

/**
 * Whose decision an approval is: the role it is given in, else the one the brief says
 * approves, else a deciding body the stage is named after ("Committee Recommendation").
 */
export function approverFor(
  stage: Pick<StageDefinition, 'label'>,
  criterion: Pick<ExitCriterion, 'label'>,
  brief: string
): string {
  const as = AS_ROLE.exec(criterion.label);
  if (as) return the(as[1]);
  const said = APPROVES.exec(brief);
  if (said) return the(said[1]);
  const named = IN_LABEL.exec(stage.label);
  return named ? the(named[1]) : '';
}

export function decisionsPending(
  project: Pick<Project, 'manual_checks' | 'manual_check_versions' | 'objective' | 'constraints'>,
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle> | null | undefined,
  /** Standing declines by criterion (`declinedNow`): said as declined, not pending (L-347). */
  declined: Record<string, Decline> = {}
): PendingDecision[] {
  const ticked = project.manual_checks ?? {};
  const given = project.manual_check_versions ?? {};
  const brief = [project.objective, project.constraints].filter(Boolean).join('\n');
  const out: PendingDecision[] = [];
  for (const stage of template.stages) {
    const versions = bundles?.[stage.id]?.versions ?? [];
    const head = versions.at(-1);
    for (const c of stage.exit_criteria) {
      if (c.check !== 'manual' || c.authority !== 'reserved') continue;
      const on = versions.find((v) => v.id === given[c.id]);
      // On the current text (or the same text saved again): decided.
      if (ticked[c.id] && on && head && (on.id === head.id || on.content === head.content)) continue;
      const no = declined[c.id];
      out.push({
        stage: stage.label,
        approval: c.label.slice(0, 400),
        approver: approverFor(stage, c, brief),
        given_on: on?.version_number ?? 0,
        current: head?.version_number ?? 0,
        ...(no ? { declined_on: no.versionNumber, declined_by: no.by.slice(0, 120), declined_note: no.note.slice(0, 400) } : {}),
      });
    }
  }
  return out.slice(0, 20);
}
