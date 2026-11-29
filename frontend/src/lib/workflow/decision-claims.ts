/**
 * A record that states a decision nobody has made yet (28 Nov, Sean's Northline, L-346). Pure.
 *
 * The committee had approved Committee Recommendation v1 only. Go's repair saved v3 opening
 * "The committee recommends proceeding with the $62m equity bid", and "someone reading the
 * draft on its own could reasonably think it had" decided. Writers are told which decisions are
 * pending (`pending_decisions_block`); this finds the sentences that still say otherwise, as a
 * finding on the stage's check, so Go's repair rewrites them like any other finding.
 *
 * Only affirmative claims are read: a decline is the Phase 3 record's to judge (L-347).
 */

import type { AuditFinding } from '@/types';
import type { PendingDecision } from './pending-decisions';

export const DECISION_NOT_ON_RECORD = 'Decision not on record';

/** The approver's name as it is written in a sentence: "the committee" → "committee". */
function nounOf(approver: string): string {
  return approver.trim().replace(/^the\s+/i, '').replace(/\s+/g, ' ');
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Saying the decision is made: "recommends", "has approved", "agreed to proceed". */
const DECIDES = String.raw`(?:has\s+|have\s+|formally\s+|unanimously\s+|now\s+)?(?:recommends?|recommended|approves?|approved|endorses?|endorsed|agrees?|agreed|signs?\s+off|signed\s+off|decided\s+to\s+(?:proceed|approve|go\s+ahead)|resolved\s+to\s+(?:proceed|approve))\b`;

/**
 * Saying the approval is in force: "The committee's internal-planning approval holds … and that
 * condition is met" (Northline Investment Memo v3). Not its scope ("applies only within these limits").
 */
const IN_FORCE = String.raw`(?:'s|’s)\s+(?:[\w-]+\s+){0,3}?(?:approval|sign-?off|decision)\s+(?:still\s+|now\s+)?(?:holds|stands|remains\s+in\s+(?:place|force)|is\s+in\s+(?:place|force)|still\s+covers|covers\s+(?:this|the\s+(?:new|current|revised)))\b`;

/** Words just before the name that make it a condition, a question or a future, not a statement of fact. */
const HEDGED = /\b(?:if|until|once|when|whether|unless|before|after|for|to|asks?|asked|ask|awaits?|awaiting|pending|would|will|may|might|must|should|can|could|whom|which|that)\s+(?:the\s+)?$/i;

/** A negation shortly before the name: what follows is said not to have happened. */
const NEGATED = /\b(?:not|never|no|nor|neither|without|n['’]t)\b[^.;:]{0,55}$/i;

const squash = (s: string) => s.toLowerCase().replace(/\*\*/g, '').replace(/[^\p{L}\p{N}$.]+/gu, ' ').replace(/\s+/g, ' ').trim();

export interface DecisionClaim {
  stage: string;
  approver: string;
  /** The sentence, as written. */
  quote: string;
  given_on: number;
}

/**
 * The sentences of `text` that state a pending decision as made, or the approval as in force.
 * Any record's text against any of the project's pending decisions: a memo can claim the
 * committee's approval as well as the committee's own record can.
 */
export function decisionClaims(
  text: string,
  pending: readonly PendingDecision[],
  /** The brief: its own rule restated ("Committee approves the exact baseline …") is not a claim. */
  brief = ''
): DecisionClaim[] {
  const out: DecisionClaim[] = [];
  const seen = new Set<string>();
  const briefWords = new Set(squash(brief).replace(/\./g, ' ').split(' ').filter((w) => w.length >= 3));
  for (const d of pending) {
    const noun = nounOf(d.approver);
    if (!noun) continue;
    const said = new RegExp(String.raw`(?<![\p{L}\p{N}'’])(?:the\s+)?${esc(noun)}(?:(?:'s|’s)?\s+${DECIDES}|${IN_FORCE})`, 'giu');
    for (const raw of text.split('\n')) {
      // A row of a table of items quoting a record is not the record speaking (a peer's packet pass, 28 Nov).
      if (/^\s*[[{]|"\w+"\s*:/.test(raw)) continue;
      const line = raw.replace(/^\s*(?:[-*>]|\d+[.)])\s+/, '');
      for (const sentence of line.split(/(?<=[.!?])\s+/)) {
        said.lastIndex = 0;
        const m = said.exec(sentence);
        if (!m) continue;
        const before = sentence.slice(Math.max(0, m.index - 40), m.index);
        if (HEDGED.test(before)) continue;
        // Said not to have happened: "This record does not state or imply that the committee has approved anything."
        if (NEGATED.test(sentence.slice(Math.max(0, m.index - 60), m.index))) continue;
        // The brief's own rule, restated (from the approver's name on: "Rule: Committee approves …"): nearly every
        // word of it is the brief's, even reworded or mistyped (Juniper, 29 Nov: "operaions lead … nternal planning").
        const words = squash(sentence.slice(m.index)).replace(/\./g, ' ').split(' ').filter((w) => w.length >= 3);
        // Only with the brief's own verb: "approves" restates the rule, "has approved" says it happened.
        const verb = squash(m[0]).split(' ').filter((w) => w.length >= 3 && !squash(d.approver).split(' ').includes(w));
        if (briefWords.size && words.length >= 6 && verb.every((w) => briefWords.has(w)) && words.filter((w) => briefWords.has(w)).length / words.length >= 0.75) continue;
        // "the committee's approval applies only …": a possessive is the approval named, not given,
        // unless it says the approval is in force.
        if (/(?:'s|’s)\s/.test(m[0]) && !new RegExp(IN_FORCE, 'iu').test(m[0])) continue;
        // History, true as said: "Committee approved v3 (28 Nov)." when the approval was given on v3, or
        // "approved an earlier text of this recommendation" (Northline review pass, 29 Nov).
        if (d.given_on && new RegExp(`\\bv(?:ersion\\s+)?${d.given_on}\\b`, 'i').test(sentence)) continue;
        if (d.given_on && /\b(?:an?\s+|the\s+)?(?:earlier|previous|prior|first|original)\s+(?:text|version|draft)\b/i.test(sentence.slice(m.index))) continue;
        // A condition or the brief's rule, not a claim it is given: "the approval holds only while … covers the
        // bid", "Committee approves the exact baseline recommendation … only while …" (Northline, 29 Nov).
        // Unless it goes on to say the condition is met: "… only while … covers the bid, and that condition is met."
        const rest = sentence.slice(m.index);
        if (/\b(?:only\s+(?:while|if|when)|as\s+long\s+as|provided\s+that)\b/i.test(rest) && !/\b(?:is|are|remains?|stays?)\s+(?:met|satisfied|true|in\s+place|in\s+force)\b/i.test(rest)) continue;
        const quote = sentence.replace(/\*\*/g, '').trim().slice(0, 300);
        if (seen.has(quote)) continue;
        seen.add(quote);
        out.push({ stage: d.stage, approver: d.approver, quote, given_on: d.given_on });
      }
    }
  }
  return out.slice(0, 6);
}

/** The decisions pending on one stage, from the project as `withApprovals` gives it. */
export function pendingOn(project: { decisions_pending?: readonly PendingDecision[] }, stageLabel: string): PendingDecision[] {
  return (project.decisions_pending ?? []).filter((d) => d.stage === stageLabel);
}

/** As findings on the stage's check: the repair writes the decision as pending. */
export function decisionClaimFindings(text: string, pending: readonly PendingDecision[], brief = ''): AuditFinding[] {
  return decisionClaims(text, pending, brief).map((c, i) => {
    const name = nounOf(c.approver);
    const label = `${name.slice(0, 1).toUpperCase()}${name.slice(1)} decision pending`;
    const no = pending.find((d) => d.stage === c.stage && d.approver === c.approver && d.declined_on);
    return no
      ? {
          id: `decision-claim-${i + 1}`,
          category: DECISION_NOT_ON_RECORD,
          summary: `"${c.quote}" states ${c.approver}'s approval or recommendation, but ${c.approver} declined v${no.declined_on}.`,
          suggested_change: `Write that ${c.approver} declined it on v${no.declined_on}${no.declined_note ? ` ("${no.declined_note}")` : ''}; keep the figures as they are.`,
        }
      : {
          id: `decision-claim-${i + 1}`,
          category: DECISION_NOT_ON_RECORD,
          summary: `"${c.quote}" states ${c.approver}'s decision, which is not on record for this version${c.given_on ? ` (approved on v${c.given_on} only)` : ''}.`,
          suggested_change: `State the result and the recommendation as a recommendation to ${c.approver}, and write "${label}." where the record states the decision. Never say ${c.approver} has decided, recommends or approves until it is recorded.`,
        };
  });
}
