/**
 * A record that says an approval holds while the saved record says otherwise, flagged in the
 * packet (L-361). Pure.
 *
 * Sean, 28 Nov (Northline): "Any memo that still implies approval should be updated or visibly
 * flagged … and the full packet should include all four records and show the same decision."
 * Investment Memo v3 said "The committee's internal-planning approval holds only while implied
 * equity value covers the bid, and that condition is met" while Committee v3 waited for
 * re-approval, and later while it stood declined. Go's check rewrites such a sentence (L-346);
 * until it has, every document export says so under the record, from the saved decisions.
 */
import { decisionClaims } from './decision-claims';
import type { PendingDecision } from './pending-decisions';

/** One line per sentence of `text` that states a decision the record does not hold. */
export function recordFlags(text: string, pending: readonly PendingDecision[]): string[] {
  if (!text.trim() || !pending.length) return [];
  return decisionClaims(text, pending).map((c) => {
    const d = pending.find((p) => p.stage === c.stage && p.approver === c.approver);
    const state = d?.declined_on
      ? `${c.stage} was declined on v${d.declined_on}${d.declined_by ? ` (${d.declined_by})` : ''}`
      : d?.given_on
        ? `${c.stage} v${d.current} is pending approval (approved on v${d.given_on} only)`
        : `${c.stage} is pending approval`;
    return `Flag: this record says "${c.quote.replace(/"/g, '”')}", but ${state}.`;
  });
}
