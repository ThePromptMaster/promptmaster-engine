/**
 * Whether a rewrite kept what it was not asked to change (L-371). Pure.
 *
 * Sean, 28 Nov, Regge S2: "I requested an extremely small change: repair one broken LaTeX heading
 * and remove one stray ```latex line, leaving every other word unchanged. PromptMaster created v4
 * and reported that the change had been applied. However, v4 was silently truncated partway through
 * the bibliography. It deleted the remaining references, \end{document}, and the arXiv submission
 * note." Manuscript v3 had 38,495 characters; v4, 37,016, cut mid-sentence.
 *
 * L-36 removed a length rule on 6 Oct, because findings that ask for a long draft to be cut down ask
 * for exactly that. This is not a length rule. It refuses a rewrite that lost:
 * - the earlier text's closing structure (`\end{document}`, `\end{thebibliography}`, a closing code
 *   fence), unless the instruction names it;
 * - bibliography entries (`\bibitem`), unless the instruction is about references;
 * - its ending: none of its last paragraphs survives and the text is shorter, unless the instruction
 *   is about the ending;
 * - for an instruction that asks for a small, targeted change ("only", "one small", "leave every
 *   other word unchanged"), more than two whole paragraphs it did not name.
 */

/** Closing structure, as written. */
const MARKERS: readonly { marker: RegExp; name: string; named: RegExp }[] = [
  { marker: /\\end\{document\}/, name: '\\end{document}', named: /\\end\{document\}|end of the document/i },
  { marker: /\\end\{thebibliography\}/, name: '\\end{thebibliography}', named: /thebibliography|bibliograph/i },
  { marker: /\\end\{appendix\}|\\appendix\b/, name: 'the appendix', named: /appendix/i },
];

/** An instruction about the references. */
const ABOUT_REFERENCES = /\b(?:bibliograph\w*|references?|bibitems?|citations?|cite)\b/i;
/** An instruction about the ending. */
const ABOUT_ENDING = /\b(?:end(?:ing)?|conclu\w*|last\s+(?:section|paragraph|part|line)|closing|final\s+(?:section|paragraph|note)|appendix|sign[- ]?off|footer|tail)\b/i;
/** An instruction that asks for a small change and nothing else. */
const TARGETED =
  /\b(?:only|just)\s+(?:fix|change|repair|correct|remove|rejoin|replace|update|edit|add)\b|\bone\s+(?:small\s+)?(?:change|fix|repair|edit|correction|line|word|heading)\b|\bsmall(?:est)?\s+(?:change|fix|repair|edit)\b|\bleave\s+(?:every|all|everything)\s+(?:other|else)\b|\bevery\s+other\s+word\b|\bnothing\s+else\b|\b(?:rest|remainder)\s+(?:of\s+(?:it|the\s+\w+)\s+)?(?:unchanged|as\s+it\s+is|exactly)\b|\bexactly\s+as\s+it\s+is\b/i;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p.length >= 40);
}

/** The text's last line ends a sentence, a block or a structure: not cut off mid-way. */
function endsCleanly(text: string): boolean {
  const last = text.trimEnd().split('\n').at(-1)?.trim() ?? '';
  if (!last) return true;
  // A heading, a table row, a list item, a rule or a closing fence or command ends where it ends.
  if (/^(?:#{1,6}\s|\||[-*+]\s|\d+[.)]\s|-{3,}|`{3}|\\[a-zA-Z]+(?:\{[^}]*\})?$)/.test(last)) return true;
  return /[.!?:;)\]}"'”’»*_`|]$/.test(last);
}

/** The start of a paragraph, as a key to find it again. */
const keyOf = (p: string) => norm(p).slice(0, 60);

/** A paragraph's word pairs: a changed date or figure touches a few; another paragraph shares few. */
const pairsOf = (p: string) => {
  const w = norm(p).match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(w.slice(1).map((x, i) => `${w[i]} ${x}`));
};

/**
 * A paragraph is lost when nothing in the new text keeps it: not its opening, and no paragraph holding
 * most of its word pairs. One whose dates or figures were changed is still there (30 Nov production pass,
 * Cedar Span: a Final pack repair moving every date from March 1 to March 4 was refused twice as
 * having "lost 8 paragraphs").
 */
function lostParagraphs(was: string, after: string): string[] {
  const now = norm(after);
  const kept = paragraphs(after).map(pairsOf);
  return paragraphs(was).filter((p) => {
    if (now.includes(keyOf(p))) return false;
    const mine = pairsOf(p);
    if (!mine.size) return false;
    return !kept.some((k) => {
      let shared = 0;
      for (const w of mine) if (k.has(w)) shared += 1;
      return shared / mine.size >= 0.6;
    });
  });
}

export interface IntegrityLoss {
  /** One line, in words: what the rewrite lost. */
  reason: string;
}

export function integrityLoss(
  before: string | null | undefined,
  after: string,
  instruction = '',
  /**
   * The instruction is the user's own (the side chat's Instruct): only then does a targeted wording hold the
   * rewrite to the paragraphs it names. Go's repair instructions say "change only what …" too, and a time
   * correction rewrites most of a short line (1 Dec production pass, Alder Dock: the Pack repair was refused
   * twice as having "lost 7 paragraphs").
   */
  options: { usersOwnWords?: boolean } = {}
): IntegrityLoss | null {
  const was = before ?? '';
  if (!was.trim() || !after.trim()) return null;
  const said = instruction;
  const lost: string[] = [];

  for (const m of MARKERS) {
    if (m.marker.test(was) && !m.marker.test(after) && !m.named.test(said)) lost.push(m.name);
  }

  const items = (t: string) => (t.match(/\\bibitem\b/g) ?? []).length;
  const fewer = items(was) - items(after);
  if (fewer > 0 && !ABOUT_REFERENCES.test(said)) lost.push(`${fewer} bibliography entr${fewer === 1 ? 'y' : 'ies'}`);

  // A text that stops mid-sentence where the earlier one ended cleanly was cut off: a deliberate
  // cut-down ends on a full stop (L-36's findings asked for exactly that).
  if (after.length < was.length && endsCleanly(was) && !endsCleanly(after) && !ABOUT_ENDING.test(said)) {
    lost.push('its ending (the text stops mid-sentence)');
  }

  if (options.usersOwnWords && TARGETED.test(said)) {
    const gone = lostParagraphs(was, after);
    if (gone.length > 2) lost.push(`${gone.length} paragraphs the instruction did not name`);
  }

  if (!lost.length) return null;
  return { reason: `The rewrite lost ${lost.join(', ')} compared with the version it was made from, so it was not saved` };
}

/** At this length a targeted change is made as exact edits, not a rewrite of the whole (L-372). */
export const PATCH_FROM_CHARS = 12_000;

/**
 * The text with each edit applied where its `find` occurs exactly once, or null when any edit cannot
 * be placed exactly (L-372): then the caller rewrites instead, under `integrityLoss`.
 */
export function applyEdits(text: string, edits: readonly { find: string; replace: string }[]): string | null {
  if (!edits.length) return null;
  let out = text;
  for (const e of edits) {
    if (!e.find) return null;
    const at = out.indexOf(e.find);
    if (at < 0 || out.indexOf(e.find, at + 1) >= 0) return null;
    out = `${out.slice(0, at)}${e.replace}${out.slice(at + e.find.length)}`;
  }
  return out === text ? null : out;
}
