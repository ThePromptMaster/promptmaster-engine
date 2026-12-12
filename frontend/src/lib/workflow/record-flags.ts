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
import type { StandingApproval } from './decision-status';
import type { PendingDecision } from './pending-decisions';

const plain = (s: string) => s.toLowerCase().replace(/[*_`"“”'’]/g, '').replace(/\s+/g, ' ').trim();
/** A sentence that says the decision was not made: "does not state or imply that the committee has approved anything". */
const NEGATED = /\b(?:not|never|nor|no longer|without|neither)\b/i;

/**
 * One line per sentence of `text` that states a decision the record does not hold. Not a
 * sentence that denies it, nor one that is the brief's own words ("Committee approves the
 * exact baseline recommendation for internal planning only …" is the rule the user supplied).
 */
export function recordFlags(text: string, pending: readonly PendingDecision[], brief = ''): string[] {
  if (!text.trim() || !pending.length) return [];
  const supplied = plain(brief);
  return decisionClaims(text, pending).filter((c) => {
    const said = plain(c.quote);
    const name = c.approver.replace(/^the\s+/i, '').trim().toLowerCase();
    const at = name ? said.indexOf(name) : -1;
    if (NEGATED.test(at > 0 ? said.slice(0, at) : said)) return false;
    return !(said.length > 20 && supplied.includes(said.replace(/[.!?]$/, '')));
  }).map((c) => {
    const d = pending.find((p) => p.stage === c.stage && p.approver === c.approver);
    const state = d?.declined_on
      ? `${c.stage} was declined on v${d.declined_on}${d.declined_by ? ` (${d.declined_by})` : ''}`
      : d?.given_on
        ? `${c.stage} v${d.current} is pending approval (approved on v${d.given_on} only)`
        : `${c.stage} is pending approval`;
    return `Flag: this record says "${c.quote.replace(/"/g, '”')}", but ${state}.`;
  });
}

/** A sentence saying an approval is missing or still to come. */
const SAYS_MISSING = /\bnot\s+(?:yet\s+)?(?:been\s+)?(?:approved|given|signed\s+off)\b|\bno\s+approval\b|\bapproval\s+(?:is\s+)?(?:pending|missing|outstanding)\b|\bawaiting\s+(?:your\s+)?approval\b|\bpending\s+approval\b/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = (line: string, name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, 'iu').test(line);

/**
 * The reverse of `recordFlags` (L-518, the client's Silver Alder, 10 Dec): a sentence that says a record's approval is
 * missing while it stands on that record's current version. Not one naming an earlier version only ("v2 was not
 * approved" is true), nor one naming no standing record.
 */
export function missingApprovalFlags(text: string, standing: readonly StandingApproval[]): string[] {
  if (!text.trim() || !standing.length) return [];
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (!SAYS_MISSING.test(sentence)) continue;
    const numbers = [...sentence.matchAll(/\bv(\d+)\b/gi)].map((m) => Number(m[1]));
    for (const s of standing) {
      if (!s.names.some((n) => names(sentence, n))) continue;
      if (numbers.length && !numbers.includes(s.version)) continue;
      out.push(`Flag: this record says "${sentence.trim().replace(/"/g, '”')}", but ${s.label} v${s.version} is approved.`);
      break;
    }
  }
  return out;
}
