/**
 * Reserved approvals the user left to Go (19 Nov). Pure.
 *
 * Sean, Equipment Replacement: his brief kept back only "warranty verification
 * and actual purchase authorization", yet the designed workflow made "I choose the
 * vendor to recommend" an approval only he could give. Go stopped for it as "yours
 * alone"; he answered "You choose, and state the deciding factor clearly", and it
 * stopped again. "It should be able to recommend a vendor, explain its reasoning,
 * and complete the review while leaving purchase authorization pending."
 *
 * An `approval_left_to_go` event makes one reserved approval Go's to give under
 * "handle them for me": written by the page when the brief's own words hand it
 * over (the sentence checked word for word by `/api/agent/approval-delegated`), or
 * when the user's answer leaves that choice to Go. The newest event for an approval
 * decides; the user's "This is mine to decide" writes one marked undone. The
 * database accepts Go's commit only while such an event stands
 * (`workflow_events_agent_authorized`), and never for the last stage's sign-off or
 * a stage's commitments sign-off.
 */

import { isDelegatedAnswer } from './answers';
import type { ExitCriterion, StageDefinition, WorkflowEvent, WorkflowTemplate } from './types';
import { sendingBlocked } from './send-authority';

export const LEFT_TO_GO = 'approval_left_to_go' as const;

export interface LeftToGo {
  quote: string;
  source: 'brief' | 'answer';
}

type EventLike = Pick<WorkflowEvent, 'type' | 'payload'> & { seq?: number };

/** Authorising a spend, a purchase, a payment, a signature or something going out: never Go's. */
const AUTHORISES = /\b(?:authori[sz]\w*|purchas\w*|spend\w*|pay\w*|sign\w*|send\w*|sent|releas\w*|publish\w*|contract\w*|hire|hiring|order\w*)\b/i;

/**
 * What an approval says is held back: "with release blocked", "do not send", "nothing is sent". Taken out
 * before the label is read for what it lets out (4 Dec, L-427).
 */
