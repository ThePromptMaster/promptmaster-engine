/**
 * Another record called approved when no approval of it is on record (L-528). Pure.
 *
 * Writers are told each earlier record's approval (`approvalWords`); this finds a sentence or heading that calls
 * another record approved when nobody approved it, as a finding on the stage's check, so Go's repair rewrites it like
 * any other finding. An approval Go gave under "Handle them for me" is on record: the 12 Dec hand pass's "Original
 * reminder (as approved, unchanged)" was true, Go having committed the original's routine approval, and is left alone.
 *
 * Only another stage's record is read: this stage's own approval words are `decisionWritten`'s (L-518).
 */

import type { AuditFinding } from '@/types';
import type { StageDefinition, WorkflowEvent } from './types';

export const APPROVAL_NOT_ON_RECORD = 'Approval not on record';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Words just before the name that make it a condition or a question: "once Original reminder is approved". */
const HEDGED = /\b(?:if|until|once|when|whether|unless|before|after|awaits?|awaiting|pending|would|will|may|might|must|should|can|could|asks?|ask(?:ed|ing)?)\s+(?:the\s+)?$/i;

export interface ApprovalClaim {
  stageId: string;
  label: string;
  /** The sentence or heading, as written. */
  quote: string;
}

/**
 * The stages an approval is on record for: the user's (`approval_given`), Go's routine one under "Handle them for me"
 * (`criterion_committed`), or a tick stored on the project for one of its criteria (an approval from before the
 * events, 30 Nov). An event outlives a tick a reopen clears, and the history it records stays true.
 */
export function stagesApproved(
  stages: readonly Pick<StageDefinition, 'id' | 'exit_criteria'>[],
  events: readonly Pick<WorkflowEvent, 'type' | 'stage_id'>[],
  ticked: Readonly<Record<string, boolean>> = {}
): Set<string> {
  const out = new Set(events.filter((e) => (e.type === 'approval_given' || e.type === 'criterion_committed') && e.stage_id).map((e) => e.stage_id as string));
  for (const s of stages) if ((s.exit_criteria ?? []).some((c) => ticked[c.id])) out.add(s.id);
  return out;
}

/** The sentences of `text` that call another stage's record approved while no approval of it is on record. */
export function approvalClaims(
  text: string,
  stages: readonly Pick<StageDefinition, 'id' | 'label'>[],
  ownStageId: string,
  approved: ReadonlySet<string>
): ApprovalClaim[] {
  const out: ApprovalClaim[] = [];
  const seen = new Set<string>();
  for (const s of stages) {
    if (s.id === ownStageId || approved.has(s.id)) continue;
    const label = s.label.trim();
    if (label.length < 4) continue;
    const name = esc(label).replace(/\\? /g, '\\s+');
    // "Original reminder (as approved, unchanged)", "Original reminder v1 was approved", "the approved Original reminder".
    const after = new RegExp(String.raw`(?<![\p{L}\p{N}])${name}(?:\s+v\d+)?\s*(?:\(\s*|[,:—–-]\s*)?(?:as\s+|was\s+|is\s+|has\s+been\s+|now\s+|already\s+)?approved\b`, 'giu');
    const before = new RegExp(String.raw`\bapproved\s+(?:version\s+of\s+(?:the\s+)?)?${name}(?![\p{L}\p{N}])`, 'giu');
    for (const raw of text.split('\n')) {
      // A row of a table of items quoting a record is not the record speaking (L-346).
      if (/^\s*[[{]|"\w+"\s*:/.test(raw)) continue;
      const line = raw.replace(/\*\*/g, '').replace(/^\s*(?:#{1,6}|[-*>]|\d+[.)])\s+/, '');
      for (const sentence of line.split(/(?<=[.!?])\s+/)) {
        for (const re of [after, before]) {
          re.lastIndex = 0;
          const m = re.exec(sentence);
          if (!m) continue;
          if (HEDGED.test(sentence.slice(Math.max(0, m.index - 40), m.index))) continue;
          // "not yet approved", "never the approved Original reminder": said not to be.
          if (/\b(?:not|never|no|without|un)\s*$/i.test(sentence.slice(Math.max(0, m.index - 12), m.index))) continue;
          const quote = sentence.trim().slice(0, 300);
          if (seen.has(quote)) continue;
          seen.add(quote);
          out.push({ stageId: s.id, label, quote });
          break;
        }
      }
    }
  }
  return out.slice(0, 6);
}

/** As findings on the stage's check: the repair writes the record as saved, not as approved. */
export function approvalClaimFindings(
  text: string,
  stages: readonly Pick<StageDefinition, 'id' | 'label' | 'exit_criteria'>[],
  ownStageId: string,
  events: readonly Pick<WorkflowEvent, 'type' | 'stage_id'>[] | undefined,
  ticked: Readonly<Record<string, boolean>> = {}
): AuditFinding[] {
  // Without the record nothing can be said to be missing from it.
  if (!events) return [];
  return approvalClaims(text, stages, ownStageId, stagesApproved(stages, events, ticked)).map((c, i) => ({
    id: `approval-claim-${i + 1}`,
    category: APPROVAL_NOT_ON_RECORD,
    summary: `"${c.quote}" calls ${c.label} approved, but no approval of ${c.label} is on record.`,
    suggested_change: `Take "approved" out of what this says about ${c.label}: describe it as saved (for example "${c.label}, unchanged"). Keep everything else as it is.`,
  }));
}
