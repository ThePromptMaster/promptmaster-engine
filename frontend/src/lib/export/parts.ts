/**
 * The parts of a deliverable written for different readers, so one can be exported alone (4 Dec, L-434).
 * Pure.
 *
 * A client's Briar Crossing test: one document held a customer email and a staff-only handoff, labelled
 * "CUSTOMER-FACING EMAIL (Draft)" and "STAFF-ONLY HANDOFF (Internal, do not forward to the customer.
 * Draft)", and every export (Word, print, Markdown) carried both. What the customer is sent had to be cut
 * out by hand, which is exactly where the staff-only incident reference gets pasted along with it.
 *
 * A part is a piece between rules on a line of their own ("---") that opens with a label (a heading, or
 * a line in bold), or else a piece under each heading of the document's top level. A part is internal
 * when its label says so: staff-only, internal, do not forward, not for the customer, confidential.
 * Nothing here judges the body: a label the user or the writer gave decides.
 */

export interface ExportPart {
  index: number;
  label: string;
  /** The part without its label line: what its reader gets. */
  body: string;
  internal: boolean;
}

const INTERNAL =
  /\b(?:staff[- ]only|internal|do not (?:forward|share|send)|not (?:for|to be sent to|to be shared with) (?:the )?(?:customer|client|recipient|public|external)|confidential|for staff)\b/i;

/** A label line: a heading, or a line wholly in bold. */
const LABEL_LINE = /^[ \t]*(?:#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*|\*\*([^*\n]+?)\*\*[ \t]*:?|__([^_\n]+?)__[ \t]*:?)$/;

function labelled(piece: string): { label: string; body: string } | null {
  const lines = piece.split('\n');
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return null;
  const m = lines[first].match(LABEL_LINE);
  if (!m) return null;
  const label = (m[1] ?? m[2] ?? m[3] ?? '').trim();
  if (!label) return null;
  return { label, body: lines.slice(first + 1).join('\n').trim() };
}

/** Pieces between rules on a line of their own, each opening with a label. */
function byRules(text: string): { label: string; body: string }[] {
  const pieces = text.split(/\n[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*(?:\n|$)/).map((p) => p.trim()).filter(Boolean);
  if (pieces.length < 2) return [];
  const parts = pieces.map(labelled);
  return parts.every(Boolean) ? (parts as { label: string; body: string }[]) : [];
}

/** Pieces under each heading of the shallowest level the text uses at least twice. */
function byHeadings(text: string): { label: string; body: string }[] {
  const lines = text.split('\n');
  for (let level = 1; level <= 3; level += 1) {
    const at = lines.flatMap((l, i) => (new RegExp(`^#{${level}}[ \\t]+\\S`).test(l) ? [i] : []));
    if (at.length < 2) continue;
    // Above the first heading only the document's own title may stand; a document that opens with prose is not split.
    if (lines.slice(0, at[0]).some((l) => l.trim() && !(level > 1 && new RegExp(`^#{1,${level - 1}}[ \\t]+\\S`).test(l)))) return [];
    return at.map((start, k) => labelled(lines.slice(start, at[k + 1] ?? lines.length).join('\n'))).filter((p): p is { label: string; body: string } => Boolean(p));
  }
  return [];
}

export function exportParts(text: string | null | undefined): ExportPart[] {
  const t = (text ?? '').replace(/\r\n/g, '\n').trim();
  if (!t) return [];
  const found = byRules(t);
  const parts = found.length ? found : byHeadings(t);
  if (parts.length < 2) return [];
  return parts.map((p, index) => ({ index, label: p.label.replace(/\*\*/g, '').trim(), body: p.body, internal: INTERNAL.test(p.label) }));
}

/**
 * What the export menu offers: the parts meant to leave, when the document also holds a part that is
 * not. A document with no internal part is exported whole, as before.
 */
export function outwardParts(parts: readonly ExportPart[]): ExportPart[] {
  if (!parts.some((p) => p.internal)) return [];
  return parts.filter((p) => !p.internal && p.body.trim()).slice(0, 6);
}

/** The line a whole export carries when it holds a part not meant to leave (L-434). */
export const INTERNAL_RECORD = '_Internal record: includes staff-only parts. Export a single part for anyone outside._';

/** The whole document, said to be internal when one of its parts is: under its title, or first. */
export function withInternalNote(markdown: string, parts: readonly ExportPart[]): string {
  if (!markdown.trim() || !parts.some((p) => p.internal) || markdown.includes(INTERNAL_RECORD)) return markdown;
  const title = markdown.match(/^# [^\n]*\n+/);
  return title ? `${title[0]}${INTERNAL_RECORD}\n\n${markdown.slice(title[0].length)}` : `${INTERNAL_RECORD}\n\n${markdown}`;
}
