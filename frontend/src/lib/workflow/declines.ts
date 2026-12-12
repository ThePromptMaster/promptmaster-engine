/**
 * Reserved approvals declined on the version they were asked of (28 Nov, Sean's Northline
 * acceptance test; L-347). Pure.
 *
 * "After the Northline committee declines the $62M bid, someone who missed the update should
 * open the project and see Declined. The valuation should still show $64M … The original
 * approval should stay on v1." Until now an approval was a tick or none: the decline was words in
 * a fact, so the rail kept saying Re-approve and Go kept asking for the approval it had been
 * refused. An `approval_declined` event is the decision of record. The criterion counts as decided
 * (`evaluateCriterion` reads `StageContext.declined`), its earlier approval stays on the version it
 * was given on, and nothing asks for it again until the user changes the text it was asked of.
 */

import type { NewFact } from '@/lib/supabase/facts';
import type { StageArtifactBundle } from './digest';
import type { WorkflowEvent } from './types';

export const DECLINED = 'approval_declined' as const;

export interface Decline {
  criterionId: string;
  stageId: string;
  versionId: string;
  versionNumber: number;
  /** Who decided, in the user's words ("Investment committee"); "" when they did not say. */
  by: string;
  note: string;
  at: string;
  via: 'project' | 'review';
  reviewId?: string;
}

type EventLike = Pick<WorkflowEvent, 'type' | 'payload' | 'stage_id'> & { created_at?: string };

/** The newest decline for each criterion, unless it was taken back. */
export function declinesOf(events: readonly EventLike[] | null | undefined): Map<string, Decline> {
  const newest = new Map<string, Decline | null>();
  for (const e of events ?? []) {
    if (e.type !== DECLINED) continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const id = typeof p.criterion_id === 'string' ? p.criterion_id : '';
    if (!id) continue;
    if (p.undone === true || typeof p.version_id !== 'string' || !e.stage_id) {
      newest.set(id, null);
      continue;
    }
    newest.set(id, {
      criterionId: id,
      stageId: e.stage_id,
      versionId: p.version_id,
      versionNumber: typeof p.version_number === 'number' ? p.version_number : 0,
      by: typeof p.by === 'string' ? p.by.trim().slice(0, 120) : '',
      note: typeof p.note === 'string' ? p.note.trim().slice(0, 600) : '',
      at: e.created_at ?? '',
      via: p.via === 'review' ? 'review' : 'project',
      ...(typeof p.review_id === 'string' ? { reviewId: p.review_id } : {}),
    });
  }
  const out = new Map<string, Decline>();
  for (const [id, d] of newest) if (d) out.set(id, d);
  return out;
}

/** Versions Go writes itself: recording a decline in the text does not make new text to decide on. */
const GO_OPERATIONS: ReadonlySet<string> = new Set(['agent_revise', 'agent_apply', 'agent_draft', 'continuation', 'decision_status']);

/**
 * The declines that still decide their criterion: the declined version is the stage's newest, or
 * every version after it is Go's own (writing the decline into the record, a routine repair). A
 * version the user wrote or restored afterwards is new text, and its decision is open again.
 */
/** The project's approvals, as `projects.manual_checks` and `manual_check_versions` hold them. */
export interface ApprovalsHeld {
  manual_checks?: Record<string, boolean> | null;
  manual_check_versions?: Record<string, string> | null;
}

/**
 * An approval given on the declined version or a newer one outranks the decline; one given on an
 * older version does not (Northline hand pass, 29 Nov: the committee declined v8, then a reviewer
 * approved v6 through a link sent earlier, and the page said both "approved v6" and "Declined on v8").
 * An approval with no version on record outranks it, as it always did.
 */
export function approvalOutranks(d: Pick<Decline, 'criterionId' | 'versionId'>, approvals: ApprovalsHeld | null | undefined, versions: readonly { id: string }[]): boolean {
  if (!approvals?.manual_checks?.[d.criterionId]) return false;
  const on = approvals.manual_check_versions?.[d.criterionId];
  const at = versions.findIndex((v) => v.id === d.versionId);
  const given = on ? versions.findIndex((v) => v.id === on) : -1;
  return given < 0 || at < 0 || given >= at;
}

export function declinedNow(
  events: readonly EventLike[] | null | undefined,
  bundles: Record<string, StageArtifactBundle> | null | undefined,
  approvals?: ApprovalsHeld | null
): Record<string, Decline> {
  const out: Record<string, Decline> = {};
  for (const [id, d] of declinesOf(events)) {
    const versions = bundles?.[d.stageId]?.versions ?? [];
    const at = versions.findIndex((v) => v.id === d.versionId);
    if (at < 0) continue;
    if (approvals && approvalOutranks(d, approvals, versions)) continue;
    const later = versions.slice(at + 1);
    if (later.every((v) => GO_OPERATIONS.has(String((v as { source_operation?: unknown }).source_operation ?? '')))) out[id] = d;
  }
  return out;
}

