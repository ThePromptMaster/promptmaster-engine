import { SETS_ASIDE_WORDS, statesValue, valueMentions, type ValueMention } from './fact-values';
import { isSourceListLine, withoutSourcesList } from './sources';

/**
 * What a revision removed that it was not asked to remove (14 Oct).
 *
 * Sean, workshop: "change the start from 9 to 10 a.m., keeping all activity
 * durations and everything else unchanged". Every time moved correctly — and
 * the recheck that followed dropped "Confirm 12 attendees" from the checklist
 * and the invitation's greeting and sign-off. "We need it to check both that
 * the change was applied and that unaffected content survived."
 *
 * Compared in code, line by line, against the version the revision was made
 * from. A line counts as kept when the new text has it word for word, or with
 * only its numbers and times changed ("9:00 a.m." → "10:00 a.m."), or — for a
 * longer line — when nearly all its words are still there, reworded or split.
 * A short line that went (a greeting, a sign-off, a checklist item, a table
 * row) is put back where it stood; a longer passage that went is reported, not
 * put back, because a paragraph rewritten past recognition would otherwise
 * appear twice. Nothing is checked when the instruction asks for a rewrite or
 * a removal: then what goes is what was asked for.
 */

/** Instructions that ask for text to go, or for the whole to be rewritten. */
const REMOVES_OR_REWRITES =
  /\b(remov\w*|delet\w*|drop\w*|cut\w*|omit\w*|strik\w*|take (?:[\w'-]+ ){0,4}out|get rid of|leave (?:[\w'-]+ ){0,4}out|no longer (?:mention|include|say|state)\w*|lose|shorten\w*|shorter|trim\w*|condens\w*|concise|tighten\w*|rewrit\w*|rephras\w*|restructur\w*|simplif\w*|summari[sz]\w*|replace the (?:draft|text|whole)|replac\w* (?:the |this |that |all |any )?(?:[\w'’-]+ ){0,4}(?:text|draft|document|notice|memo|packet|content|version|section|page|letter|email|report|plan|material)s? (?:with|by)|(?:entire|whole) (?:current )?(?:text|draft|document|content|version)|do not keep|don't keep|start (?:again|over)|from scratch|less polished|more (?:casual|conversational|natural|formal)|tone|voice|reword\w*)\b/i;

/**
 * Whether an instruction lets the revision remove what it likes. "Replace the
 * Alder Quay rollout text with the Birch Lane book swap notice" is a rewrite too
 * (28 Nov hand pass, L-332: the old lines were put back into the new notice).
 */
export function asksForRemovals(instruction: string): boolean {
  return REMOVES_OR_REWRITES.test(instruction);
}

/** The most words a line may have and still be put back by itself. */
const SHORT_LINE_WORDS = 14;
/** A line that only labels what follows it. */
const LABEL_ONLY = /^[*_]*[^*_:]{1,80}:[*_]*:?[*_]*$/;

const TIME = /\b\d{1,2}(?::\d{2})?\s*(?:a\.?\s?m\.?|p\.?\s?m\.?)|\bnoon\b|\bmidnight\b/gi;
const NUMBER = /\$?\d[\d,]*(?:\.\d+)?%?/g;

function norm(line: string): string {
  return line
    .replace(/[*_`#>]/g, ' ')
    .replace(/^\s*(?:[-+]|\d+[.)])\s+/, '')
    .replace(/[“”"’']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * The line with its numbers and times as placeholders: a moved time is the same line. The
 * placeholder stands apart, so "4-kit" keeps its word, "kit" (28 Nov, Sean, Alder: "Covering the
 * 4-kit shortfall" was read as "#kit" and matched nothing; L-333).
 */
const masked = (line: string) => norm(line).replace(TIME, ' # ').replace(NUMBER, ' # ').replace(/[^\p{L}\p{N}#\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const words = (line: string) => masked(line).split(' ').filter((w) => w && w !== '#');

/** Things a document is made of, as a revision note names them. */
const DOC_PART = String.raw`(?:summary|tracker|log|table|pack|draft|document|report|proposal|memo|letter|announcement|section|closing sentence|opening sentence|heading|column|row|list|paragraph|chapter|introduction|conclusion)`;

const NOTE_PATTERNS: readonly RegExp[] = [
  // A labelled note.
  /^(?:what changed|change note|changes? (?:in|to|made in) this (?:version|revision|draft)|correction note|revision note|note on this (?:version|revision))\b/,
  // The model narrating its own revision. "I" only: "We kept the Friday
  // deadline" is the document speaking for its authors.
  /^i (?:followed|kept|set aside|added|removed|changed|updated|dropped|moved|corrected|restored|regrouped|folded|replaced|rewrote|reworded|fixed|left|renamed|restated)\b/,
  // A note to the user written into the work (4 Nov, Sean, Lakeside proposal):
  // "Notes for you, outside the proposal:", "- **What approval covers:**
  // approving this document does not authorise sending it", "No further
  // drafting pass is needed". Never put back by the kept-lines guard.
  /^(?:notes? (?:for|to) you|reply to you|notes? on this (?:version|draft|revision))\b/,
  /^(?:[\w ]{1,40}: )?approv(?:ing|al of) (?:this|the) [\w-]+ does(?:n't| not) authori[sz]e\b/,
  /^(?:[\w ]{1,40}: )?no further (?:drafting )?pass is needed\b/,
  // 'KES-T2 now reads "60% as last reported"'.
  /\bnow (?:reads|says) ["“]/,
  // "The summary now includes …", "The tracker's last column is now "…"",
  // "The log is regrouped …", "The closing sentence is dropped …".
  new RegExp(
    String.raw`^(?:the|this|each|every)\s+(?:[\w-]+'s\s+)?(?:[\w-]+\s+){0,2}${DOC_PART}s?\b[^.]*?\b(?:now (?:includes?|lists?|shows?|states?|has|have|carries|carry|groups?|names?|ends? (?:with|at))|(?:is|are) now ["“]|(?:is|are|was|were|has been|have been) (?:now )?(?:added|removed|dropped|regrouped|folded|moved|renamed|replaced|updated|corrected|changed|reworded|restated|merged|split|reordered|shortened)\b)`
  ),
];

/**
 * A line about the revision rather than part of the document: "The summary now
 * includes the $6,000 … calculation", "I followed the accepted facts …" (18 Oct,
 * pilot: the kept-lines guard put such a line back into the pack after a review
 * had asked for it to go). A table row is never one — a change log's rows are
 * the document — and a sentence about the subject ("It is now forecast to
 * finish November 12") names no part of the document.
 */
export function isChangeNote(line: string): boolean {
  const text = line
    .trim()
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+/, '')
    .replace(/[*_`>]/g, '')
    .replace(/[’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!text || text.startsWith('|') || /^#{1,6}\s/.test(text)) return false;
  return NOTE_PATTERNS.some((re) => re.test(text));
}

export interface Removal {
  /** The line as it stood in the earlier version. */
  line: string;
  /** Put back where it stood (short lines); otherwise only reported. */
  restorable: boolean;
}

/** The lines of `before` that `after` no longer has, kept or moved or not. */
export function removedLines(before: string, after: string): Removal[] {
  if (isJson(before) || isJson(after)) return [];
  const afterLines = after.split('\n').map((l) => l.trim()).filter(Boolean);
  const afterExact = new Set(afterLines.map(norm));
  const afterMasked = new Set(afterLines.map(masked));
  const afterWords = new Set(afterLines.flatMap(words));
  const afterSets = afterLines.map((l) => new Set(words(l)));
  // Labels carried by lines the revision wrote new: "(C6)" on a line that was
  // not there before is the C6 line reworded (19 Oct, prod: a revenue
  // correction turned "Conversion of the quarter-on-quarter growth (C6)" into
  // "Quarter-on-quarter decline (C6)", and the stale growth line was put back).
  const beforeExact = new Set(before.split('\n').map((l) => norm(l.trim())).filter(Boolean));
  const relabelled = new Set(afterLines.filter((l) => !beforeExact.has(norm(l))).flatMap(labels));
  const out: Removal[] = [];
  for (const raw of before.split('\n')) {
    const line = raw.trim();
    if (!line || /^\|?[\s:|-]+\|?$/.test(line) || /^#{1,6}\s/.test(line) || isChangeNote(line)) continue;
    // A row of a Sources list is PromptMaster's to show, never put back (31 Oct).
    if (isSourceListLine(line)) continue;
    if (afterExact.has(norm(line)) || afterMasked.has(masked(line))) continue;
    const w = words(line);
    if (!w.length) continue;
    // A longer line reworded or split across lines still has its words.
    if (w.length > 3 && w.filter((x) => afterWords.has(x)).length / w.length >= 0.75) continue;
    // A short line that was edited in place: one new line has all its words
    // (14 Oct, prod: "- Training (0 minutes) — Maya" became "- 9:15 a.m.–10:15
    // a.m. — Training … Maya facilitates", and the old line was put back beside it).
    if (w.length >= 2 && afterSets.some((set) => w.every((x) => set.has(x)))) continue;
    if (labels(line).some((l) => relabelled.has(l))) continue;
    // A label is nothing without what it introduced: "**Other required points:**"
    // came back alone, above the title of a finished book (5 Nov).
    out.push({ line: raw.replace(/\s+$/, ''), restorable: w.length <= SHORT_LINE_WORDS && !LABEL_ONLY.test(line) });
  }
  return out;
}

/** A line's own reference label, in brackets: "(C6)", "[R2]", "(Table 3)". */
const labels = (line: string) => [...line.matchAll(/[([]((?:[A-Z]{1,3}|table|figure|exhibit|step|item)\s?\d{1,3}[a-z]?)[)\]]/gi)].map((m) => m[1].toLowerCase().replace(/\s+/g, ''));

const isJson = (text: string) => /^\s*[{[]/.test(text) && /[}\]]\s*$/.test(text);

/**
 * `after` with the short lines it dropped put back where they stood in
 * `before`: after the nearest earlier line that survived, with the blank
 * lines around them as they were.
 */
export function restoreLines(before: string, after: string, lines: readonly string[]): string {
  if (!lines.length) return after;
  const want = new Set(lines.map((l) => l.trim()));
  const b = before.split('\n');
  const a = after.split('\n');
  const afterNorm = a.map((l) => norm(l));
  const afterMask = a.map((l) => masked(l));
  /**
   * Where a surviving line of `before` stands in `after`, or -1: its first copy
   * after `from`, the line last found, else its first copy anywhere. A line that
   * recurs ("$$" around each formula) is read in order: Sean's Alder Objective
   * v3 (27 Nov) had a slots line put back after the first "$$" in the document,
   * inside another formula (L-327).
   */
  const nextOf = (list: readonly string[], value: string, from: number) => {
    const later = list.indexOf(value, from + 1);
    return later >= 0 ? later : list.indexOf(value);
  };
  const placeOf = (line: string, from: number) => {
    if (!line.trim()) return -1;
    const exact = nextOf(afterNorm, norm(line), from);
    if (exact >= 0) return exact;
    const m = nextOf(afterMask, masked(line), from);
    if (m >= 0) return m;
    // A reworded paragraph: the line of `after` sharing most of its words.
    const w = words(line);
    if (w.length <= 3) return -1;
    let best = -1;
    let score = 0.5;
    a.forEach((l, i) => {
      const lw = new Set(words(l));
      const s = w.filter((x) => lw.has(x)).length / w.length;
      if (s > score) [best, score] = [i, s];
    });
    return best;
  };
  const opensOnTitle = /^#{1,6}\s/.test(after.trimStart());
  const titleAt = b.findIndex((l) => /^#{1,6}\s/.test(l));
  /** Runs of lines to put back, each after a line of `after` (or at the top: -1). */
  const inserts = new Map<number, string[]>();
  let anchor = -1;
  let i = 0;
  while (i < b.length) {
    if (!(b[i].trim() && want.has(b[i].trim()))) {
      const at = placeOf(b[i], anchor);
      if (at >= 0) anchor = at;
      i += 1;
      continue;
    }
    // Nothing before it survived and the new text opens on its title: above the
    // title is not where it stood, so it is not put there (5 Nov). A line that
    // did stand above the old title may go back.
    if (anchor < 0 && opensOnTitle && !(titleAt >= 0 && i < titleAt)) {
      while (i < b.length && (!b[i].trim() || want.has(b[i].trim()))) i += 1;
      continue;
    }
    // A run: the lines to put back, with any blank lines between them.
    const run: string[] = i > 0 && !b[i - 1].trim() ? [''] : [];
    while (i < b.length && (!b[i].trim() || want.has(b[i].trim()))) {
      run.push(b[i]);
      i += 1;
    }
    inserts.set(anchor, [...(inserts.get(anchor) ?? []), ...run]);
  }
  const out: string[] = [];
  const top = inserts.get(-1);
  if (top) out.push(...top);
  a.forEach((l, i) => {
    out.push(l);
    const add = inserts.get(i);
    if (add) out.push(...inTable(add, l, a[i + 1]));
  });
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n+$/, after.endsWith('\n') ? '\n' : '');
}

const isRow = (line: string | undefined) => typeof line === 'string' && line.trim().startsWith('|');

/**
 * Rows put back beside a table's rows go in as rows of that table: the blank line that followed
 * a row in the earlier version split the table in two (28 Nov, Sean, Alder v2–v4: "| Spare … |",
 * a blank line, then "| Shortfall … |" as a table of its own; L-333).
 */
function inTable(run: readonly string[], before: string, next: string | undefined): string[] {
  const filled = run.filter((l) => l.trim());
  if (!filled.length || !filled.every(isRow) || !(isRow(before) || isRow(next))) return [...run];
  return filled;
}

/** "minutes" and "0-minute" are the same word to a reader. */
const stem = (w: string) => w.toLowerCase().replace(/(?:ies)$/, 'y').replace(/(?<=[a-z]{3})s$/, '');
const stems = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 2).map(stem));

export interface Preserved {
  /** The revision with the short lines it dropped put back. */
  text: string;
  /** The lines put back. */
  restored: string[];
  /** Longer passages that went and were not put back, for the record. */
  reported: string[];
}

/**
 * A revision checked against the version it was made from: what it removed
 * without being asked is put back, or reported. `keep` can refuse a line —
 * one stating a value a fact has since replaced must not come back.
 */
export function keepUnasked(
  before: string,
  after: string,
  instruction: string,
  keep: (line: string) => boolean = () => true,
  /**
   * The work itself changed since `before` (an objective, audience or format
   * the user changed): the revision is a rewrite, and nothing of the old
   * version is put back. It stays in the version history (L-327).
   */
  rewrite = false,
  /**
   * A fact, the brief or the instruction itself changed a value since `before` (L-403): a dropped line
   * holding a date, time or figure the revision no longer has, or a claim about the whole ("fits in
   * one week", "no weekend is crossed"), was worked out from what changed and is not put back.
   */
  changed = false
): Preserved {
  if (rewrite || !before.trim() || !after.trim() || asksForRemovals(instruction)) return { text: after, restored: [], reported: [] };
  // A line the instruction itself names ("the 0-minute Training item") was
  // asked about: whatever became of it is the instruction's doing.
  const named = stems(instruction);
  const mentioned = (line: string) => {
    const w = [...new Set(words(line).map(stem))].filter((x) => x.length > 2);
    return w.filter((x) => named.has(x)).length >= Math.min(2, w.length);
  };
  const replaced = correctedValues(instruction);
  const stale = (line: string) => replaced.some((v) => statesValue(line, v.kind, v.value));
  const settled = settledByRevision(before, after);
  const derived = changed ? workedOutFromChange(after) : () => false;
  const removed = removedLines(before, after).filter((r) => keep(r.line) && !stale(r.line) && !mentioned(r.line) && !settled(r.line) && !derived(r.line));
  const wanted = removed.filter((r) => r.restorable).map((r) => r.line.trim());
  const text = restoreLines(before, after, wanted);
  // What found a place is said as put back; the rest is reported as gone.
  const back = new Set(text.split('\n').map((l) => l.trim()));
  const restored = wanted.filter((l) => back.has(l));
  const reported = [...removed.filter((r) => !r.restorable).map((r) => r.line.trim()), ...wanted.filter((l) => !back.has(l))];
  return { text, restored, reported };
}

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?';
const WEEKDAY = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)';
/** A date, a time or a figure in a line: what a changed fact moves. */
const VALUE_TOKEN = new RegExp(
  String.raw`\b${MONTH}\s+\d{1,2}\b|\b\d{1,2}\s+${MONTH}|\b\d{1,2}:\d{2}\b|\$\s?\d[\d,.]*|\b\d[\d,.]*\s?%|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\b\d{2,}(?:[.,]\d+)*\b`,
  'gi'
);
const tokenOf = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?/, '$1').trim();
const valueTokens = (text: string) => [...text.matchAll(VALUE_TOKEN)].map((m) => tokenOf(m[0]));
/** A claim about the whole of the work that depends on every value in it. */
const WHOLE_CLAIM = /\bno\s+(?:weekend|working day|holiday)s?\b|\b(?:one|same|single)\s+(?:working\s+)?week\b|\bfits?\s+(?:in|within|into)\b|\b(?:does not|doesn't|never|do not|don't)\s+cross\b|\b(?:all|every)\b[^.]*\b(?:fall|falls|fit|fits|finish|finishes|ends?|within)\b[^.]*\b(?:weeks?|weekend|days?|deadline|budget|capacity)\b|\bon\s+(?:time|schedule|budget)\b|\bwithin\s+(?:the\s+)?(?:budget|deadline|capacity)\b/i;

/**
 * Whether a dropped line was worked out from what changed (L-403, a client's Cedar Span, 1–2 Dec):
 * after the delivery moved, Go put back "All steps fall in one working week, so no weekend days are
 * crossed." next to the revision's "Installation crosses the weekend", and rows dated by the old
 * delivery. Such a line holds a date, time or figure the revision no longer has, or claims something
 * of the whole schedule.
 */
function workedOutFromChange(after: string): (line: string) => boolean {
  const kept = new Set(valueTokens(after));
  return (line: string) => valueTokens(line).some((t) => !kept.has(t)) || WHOLE_CLAIM.test(line);
}

/**
 * What a table row is about, without its values: the words of its cells with dates, weekdays and
 * figures taken out ("| 2 | Inspection | December 8, 2026 | Tuesday |" is "inspection"). '' for a
 * row of values only.
 */
export function rowSubject(line: string): string {
  if (!isRow(line)) return '';
  return line
    .split('|')
    .map((cell) => cell
      .toLowerCase()
      .replace(new RegExp(`\\b${WEEKDAY}\\b`, 'g'), ' ')
      .replace(new RegExp(`\\b${MONTH}\\s*(?=\\d)`, 'g'), ' ')
      .replace(/[$€£]?\d[\d,.:/%-]*/g, ' ')
      .replace(/[^a-z\s'-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim())
    .filter((cell) => /[a-z]{3,}/.test(cell))
    .join(' | ');
}

/** Words that say something earlier is settled, set aside or open again: what a revision writes about a line it dropped. */
const SETTLES = new RegExp(
  String.raw`\b(?:${SETS_ASIDE_WORDS}|resolved|reopened|re-opened|no longer (?:needed|required|open|relevant|applies|apply|needs?)|not needed|closed|cancell?ed|obsolete|removed)\b`,
  'i'
);
/** Words too common to tie a sentence to a line. */
const COMMON = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'these', 'those', 'are', 'was', 'were', 'has', 'have', 'had', 'not', 'but', 'its', 'one', 'two',
  'all', 'any', 'each', 'per', 'now', 'new', 'old', 'by', 'of', 'to', 'in', 'on', 'at', 'is', 'be', 'or', 'as', 'it', 'there', 'their', 'which', 'what',
  'will', 'would', 'should', 'can', 'may', 'must', 'only', 'also', 'still', 'more', 'less', 'than', 'into', 'over', 'under', 'none', 'yes', 'no',
  'version', 'decision', 'option', 'choose', 'choice', 'note', 'item', 'line', 'row', 'table', 'section', 'status', 'total', 'date', 'stated', 'supplied',
]);
const contentStems = (text: string) => new Set([...stems(masked(text))].filter((w) => !COMMON.has(w) && !SETTLES.test(w)));
/** "**Superseded:** none." → superseded / none: a short label and what it says. */
const LABELLED = /^\s*(?:[-*+]|\d+[.)])?\s*[*_]*([^*_:|]{2,40}?)[*_]*:[*_]*\s*(.*)$/;
const EMPTY_VALUE = /^[*_\s]*(?:none|n\/a|na|nothing|nil|not applicable|not yet|pending|tbd|tbc|[-–—])?[*_.\s]*$/i;
const labelOf = (line: string) => {
  const m = LABELLED.exec(line);
  return m && m[1].trim().split(/\s+/).length <= 4 ? { label: m[1].trim().toLowerCase(), value: m[2] } : null;
};

/**
 * Whether a line the revision dropped is one the revision itself settled (28 Nov, Sean, Alder;
 * L-333). The guard read only words: "Covering the 4-kit shortfall. Choose one option:" shared
 * nothing with "two Fern kits were bought … West now expects nine visitors", and was put back into
 * a handoff whose new lines said "the 4-kit shortfall in version 2 is resolved by D6 … 1 kit
 * spare". A dropped line is settled when:
 * - a sentence the revision added says its subject is resolved, superseded, removed, reopened or
 *   no longer needed, sharing two of its words, or every word of a short row, one of them five
 *   letters or more;
 * - it is a labelled line ("**Superseded:** none.") and the revision wrote that label anew, with a
 *   value where it said nothing, or where the label stood once;
 * - it is a table row, and the row now standing in its place, after the row before it, is new.
 */
function settledByRevision(before: string, after: string): (line: string) => boolean {
  const beforeNorm = new Set(before.split('\n').map((l) => norm(l)).filter(Boolean));
  const added = after.split('\n').map((l) => l.trim()).filter((l) => l && !beforeNorm.has(norm(l)));
  const settling = added
    .flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z*])/))
    .filter((sentence) => SETTLES.test(sentence))
    .map(contentStems);
  const addedLabels = added.map(labelOf).filter((x): x is NonNullable<typeof x> => Boolean(x) && !EMPTY_VALUE.test(x!.value));
  const beforeLabels = before.split('\n').map(labelOf).filter(Boolean).map((x) => x!.label);
  const b = before.split('\n');
  const a = after.split('\n');
  const aNorm = a.map((l) => norm(l));
  const aMask = a.map((l) => masked(l));
  const locate = (line: string) => {
    const exact = aNorm.indexOf(norm(line));
    return exact >= 0 ? exact : aMask.indexOf(masked(line));
  };
  const rowReplaced = (line: string) => {
    const at = b.findIndex((l) => l.trim() === line.trim());
    if (at <= 0) return false;
    let p = at - 1;
    while (p >= 0 && !b[p].trim()) p -= 1;
    if (p < 0 || !isRow(b[p])) return false;
    // The first row of a table follows its separator: find the header instead.
    const separator = /^\|?[\s:|-]+\|?$/.test(b[p].trim());
    const anchor = separator ? p - 1 : p;
    if (anchor < 0 || !isRow(b[anchor])) return false;
    let i = locate(b[anchor]);
    if (i < 0) return false;
    i += 1;
    if (separator && i < a.length && /^\|?[\s:|-]+\|?$/.test(a[i].trim())) i += 1;
    while (i < a.length && !a[i].trim()) i += 1;
    return i < a.length && isRow(a[i]) && !beforeNorm.has(aNorm[i]);
  };
  // A row the revision wrote anew about the same thing (L-403, Cedar Span: "| 2 | Inspection |
  // December 8 |" went back beside the new "| 2 | Inspection | December 11 |", in both the Go and
  // the side-chat paths). By what the row is about, wherever it now stands.
  const newSubjects = new Set(added.filter(isRow).map(rowSubject).filter(Boolean));
  return (line: string) => {
    if (isRow(line) && (rowReplaced(line) || newSubjects.has(rowSubject(line)))) return true;
    const own = contentStems(line);
    const shared = (set: Set<string>) => [...own].filter((w) => set.has(w));
    if (settling.some((set) => {
      const both = shared(set);
      // Two words in common, or every word of a short line ("| Shortfall (34 − 30) | 4 |"), one of them distinctive.
      return (both.length >= 2 || (both.length >= 1 && both.length === own.size)) && both.some((w) => w.length >= 5);
    })) return true;
    const l = labelOf(line);
    if (l && addedLabels.some((x) => x.label === l.label) && (EMPTY_VALUE.test(l.value) || beforeLabels.filter((x) => x === l.label).length === 1)) return true;
    return false;
  };
}

/**
 * What a recheck was asked to do, for `keepUnasked`: the reason the stage was
 * reopened and every accepted fact or requirement recorded since its current
 * version. 2 Nov prod pass (tattoo memo): after "drop option A entirely" the
 * recheck's reason said only that the stage "includes an explicit ruling on
 * Option A", so the paragraph the model rightly removed was put back, at the
 * top. The requirement "Option A … is dropped entirely" is what was asked.
 */
export function askedOfRecheck(
  why: string,
  facts: readonly { statement: string; created_at: string; retired_at: string | null }[] | undefined,
  versionCreatedAt: string | undefined
): string {
  const since = versionCreatedAt ? Date.parse(versionCreatedAt) : NaN;
  // A standing removal ("Option A … is dropped entirely") always counts,
  // whenever it was recorded: on prod the version being rechecked already
  // carried the restored lines, so a fact older than it was still the one
  // asking for them to go (2 Nov, second scope change).
  const asked = (facts ?? []).filter(
    (f) => !f.retired_at && ((!Number.isNaN(since) && Date.parse(f.created_at) > since) || asksForRemovals(f.statement))
  ).map((f) => f.statement.trim()).filter(Boolean);
  return asked.length ? `${why} ${asked.join(' ')}` : why;
}

/** A change to these makes the work a different piece of work: a revision after one is a rewrite. */
const WORK_FIELDS: readonly string[] = ['objective', 'audience', 'output_format'];
/** The brief fields whose new text says what is asked of the work. */
const ASKED_FIELDS: readonly string[] = ['objective', 'audience', 'constraints', 'output_format'];

/**
 * What the user changed in the brief after a version was made (28 Nov, Sean,
 * Redwood; L-327). "I changed the objective, audience, constraints, and format
 * to a customer-facing FAQ … The revision record says Go kept lines the rewrite
 * had dropped, including the memo header, Pavel's staffing tasks, and the $1,200
 * contingency." The guard was told only the reopen reason ("Review the plan was
 * changed"), never the new brief, which said "Omit internal staffing, Pavel, the
 * $1,200 contingency". Now the new text of each brief field changed since is
 * part of what was asked, and a change to what the work is (objective, audience
 * or format, judged an intent change) makes the revision a rewrite.
 */
export function briefChangedSince(
  events: readonly { type: string; created_at: string; payload?: Record<string, unknown> | null }[],
  versionCreatedAt: string | undefined
): { asked: string[]; rewrite: boolean } {
  const since = versionCreatedAt ? Date.parse(versionCreatedAt) : NaN;
  if (Number.isNaN(since)) return { asked: [], rewrite: false };
  // The user's own edits of the brief: not a folder's rules, a linked project,
  // or Go's record that a step was made before a change (L-322).
  const changes = events.filter(
    (e) => e.type === 'brief_changed' && Date.parse(e.created_at) > since && !e.payload?.presentation_only && !e.payload?.origin && !e.payload?.made_before_change && ASKED_FIELDS.includes(String(e.payload?.field ?? ''))
  );
  return {
    asked: changes.map((e) => (typeof e.payload?.after === 'string' ? e.payload.after.trim() : '')).filter(Boolean),
    rewrite: changes.some((e) => e.payload?.kind === 'intent' && WORK_FIELDS.includes(String(e.payload?.field))),
  };
}

/**
 * What a revision of a stage was asked to do, for `keepUnasked`: `why` (the
 * instruction or the reopen reason), the facts recorded since its current
 * version (`askedOfRecheck`), and the brief as changed since (`briefChangedSince`).
 */
export function askedOfStage(
  why: string,
  facts: Parameters<typeof askedOfRecheck>[1],
  versionCreatedAt: string | undefined,
  events: Parameters<typeof briefChangedSince>[0]
): { asked: string; rewrite: boolean; changed: boolean } {
  const base = askedOfRecheck(why, facts, versionCreatedAt);
  const brief = briefChangedSince(events, versionCreatedAt);
  return {
    asked: brief.asked.length ? `${base} ${brief.asked.join(' ')}` : base,
    rewrite: brief.rewrite,
    // A fact or the brief changed since the version: what it moved is not put back (L-403).
    changed: base !== why || brief.asked.length > 0,
  };
}

/** An instruction that itself sets a date, time or figure ("Move delivery to Thursday, December 10"). */
export function instructionSetsValue(instruction: string): boolean {
  return valueTokens(instruction).length > 0;
}

/**
 * The values an instruction says are wrong: "revenue was $27 million, not $30
 * million", "instead of 100 hours". A line the revision dropped that states
 * one is the old figure, and is never put back (19 Oct, Ridgeway).
 */
export function correctedValues(instruction: string): ValueMention[] {
  // "they still use five slots, East minimum 4 … instead of three slots …": what
  // the text still uses is the old value, and what follows "instead of" is the
  // new one (27 Nov, Sean, Alder: "Slots: 5 of 5 used, none spare" was put back
  // after the check said the version "still use[s] five slots … instead of three
  // slots"; L-327). Read before the general rule, which would take it the other way.
  const stillUses: ValueMention[] = [];
  // The whole clause, "instead of …" too, is taken out before the general rule reads the rest.
  const rest = instruction.replace(STILL_INSTEAD, (whole: string, old: string) => {
    stillUses.push(...valueMentions(withDigits(old)));
    return ' '.repeat(whole.length);
  });
  return [...stillUses, ...generalCorrected(rest)];
}

/** "still use(s) X … instead of Y", up to the end of Y's sentence. */
const STILL_INSTEAD = /\bstill\s+(?:(?:be|being)\s+)?(?:uses?|using|says?|saying|gives?|giving|shows?|showing|states?|stating|lists?|listing|has|have|having|keeps?|keeping|treats?|treating|counts?|counting|reads?|reading)\s+((?:[^.]|\.(?!\s))+?)\binstead of\b(?:[^.]|\.(?!\s))*/gi;

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};

/** "five slots" as "5 slots": a count written in words is the same count. */
function withDigits(text: string): string {
  return text.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/gi, (w) => String(NUMBER_WORDS[w.toLowerCase()]));
}

function generalCorrected(instruction: string): ValueMention[] {
  const spans = [...instruction.matchAll(/\b(?:not(?!\s+(?:more|less|fewer|over|under|exceed\w*|above|below|later|earlier)\b)|instead of|rather than|replacing|supersed\w+|corrected from)\s+(?:the\s+)?(?:(?:earlier|previous|old|proposed|original)\s+)?([^,;:]+?)(?=[,;:]|\.(?:\s|$)|$)/gi)];
  return spans.flatMap((m) => valueMentions(m[1]));
}

/** "“Hello,”, “Best,” and “Confirm 12 attendees.”" — lines named for a person to read. */
export function describeLines(lines: readonly string[], max = 4): string {
  const shown = lines.slice(0, max).map((l) => `“${norm(l).length > 70 ? `${l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim().slice(0, 67)}…` : l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim()}”`);
  const more = lines.length > max ? ` and ${lines.length - max} more` : '';
  if (shown.length <= 1) return shown.join('') + more;
  return `${shown.slice(0, -1).join(', ')}${more ? ', ' : ' and '}${shown.at(-1)}${more}`;
}

/**
 * What a shortening dropped that the brief's structure needs (17 Oct, Sean,
 * FIELDGUIDE): two repairs cut a 2,407-word package to 616 words to meet a
 * limit, and the curriculum lost its timed activities. A repair made to meet a
 * limit may cut words — that is what was asked — but not a heading, and not
 * every timing under one that had them. Named for the step's record, in the
 * order they stood.
 */
export function structureDropped(before: string, after: string): string[] {
  const out: string[] = [];
  // A Sources list the model wrote is not the brief's structure (31 Oct).
  const old = headedSections(withoutSourcesList(before));
  const now = headedSections(withoutSourcesList(after));
  for (const [key, s] of old) {
    const kept = now.get(key);
    if (!kept) {
      out.push(`the "${s.heading}" heading`);
      continue;
    }
    if ((s.body.match(DURATION) ?? []).length >= 2 && !(kept.body.match(DURATION) ?? []).length) out.push(`the timings under "${s.heading}"`);
  }
  return out;
}

/** "10 minutes", "15 min", "1 hr", "0:00–0:10". */
const DURATION = /\b\d{1,3}\s*(?:[-–]\s*\d{1,3}\s*)?(?:min(?:ute)?s?|hrs?|hours?)\b|\b\d{1,2}:\d{2}\s*[-–]\s*\d{1,2}:\d{2}\b/gi;

/** Each markdown heading's text below it, up to the next heading, keyed by its words without numbering. */
function headedSections(text: string): Map<string, { heading: string; body: string }> {
  const out = new Map<string, { heading: string; body: string }>();
  let current: { heading: string; body: string } | null = null;
  for (const line of text.split('\n')) {
    const h = line.trim().match(/^#{1,6}\s+(.*)$/);
    if (h) {
      const heading = h[1].trim();
      const key = norm(heading).replace(/^(?:\d+[.)]|part\s+\d+[.:)]?|section\s+\d+[.:)]?)\s*/i, '').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
      if (!key || out.has(key)) {
        current = null;
        continue;
      }
      current = { heading, body: '' };
      out.set(key, current);
    } else if (current) current.body += `${line}\n`;
  }
  return out;
}