const HELD_BACK = [
  /\b(?:no|not|never|without|don'?t|do not|nothing (?:is |will be |gets )?)\s+(?:\w+\s+){0,2}?(?:send|sent|releas|publish|issu|distribut|circulat|sign|pay|spend|order|hir)\w*/gi,
  /\b(?:send|sending|release|releasing|publication|publishing|issue|distribution|payment|spend|signature)\s+(?:is\s+|stays\s+|remains\s+|kept\s+|left\s+)?(?:blocked|on hold|held|withheld|paused|pending|not (?:yet )?(?:authori[sz]ed|allowed))\b/gi,
];
/**
 * An act that lets something out of the project: sending, releasing, publishing, signing, paying,
 * ordering or hiring, said as what the approval does ("to send to the client", "for release", "and
 * publish"), or an authorisation, a spend or a purchase. A document's own name ("this release packet")
 * is not an act.
 */
const LETS_OUT = /\bauthori[sz]\w*|\bpermission to\b|\b(?:to|for|and|then)\s+(?:be\s+)?(?:send\w*|sent|releas\w*|publish\w*|issu\w*|distribut\w*|circulat\w*|sign\w*|pay\w*|purchas\w*|order\w*|hir\w*|spend\w*)\b|\b(?:sending|releasing|publishing|signing|paying|purchasing|ordering|hiring|spending)\b|\b(?:purchase|spend|payment|contract|signature)s?\b|\bgo(?:es)? out\b/i;

/**
 * Whether an approval lets something out of the project: sends, releases, signs, spends or authorises it
 * (26 Nov). One reading for Go's card, the checklist and every export (4 Dec, L-427, a client's Alder
 * Park: "I approve this release packet as it stands, with release blocked" was called a send on the
 * card and "permission to send pending" in the exports, from two patterns that both read "release").
 * Ticking it never sends anything: it records the user's approval, or their permission.
 */
export function isOutgoing(label: string, stageLabel?: string | null): boolean {
  let said = label;
  // The stage's own name is not an act (L-450, the client's North Pier: "I approve the proof authorization",
  // on the stage Proof authorization, was read as an authorisation to let something out).
  const own = stageLabel?.trim();
  if (own && own.length >= 3) said = said.replace(new RegExp(own.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'gi'), ' ');
  // Nor is another party's act the approval waits on ("until the customer approves proof R2").
  said = said.replace(new RegExp(OUTSIDE_ACT.source, 'gi'), ' ').replace(new RegExp(OUTSIDE_OWN.source, 'gi'), ' ');
  for (const re of HELD_BACK) said = said.replace(re, ' ');
  return LETS_OUT.test(said);
}

/** Parties outside the user's own team whose approval a record can wait on. */
const PARTY = String.raw`(?:(?:[a-z-]+\s+){0,2}?(?:customer|client|buyer|lender|vendor|supplier|regulator|landlord|tenant|insurer|bank|counterparty|publisher|funder|recipient|auditor|licensor|owner's\s+representative))`;
/** "until the customer approves proof R2 in writing", "once the lender signs". */
const OUTSIDE_ACT = new RegExp(String.raw`\b(?:until|once|after|when|unless|before|pending)\s+(?:the\s+|a\s+|an\s+|our\s+|their\s+|your\s+)?(${PARTY})\s+(?:has\s+|have\s+|gives?\s+|)(?:approv\w*|authori[sz]\w*|sign\w*|confirm\w*|accept\w*|consent\w*|clear\w*)[^.;]*`, 'i');
/** "the customer's written approval of proof R2", "the client's authorization". */
const OUTSIDE_OWN = new RegExp(String.raw`\b(?:the\s+|a\s+|an\s+|our\s+|their\s+|your\s+)?(${PARTY})'s\s+(?:written\s+|explicit\s+|signed\s+|formal\s+|own\s+)?(?:approval|authori[sz]ation|sign-?off|signature|consent|go-ahead|clearance)\b[^.;]*`, 'i');

/**
 * The other party whose approval this approval waits on, as "the customer"; null when it names none (L-450,
 * North Pier: the release handoff is held "until the customer approves proof R2 in writing", and ticking it
 * records the user's approval, never the customer's).
 */
export function outsideParty(label: string, brief?: string | null): string | null {
  const m = OUTSIDE_ACT.exec(label) ?? OUTSIDE_OWN.exec(label);
  if (m) return `the ${m[1].trim().replace(/\s+/g, ' ').toLowerCase()}`;
  return passiveParty(label, brief);
}

/** "until proof R2 is approved": an approval the label waits on without saying whose. */
const PASSIVE_ACT = /\b(?:until|once|after|when|unless|before|pending)\s+(?:the\s+)?([^.;,]{1,40}?)\s+(?:is|are|has been|have been|gets?)\s+(?:approved|authori[sz]ed|signed(?:\s+off)?|cleared|accepted)\b/i;
const PARTY_NOUN = 'customer|client|buyer|lender|vendor|supplier|regulator|landlord|tenant|insurer|bank|counterparty|publisher|funder|auditor|licensor';
/** "explicit written customer approval of proof R2", "the client's sign-off", "approved by the lender", "approval from the customer". */
const BRIEF_PARTY = new RegExp(String.raw`\b(${PARTY_NOUN})(?:'s)?\s+(?:(?:written|explicit|signed|formal|own|prior|final)\s+)*(?:approval|authori[sz]ation|sign-?off|consent|clearance|go-ahead)\b|\b(?:approved|authori[sz]ed|signed off)\s+by\s+(?:the\s+)?(${PARTY_NOUN})\b|\b(?:approval|authori[sz]ation|sign-?off|consent|clearance)\s+(?:from|by)\s+(?:the\s+)?(${PARTY_NOUN})\b`, 'gi');
const PASSIVE_STOP = new Set(['the', 'a', 'an', 'this', 'that', 'it', 'its', 'of', 'and', 'or']);

/**
 * A passive label names no party ("marked HOLD until proof R2 is approved", the 6 Dec North Pier rebuild); the
 * brief says whose approval it is ("requires explicit written customer approval of proof R2"). Only a brief
 * sentence about the same thing counts, and only when it names one party.
 */
function passiveParty(label: string, brief?: string | null): string | null {
  if (!brief) return null;
  const m = PASSIVE_ACT.exec(label);
  if (!m) return null;
  const words = (m[1].toLowerCase().match(/[a-z0-9-]+/g) ?? []).filter((w) => !PASSIVE_STOP.has(w));
  if (!words.length) return null;
  const parties = new Set<string>();
  for (const sentence of brief.split(/(?<=[.!?;])\s+|\n+/)) {
    const said = sentence.toLowerCase();
    if (!words.some((w) => new RegExp(String.raw`\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\b`).test(said))) continue;
    for (const p of sentence.matchAll(BRIEF_PARTY)) parties.add((p[1] ?? p[2] ?? p[3]).toLowerCase());
  }
  return parties.size === 1 ? `the ${[...parties][0]}` : null;
}

/**
 * The brief says nothing is sent ("Do not … send anything", "no sending or publication", "nothing is sent"):
 * no approval is then worded as a permission to send (L-450).
 */
export function briefSendsNothing(brief: string | null | undefined): boolean {
  if (!brief) return false;
  // Also what blocks sharing altogether ("do not send, share, or contact anyone", "Authorized to send stays No"; L-521).
  if (sendingBlocked({ brief: [brief] })) return true;
  return /\b(?:do not|don'?t|never|must not|should not)\b[^.\n]{0,80}?\bsend(?:ing)?\s+(?:anything|any\b|it\b|this\b|them\b|out\b)|\bnothing\s+(?:is|will be|gets|may be)\s+sent\b|\bsend\s+nothing\b|\bno\s+(?:sending|send step|distribution|recipient)\b/i.test(brief);
}

/** What ticking an approval records, said once for the checklist and Go's card (L-450). */
export interface ApprovalWording {
  /** It is a permission to send or release, which the user carries out. */
  sends: boolean;
  /** Another party whose own approval it does not record ("the customer"). */
  party: string | null;
}

export function approvalWording(label: string, stageLabel: string | null | undefined, brief?: string | null): ApprovalWording {
  return { sends: !briefSendsNothing(brief) && isOutgoing(label, stageLabel), party: outsideParty(label, brief) };
}

/** Whether this approval could ever be left to Go: reserved, not the last stage's, not a commitments sign-off. */
export function mayBeLeftToGo(template: Pick<WorkflowTemplate, 'stages'>, stage: Pick<StageDefinition, 'id'>, c: ExitCriterion): boolean {
  const last = template.stages.at(-1)?.id;
  return (
    c.check === 'manual' && c.authority !== 'delegable' && !c.id.endsWith('.decision') &&
    stage.id !== last && !AUTHORISES.test(c.label)
  );
}

/** The approvals left to Go now: the newest event for each, unless it was taken back. */
export function approvalsLeftToGo(events: readonly EventLike[] | null | undefined): Map<string, LeftToGo> {
  const newest = new Map<string, { undone: boolean; quote: string; source: 'brief' | 'answer' }>();
  for (const e of events ?? []) {
    if (e.type !== LEFT_TO_GO) continue;
    const p = (e.payload ?? {}) as { criterion_id?: unknown; quote?: unknown; source?: unknown; undone?: unknown };
    const id = typeof p.criterion_id === 'string' ? p.criterion_id : '';
    if (!id) continue;
    newest.set(id, { undone: p.undone === true, quote: typeof p.quote === 'string' ? p.quote : '', source: p.source === 'answer' ? 'answer' : 'brief' });
  }
  const out = new Map<string, LeftToGo>();
  for (const [id, g] of newest) if (!g.undone && g.quote.trim()) out.set(id, { quote: g.quote, source: g.source });
  return out;
}

/** Every approval the user has said anything about, either way: the brief is not read for these again. */
export function approvalsSpokenFor(events: readonly EventLike[] | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const e of events ?? []) {
    const id = e.type === LEFT_TO_GO ? (e.payload as { criterion_id?: unknown } | null)?.criterion_id : null;
    if (typeof id === 'string' && id) out.add(id);
  }
  return out;
}

/** A key that changes only when an approval is left to Go or taken back: what the template depends on. */
export function leftToGoSignature(events: readonly EventLike[] | null | undefined): string {
  return [...approvalsLeftToGo(events)].map(([id, g]) => `${id}:${g.source}`).join('|');
}

/** The template every reader is given: an approval left to Go is delegable, and says why. */
export function withApprovalsLeftToGo(template: WorkflowTemplate, events: readonly EventLike[] | null | undefined): WorkflowTemplate {
  const left = approvalsLeftToGo(events);
  if (!left.size) return template;
  let changed = false;
  const stages = template.stages.map((stage) => {
    if (!stage.exit_criteria.some((c) => left.has(c.id) && mayBeLeftToGo(template, stage, c))) return stage;
    changed = true;
    return {
      ...stage,
      exit_criteria: stage.exit_criteria.map((c) =>
        left.has(c.id) && mayBeLeftToGo(template, stage, c) ? { ...c, authority: 'delegable' as const, leftToGo: left.get(c.id)! } : c
      ),
    };
  });
  return changed ? { ...template, stages } : template;
}

/** The reserved approvals the brief has not yet been read for. */
export function approvalsToRead(template: WorkflowTemplate, events: readonly EventLike[] | null | undefined, manualChecks: Record<string, boolean>) {
  const spoken = approvalsSpokenFor(events);
  return template.stages.flatMap((stage) =>
    stage.exit_criteria
      .filter((c) => mayBeLeftToGo(template, stage, c) && !spoken.has(c.id) && !manualChecks[c.id])
      .map((c) => ({ id: c.id, label: c.label, stage_label: stage.label }))
  );
}

const STOP = new Set(['which', 'should', 'would', 'their', 'there', 'about', 'this', 'that', 'these', 'those', 'with', 'from', 'into', 'your', 'have', 'name', 'choose', 'decide', 'approve', 'accept']);

/** The words a text and an approval's label are compared on: four letters or more, stemmed, no filler. */
export function stems(text: string): Set<string> {
  return new Set(
    text.toLowerCase().match(/[a-z]{4,}/g)?.filter((w) => !STOP.has(w)).map((w) => w.replace(/(?:ations?|ing|ed|es|s)$/, '').slice(0, 7)) ?? []
  );
}

/**
 * The reserved approval on this stage a question is about, when the user leaves
 * that question to Go: "Which vendor should the recommendation name?" is about
 * "I choose the vendor to recommend" (two shared words). Null when none is plainly it.
 */
export function approvalTheQuestionIsAbout(
  template: WorkflowTemplate,
  stage: StageDefinition,
  question: string,
  manualChecks: Record<string, boolean>
): ExitCriterion | null {
  const asked = stems(question);
  const found = stage.exit_criteria.filter((c) => {
    if (!mayBeLeftToGo(template, stage, c) || manualChecks[c.id]) return false;
    const shared = [...stems(c.label)].filter((w) => asked.has(w)).length;
    return shared >= 2;
  });
  return found.length === 1 ? found[0] : null;
}

/**
 * A decision typed where an approval asks for one ("Or say what you decide instead")
 * that leaves it to Go: "You choose". Only under "handle them for me", and only for an
 * approval that may be left to Go; otherwise it is recorded as the user's decision.
 */
export function leavesChoiceToGo(
  text: string,
  routine: string | null | undefined,
  template: Pick<WorkflowTemplate, 'stages'>,
  stage: Pick<StageDefinition, 'id'>,
  criterion: ExitCriterion
): boolean {
  return routine === 'handle' && isDelegatedAnswer(text) && mayBeLeftToGo(template, stage, criterion);
}

/**
 * A question that asks the user to approve or sign off something (28 Nov, L-345), or asks for an
 * approver's decision by name: "Does the investment committee approve the current Committee
 * Recommendation …?" (Northline hand pass, 29 Nov: a typed decline of it stayed a plain answer).
 */
const ASKS_APPROVAL =
  /\b(?:do|does|will|would|can|could|shall|should)\s+(?:you|(?:the\s+)?[\w'’-]+(?:\s+[\w'’-]+){0,3})\s+(?:re-?)?(?:approve|sign\s+off|give\s+(?:your\s+|its\s+|their\s+)?(?:re-?)?approval)\b|\b(?:re-?)?approve\s+(?:version|v)\s*\d+\b|\b(?:keep|move|give|record|put)\s+(?:my|your|the)\s+approval\b|\b(?:your|the)\s+(?:re-?)?approval\s+(?:of|on|for)\s+(?:version|v)\s*\d+\b/i;

