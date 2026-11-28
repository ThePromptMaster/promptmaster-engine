/**
 * The decision status a record states, written from the decision when it is made (28 Nov, L-346
 * follow-up). Pure.
 *
 * Writers say "Committee decision pending." where a record states a decision not yet made (L-346).
 * A peer's production pass (Northline rebuild, 28 Nov): the user approved Committee v3, the approved
 * text still said "Committee decision pending", and Go asked whether to reword it, which would have
 * made a v4 needing approval again. The words are now written in code from the decision itself, in a
 * status-only version the approval (or the decline) carries to: "Committee approved v3 (28 Nov)."
 */

/** "the committee" → "Committee"; "" stays "". */
export function approverName(approver: string): string {
  const n = approver.trim().replace(/^the\s+/i, '').replace(/\s+/g, ' ');
  return n ? `${n.slice(0, 1).toUpperCase()}${n.slice(1)}` : '';
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words the writers are told to use for a decision still to be made. */
export function pendingWords(approver: string): string {
  const name = approverName(approver);
  return name ? `${name} decision pending.` : 'Decision pending.';
}

/**
 * The record with its pending decision written as made, or `changed: false` when it states none.
 * Only the exact words the writers were given are replaced; anything else is the writer's and left.
 */
export function decisionWritten(
  content: string,
  approver: string,
  outcome: 'approved' | 'declined',
  version: number,
  date: string
): { content: string; changed: boolean } {
  const name = approverName(approver);
  const said = new RegExp(`(?<![\\p{L}\\p{N}])${name ? esc(name) : 'Decision'}\\s+decision\\s+pending\\b\\.?`, 'giu');
  const plain = name ? `${name} ${outcome} v${version}${date ? ` (${date})` : ''}.` : `${outcome === 'approved' ? 'Approved' : 'Declined'} on v${version}${date ? ` (${date})` : ''}.`;
  let changed = false;
  const next = content.replace(said, () => {
    changed = true;
    return plain;
  });
  return { content: next, changed };
}

/** The operation a status-only version is saved with: not new text to decide on. */
export const DECISION_STATUS_OPERATION = 'decision_status';