/** Per stage: its standing declines, for the rail, the status line and the latest update. */
export function declinedByStage(declined: Record<string, Decline>): Record<string, Decline[]> {
  const out: Record<string, Decline[]> = {};
  for (const d of Object.values(declined)) (out[d.stageId] ??= []).push(d);
  return out;
}

/** The decline as the user reads it: "Declined on v3 by the investment committee: no headroom". */
export function declineLine(d: Pick<Decline, 'versionNumber' | 'by' | 'note'>): string {
  const by = d.by ? ` by ${d.by}` : '';
  return `Declined on v${d.versionNumber}${by}${d.note ? `: ${d.note}` : ''}`;
}

/** The payload of a decline, from the page or a review. */
export function declinePayload(input: {
  criterionId: string;
  versionId: string;
  versionNumber: number;
  by: string;
  note: string;
  via?: 'project' | 'review';
  reviewId?: string;
}): Record<string, unknown> {
  return {
    criterion_id: input.criterionId,
    version_id: input.versionId,
    version_number: input.versionNumber,
    by: input.by.trim().slice(0, 120),
    note: input.note.trim().slice(0, 600),
    via: input.via ?? 'project',
    ...(input.reviewId ? { review_id: input.reviewId } : {}),
  };
}

/**
 * Whether typed words decline the approval asked: "decline the $62M bid", "not approved", "the
 * committee rejects it". `decideApproval` recorded any typed decision as an approval (L-347).
 */
const DECLINES = /\b(?:declin(?:e|es|ed|ing)|reject(?:s|ed|ing)?|turn(?:s|ed)?\s+(?:it\s+)?down|turned\s+down|not\s+approv(?:e|ed|ing)|do(?:es)?\s+not\s+approve|don'?t\s+approve|won'?t\s+approve|refus(?:e|es|ed)\s+(?:to\s+approve|approval))\b/i;
const UNLESS = /\b(?:if|unless|whether|should\s+(?:we|i|the\s+\w+))\b[^.]{0,40}\b(?:declin|reject|not\s+approv)/i;

export function declinesApproval(text: string): boolean {
  const t = text.trim();
  return Boolean(t) && DECLINES.test(t) && !UNLESS.test(t);
}

/** "I don't accept", "I do not agree", "not yet approved": never an approval. */
const NEGATED = /\b(?:not|never|cannot|can't|don't|doesn't|won't)\s+(?:yet\s+)?(?:accept|agree|approve)|n't\s+(?:accept|agree|approve)/i;
// "I accept the verdicts as they stand" gives an approval worded "I accept …" (1 Dec second pass, research
// retest); it is read only as the answer to a question that asked for that approval.
const APPROVES = /\b(?:approv(?:e|es|ed|ing)|sign(?:s|ed)?\s+(?:it\s+)?off|yes|accept(?:s|ed)?|agree(?:s|d)?)\b/i;
// "… with the approval section corrected" (Cobalt pass, 30 Nov) asks for a change first: not this version as it stands.
const ON_CONDITION = /\b(?:if|unless|once|when|provided|after|until|subject\s+to|but|except|pending|first|instead)\b|\?\s*$/i;
const CHANGE_WORD = /\b(?:correct|chang|fix|updat|remov|amend|edit|revis|add|delet)\w*/i;
/**
 * A participle before its noun describes the version as it is: "I approve Final announcement v2 with the revised
 * subject line" (8 Dec hand pass, the client's East Dock case on a test copy) approves v2, whose subject line was
 * revised already. After its noun it asks for a change: "with the approval section corrected".
 */
const AS_IT_IS = /^\s+(?:the|its|this|that|these|those|my|your|our)\s+(?:revised|updated|corrected|changed|amended|edited|fixed)\s+/i;
function asksForChange(text: string): boolean {
  for (const m of text.matchAll(/\bwith\b([^.]{0,80})/gi)) {
    if (CHANGE_WORD.test(m[1].replace(AS_IT_IS, ' '))) return true;
  }
  return false;
}
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * Whether an answer to Go's approval question gives the approval asked (Cobalt hand pass, 29 Nov):
 * "As operations director, I approve the Launch Sign-off for internal planning", chosen at Go's
 * question, was kept as a plain answer, and Go asked again ("I asked this before — …"). The
 * approval's own words, or approving words with no condition, give it; anything conditional,
 * a decline, or a question does not.
 */