/**
 * The reserved approval, on any stage, that a question asks the user to give (28 Nov, Sean's
 * Northline, L-345). On Legal Checklist Go asked "Do you approve version 3 of the Committee
 * Recommendation …?"; the question screen was told only Legal's approvals, read it as a routine
 * choice, and Go "chose" the approval itself and recorded it as a decision. An approval the user
 * has not left to Go (`withApprovalsLeftToGo` makes those delegable) is never Go's to answer.
 * Null when the question asks for no approval, or names none of the reserved ones.
 */
export function reservedApprovalAsked(
  template: Pick<WorkflowTemplate, 'stages'>,
  question: string,
  /**
   * The stage the question was asked on, and which of its approvals are still to be given (L-363).
   * When no approval is named, a question asking for one on a stage with exactly one reserved
   * approval open is about that one (29 Nov, Sean's Copper Fern: "Do you approve this exact version
   * of the Copper Fern memo (v6 …)?" shared one word with "I approve the final memo", the answer
   * "I approve this exact memo version (v6)" was kept as a note, and v3 stayed the approved one).
   */
  here?: {
    stageId?: string;
    open?: (criterionId: string) => boolean;
    /**
     * Reading the user's own answer: a routine approval Go asked them for is theirs to give too (1 Dec
     * second pass, book retest: "I accept the three chapters as they stand" answered Go's question quoting
     * "I approve these three chapters as the draft manuscript", a delegable approval, and was kept as a note).
     * Never for deciding what Go itself may answer.
     */
    anyAuthority?: boolean;
    /**
     * Whether a stage has a version written (L-480): an approval on a stage with nothing written is never the
     * one asked for. The client's Willow Room (6 Dec): "Do you approve Draft notice v3 … for the final handoff?"
     * asked on Human approval named "final handoff", and the answer was read as approving Final handoff, which
     * had no version, so the press was refused ("Open Final handoff v0").
     */
    written?: (stageId: string) => boolean;
    /** The approval control Go named beside its question (`params.control`): that approval, when it is one. */
    control?: string;
    /**
     * Reading an answer that approves in so many words (`approvalNamedInAnswer`): those words are the ask. 8 Dec,
     * forced on the client's Juniper wording: "I approve Literature context v1 as shown", under a question that asked
     * for no approval, matched nothing here ("approve v1" did, "approve Literature context v1" did not), and was kept
     * as a fact that reopened the stage it approved.
     */
    answerApproves?: boolean;
  }
): { stage: StageDefinition; criterion: ExitCriterion } | null {
  // A question that quotes a reserved approval's own words asks for it, however it is put (1 Dec second
  // pass, research retest: "Do you accept the four verdicts as they stand …? If you accept, you tick
  // 'I accept the verdict given for each hypothesis as supported by the evidence shown'" was read as
  // asking for no approval, and the typed "I accept the verdicts as they stand" was kept as a note).
  const quoted = quotedApproval(template, question, here?.anyAuthority);
  if (quoted) return quoted;
  // The control Go named is the approval it asks for (L-480).
  const control = here?.control ? quotedApproval(template, here.control, here.anyAuthority) ?? labelled(template, here.control, here.anyAuthority) : null;
  if (control) return control;
  if (!here?.answerApproves && !ASKS_APPROVAL.test(question)) return null;
  const asked = stems(question);
  const lower = question.toLowerCase();
  let best: { stage: StageDefinition; criterion: ExitCriterion; score: number } | null = null;
  for (const stage of template.stages) {
    // A stage with nothing written has no version to approve.
    if (here?.written && !here.written(stage.id)) continue;
    // Named as what is approved, not only as where it goes ("… for the final handoff", L-480).
    const named = [stage.label, stage.short_label].some((l) => typeof l === 'string' && l.trim().length > 2 && namedAsObject(lower, l.toLowerCase()));
    for (const c of stage.exit_criteria) {
      // Reading the user's answer, a routine approval is theirs too (7 Dec hand pass, a client's Alder copy: "Do you
      // approve the Draft release packet as it stands …?" matched Final's reserved approval, already given, and the
      // pressed "I approve this draft …" was kept as a fact that reopened Draft and Final; L-468).
      if (c.check !== 'manual' || (c.authority === 'delegable' && !here?.anyAuthority)) continue;
      const shared = [...stems(c.label)].filter((w) => asked.has(w)).length;
      // An approval still to be given outranks one already given, when the answer is the user's.
      // The stage the question was asked on counts for its own approval (L-480): a later stage the question only
      // names as the destination ("for the final handoff") does not outweigh it.
      const score = shared + (named ? 3 : 0) + (here?.anyAuthority && here.open?.(c.id) ? 1 : 0) + (shared >= 2 && stage.id === here?.stageId ? 1 : 0);
      if (score >= 2 && (!best || score > best.score)) best = { stage, criterion: c, score };
    }
  }
  if (best) return { stage: best.stage, criterion: best.criterion };
  const stage = here?.stageId ? template.stages.find((x) => x.id === here.stageId) : undefined;
  const open = (stage?.exit_criteria ?? []).filter((c) => c.check === 'manual' && (c.authority !== 'delegable' || here?.anyAuthority) && (!here?.open || here.open(c.id)));
  return stage && open.length === 1 ? { stage, criterion: open[0] } : null;
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/** The reserved approval whose label a question quotes word for word (at least five words of it), or null. */
function quotedApproval(template: Pick<WorkflowTemplate, 'stages'>, question: string, anyAuthority = false): { stage: StageDefinition; criterion: ExitCriterion } | null {
  const q = ` ${plain(question)} `;
  for (const stage of template.stages) {
    for (const c of stage.exit_criteria ?? []) {
      if (c.check !== 'manual' || (c.authority === 'delegable' && !anyAuthority)) continue;
      const label = plain(c.label);
      if (label.split(' ').length >= 5 && q.includes(` ${label} `)) return { stage, criterion: c };
    }
  }
  return null;
}

/** The stage's name appears in the question other than only as a destination ("for the final handoff"). */
function namedAsObject(question: string, name: string): boolean {
  let at = question.indexOf(name);
  while (at >= 0) {
    if (!/\b(?:for|to|into|before|in)\s+(?:the\s+)?$/.test(question.slice(Math.max(0, at - 16), at))) return true;
    at = question.indexOf(name, at + name.length);
  }
  return false;
}

/** The approval whose label is exactly these words. */
function labelled(template: Pick<WorkflowTemplate, 'stages'>, words: string, anyAuthority = false): { stage: StageDefinition; criterion: ExitCriterion } | null {
  const w = plain(words);
  for (const stage of template.stages) {
    for (const c of stage.exit_criteria ?? []) {
      if (c.check === 'manual' && (c.authority !== 'delegable' || anyAuthority) && plain(c.label) === w) return { stage, criterion: c };
    }
  }
  return null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The version of `stage` a text names (L-480): "Human approval v3", or a bare "v3" when the text names no other
 * stage. "Draft notice v3" is Draft notice's version, never the approving stage's: the client's Willow Room asked
 * "Do you approve Draft notice v3 … for the final handoff?", and a bare number there is not Human approval's.
 */
export function namedVersionOf(text: string, stage: Pick<StageDefinition, 'id' | 'label' | 'short_label'>, stages: readonly Pick<StageDefinition, 'id' | 'label' | 'short_label'>[]): number | null {
  const names = (s: Pick<StageDefinition, 'label' | 'short_label'>) => [s.label, s.short_label].filter((n): n is string => typeof n === 'string' && n.trim().length > 2);
  for (const name of names(stage)) {
    const m = text.match(new RegExp(`${escapeRe(name)}\\s*(?:[—–-]\\s*)?,?\\s*(?:v|version\\s+)(\\d{1,3})\\b`, 'i'));
    if (m) return Number(m[1]);
  }
  const lower = text.toLowerCase();
  if (stages.some((s) => s.id !== stage.id && names(s).some((n) => lower.includes(n.toLowerCase())))) return null;
  return namedVersion(text);
}

/** The version a question or an answer names ("v6", "version 6"), or null. */
export function namedVersion(text: string): number | null {
  const all = [...text.matchAll(/\b(?:v|version\s+)(\d{1,3})\b/gi)].map((m) => Number(m[1]));
  return all.length && all.every((n) => n === all[0]) ? all[0] : null;
}

/** Every reserved approval in the workflow, named with its stage: what the question screen is told. */
export function reservedApprovalLabels(template: Pick<WorkflowTemplate, 'stages'>): string[] {
  return template.stages.flatMap((stage) =>
    stage.exit_criteria.filter((c) => c.check === 'manual' && c.authority !== 'delegable').map((c) => `${stage.label}: ${c.label}`)
  ).slice(0, 40);
}