/**
 * The approval an answer gives is the one the question asked about: an answer that names another record
 * gives nothing (Cobalt hand pass, 29 Nov: "I approve the Launch Sign-off" typed at a question about the
 * Launch Plan). Names are the stages' labels.
 */
export function answerNamesOtherRecord(answer: string, asked: { id: string }, stages: readonly { id: string; label: string; short_label?: string }[], approvalLabel = ''): boolean {
  const a = ` ${words(answer)} `;
  // A record the approval's own words name is what it approves (L-480, the client's Juniper Room: "I approve Draft
  // notice v3 as shown" answered "I approve the exact current Draft notice version shown here" and was kept as a
  // fact, as if it named another record; that fact reopened Draft notice).
  // An earlier record the label names is what it approves; a later one it names after "for" or "to" is where the
  // approval leads ("I approve the current draft notice for the final handoff"), and an answer that names it the
  // same way ("I approve v3 (11:45 a.m.) for the final handoff", the client's Willow Room) names no other record.
  const own = ` ${words(approvalLabel)} `;
  const at = stages.findIndex((s) => s.id === asked.id);
  const destination = (text: string, n: string) => new RegExp(`\\b(?:for|to|into|in|before)\\s+(?:the\\s+)?${words(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(words(text));
  // A later record the answer names only as where the approval leads ("… for the final handoff") is not what it
  // approves, whatever the label says (8 Dec hand pass, a Willow rebuild whose label was "I explicitly approve the
  // current draft of the notice"); "I approve the Final handoff" still names it.
  const approves = (i: number, n: string) =>
    (own.includes(` ${words(n)} `) && i < at) || (i > at && destination(answer, n));
  const named = stages.filter((s, i) => [s.label, s.short_label].some((n) => typeof n === 'string' && words(n).length > 2 && a.includes(` ${words(n)} `) && !approves(i, n)));
  return named.length > 0 && !named.some((s) => s.id === asked.id);
}

/**
 * Whether an answer to an approval worded as a choice says what was chosen, beyond giving the approval
 * (12 Dec hand pass, a Cobalt rebuild: "Accept only the "Thank you for helping." ending", chosen at Go's
 * question on "I choose which reviewer changes to accept", was kept as the approval's note alone, and the
 * revision took both reviewer changes). Such an answer is the decision of record, as a choice made on the
 * stage is (`decideApproval`); "I approve", the approval's own words or a version number say nothing more.
 */
export function choosesBeyondApproval(text: string, label = ''): boolean {
  const said = words(text);
  if (!said || said === words(label)) return false;
  const own = new Set(words(label).split(' '));
  const rest = said
    .split(' ')
    .filter((w) => w && !own.has(w) && !APPROVAL_FILLER.has(w) && !/^v\d+$/.test(w));
  return rest.length >= 2;
}
const APPROVAL_FILLER = new Set(
  'i we yes ok okay approve approves approved approving accept accepts accepted agree agreed give given confirm confirmed sign signed off it this that the a an my our as is shown here now current version draft record stage and please go ahead fine good'.split(' ')
);

export function approvesApproval(text: string, label = ''): boolean {
  const t = text.trim();
  if (!t || declinesApproval(t)) return false;
  if (label && words(t) === words(label)) return true;
  return APPROVES.test(t) && !NEGATED.test(t) && !ON_CONDITION.test(t) && !asksForChange(t);
}

/**
 * The decline as the user's fact (L-347): every prompt reads it, and as a change to the facts it
 * reopens the records that still state the opposite (Sean: "The memo should reflect the decline or
 * be visibly flagged for review").
 */
export function declineFact(input: {
  stage: string;
  approval: string;
  versionNumber: number;
  by: string;
  note: string;
  criterionId: string;
  versionId: string;
  stageId: string;
  via?: 'project' | 'review';
}): NewFact {
  const named = input.by.trim() || 'The user';
  const who = `${named.slice(0, 1).toUpperCase()}${named.slice(1)}`;
  // "Shipping Schedule v1 v2": a name that carries its own number is said without it (L-344).
  const stage = input.stage.trim().replace(/\s+v\d+$/i, '');
  const note = input.note.trim().replace(/[.!?…]+$/, '');
  return {
    statement: `${who} declined ${stage} v${input.versionNumber} ("${input.approval.trim()}")${note ? `: ${note}` : ''}. The decision is recorded on v${input.versionNumber}; any approval given on an earlier version stays on that version only.`.slice(0, 1_000),
    subject: 'Decision',
    kind: 'fact',
    source_kind: 'user_edit',
    origin: 'user_stated',
    source_ref: { via: 'decline', criterion_id: input.criterionId, version_id: input.versionId, stage_id: input.stageId, by: input.by.trim(), ...(input.via ? { from: input.via } : {}) },
  };
}
