/**
 * The accepted facts a revision changes (Sean, 10 Oct, emails 4–5).
 *
 * Sean changed a lunch invitation from Thursday at 12:30, under 120 words, to
 * Wednesday at 1:00 p.m., under 70 words, with "Change it". The version was
 * saved, but the facts still said Thursday, 12:30 and 120 words, and every
 * prompt is told that a fact outranks a stage's text, so the next Go pass
 * "corrected" the draft back. A revision the user applies is their later word:
 * where it changes a value a fact states, the fact is offered for update in
 * the same step, so the record and the document cannot disagree unnoticed.
 *
 * Matched in code, never by a model: a value of the same kind (a weekday, a
 * time, a date, an amount, a length limit) that the old version stated, the
 * revision no longer states, and the instruction or the new text replaces.
 * Pure.
 */

import type { ProjectFact } from '@/types/project';
import { answered, describeValue, timeRanges, valueMentions, type FactValues, type ValueMention } from './fact-values';
import { currentFacts, isDecisionRecord } from './facts';
import { aboutAnotherItem } from './item-labels';
import { approversNamed, rolesNamed } from './approver-support';
import { getLocale, tr } from '@/lib/i18n/store';

/** Kinds a revision can change; a bare number is too easily something else. */
const RECONCILED: readonly (keyof FactValues)[] = ['dates', 'money', 'weekdays', 'times', 'limits'];

export interface FactValueChange {
  /**
   * A value matched in code; 'meaning': a change the model found and quoted
   * (L-72); 'new': a standing change the instruction states, to record as a
   * new fact (12 Oct).
   */
  kind: keyof FactValues | 'meaning' | 'new';
  was: string;
  now: string;
}

export interface FactChange {
  fact: Pick<ProjectFact, 'id' | 'statement' | 'subject' | 'kind'>;
  changes: FactValueChange[];
  /** The fact as it would read with the revision's values. */
  proposed: string;
  /** A new fact that records someone's request or proposal: nobody has approved it (17 Oct). */
  request?: boolean;
  /**
   * A new fact that records an authority granting something, and who: "CEO"
   * (18 Oct, Sean, Ridgeway: "The CEO authorizes … 75 staff hours" was listed
   * as a request). An empty string when the approval names nobody.
   */
  approvedBy?: string;
  /**
   * An approval the model read in the instruction that names no approver in the user's own words
   * (L-366, 28 Nov, Sean's Sable Transit: a chat note "approved for publishing" was put under
   * Approvals recorded and ticked). Offered as a plain note, unticked; never recorded as an approval.
   */
  noted?: boolean;
  /**
   * Not a fact: the project's stored objective or constraints, rewritten as
   * the user's instruction asks (1 Nov, Sean, tattoo memo: the scope and the
   * reserve changed, the setup kept the old ones). `fact.statement` holds the
   * field as it is now; ticked, the field is replaced and the old text kept
   * in the brief's history.
   */
  setup?: 'objective' | 'constraints' | 'output_format';
}

function byKind(text: string): Map<keyof FactValues, ValueMention[]> {
  const out = new Map<keyof FactValues, ValueMention[]>();
  for (const m of valueMentions(text)) {
    if (!RECONCILED.includes(m.kind)) continue;
    out.set(m.kind, [...(out.get(m.kind) ?? []), m]);
  }
  return out;
}

/** Words too common to tell two places apart. */
const PLAIN = new Set(['the', 'a', 'an', 'of', 'to', 'and', 'or', 'for', 'is', 'are', 'was', 'on', 'in', 'at', 'by', 'as', 'it', 'its', 'now', 'with', 'from', 'this', 'that', 'be']);

/** The nearest words either side of where `raw` is written: what the value is about ("launch", "budget"). */
function aroundWords(text: string, raw: string): Set<string> {
  const at = text.indexOf(raw);
  if (at < 0) return new Set();
  const words = (t: string) => (t.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !PLAIN.has(w) && !MONTH_WORDS.has(w));
  return new Set([...words(text.slice(Math.max(0, at - 80), at)).slice(-NEAR), ...words(text.slice(at + raw.length, at + raw.length + 80)).slice(0, NEAR)]);
}
const NEAR = 3;
const MONTH_WORDS = new Set(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']);

/**
 * Of the values that could have replaced `old`, the one written in its place:
 * the most words in common around it. 17 Oct, production pass: a revision
 * moved the launch from November 20 to November 24 and the report date from
 * November 6 to November 7, and the first new date found — November 7 — was
 * offered as Elena's approved launch.
 */
function inItsPlace(
  old: ValueMention, oldTexts: readonly string[], candidates: readonly { m: ValueMention; text: string }[], instruction: string
): ValueMention | null {
  const before = new Set(oldTexts.flatMap((t) => [...aroundWords(t, old.raw)]));
  const scored = candidates.map((c) => ({ c, score: [...aroundWords(c.text, c.m.raw)].filter((w) => before.has(w)).length }));
  const top = Math.max(...scored.map((x) => x.score));
  const best = scored.filter((x) => x.score === top);
  if (new Set(best.map((x) => x.c.m.value)).size === 1) return best[0].c.m;
  // Equals: the user's own words where they name one value, else no guess (18 Nov, East Dock:
  // "from 9 a.m. to noon" tied for the 11 a.m. reopening, and 9 a.m. — the first — was recorded).
  const own = new Set(best.filter((x) => x.c.text === instruction).map((x) => x.c.m.value));
  if (own.size === 1) return best.find((x) => x.c.text === instruction)!.c.m;
  return null;
}

/**
 * What took the place of a span of the day the fact states ("from 7 to 11 a.m."): a sentence of
 * the instruction that replaces something and states one span, else the one span the new version
 * states that the old did not. 'keep' when the instruction says it again or nothing moved it;
 * 'unsure' when the revision dropped it and nothing says what replaced it (18 Nov, East Dock:
 * "7 to 11 a.m." became "7 to 9 a.m." and the reopening "9 a.m." — each time matched alone).
 */
function spanInItsPlace(
  span: { raw: string; start: string; end: string },
  input: { instruction: string; before: string; after: string }
): { raw: string } | 'keep' | 'unsure' {
  const same = (x: { start: string; end: string }) => x.start === span.start && x.end === span.end;
  // The revision still states the fact's span: the fact still holds, as for a single value.
  if (timeRanges(input.after).some(same)) return 'keep';
  for (const piece of input.instruction.split(/(?<=[.!?;])(?<!\b[ap]\.m\.)\s+|\n+/)) {
    const here = timeRanges(piece);
    if (here.some(same)) return 'keep';
    const others = here.filter((x) => !same(x));
    // A span's own "from 7 to 11 a.m." is not a replacement: only the sentence's other words
    // can say one replaces another (18 Nov manual pass: a history line, "The earlier schedule
    // was … from 7 to 11 a.m. …", was offered as the fact's new hours).
    const rest = here.reduce((t, x) => t.split(x.raw).join(' '), piece);
    if (REPLACING.test(rest) && others.length === 1) return { raw: others[0].raw };
  }
  const before = timeRanges(input.before);
  const after = timeRanges(input.after);
  if (!before.some(same) || after.some(same)) return 'keep';
  const fresh = after.filter((x) => !before.some((b) => b.start === x.start && b.end === x.end));
  return fresh.length === 1 ? { raw: fresh[0].raw } : 'unsure';
}

/** A value as the change names it: an amount keeps the scale written after it, "$3.8m" (L-393). */
function shown(m: ValueMention, texts: readonly string[]): string {
  const plain = describeValue(m);
  if (m.kind !== 'money') return plain;
  for (const text of texts) {
    const at = valueAt(text, m.raw);
    if (at < 0) continue;
    const scale = text.slice(at + m.raw.length).match(/^\s?(?:m|bn|k|million|billion|thousand)\b/i);
    return scale ? `${plain}${scale[0]}` : plain;
  }
  return plain;
}
const has = (list: readonly ValueMention[] | undefined, value: string) => (list ?? []).some((m) => m.value === value);
/** A limit is replaced only by a limit on the same unit: "70 words" does not replace "one page". */
const sameUnit = (a: string, b: string) => a.split(':')[0] === b.split(':')[0];

/** Words that say one value replaces another: "replace … with", "from … to", "instead of", "→". */
// "was $16,000, not $18,000" corrects; "not counting headings" does not.
const REPLACING = /\breplac\w*|\binstead of\b|\brather than\b|\bsupersed\w*|\bcorrect(?:ion|ed)?\b|→|->|\bnot\s+(?:[$€£]\s?)?\d|\bfrom\b[^.;]{0,80}?\bto\b|\b(?:chang|rais|lower|increas|reduc|mov|switch|swap)\w*\b[^.;]{0,80}?\b(?:to|with)\b/i;
/** Words that say how much or of what unit, not what the value is about. */
const GENERIC = new Set(['under', 'word', 'words', 'page', 'pages', 'more', 'less', 'than', 'least', 'most', 'with', 'from', 'that', 'this', 'each', 'must', 'keep', 'only', 'total', 'limit', 'within', 'replace', 'replacing']);
const stemmed = (t: string) =>
  new Set((t.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !GENERIC.has(w)).map((w) => w.replace(/(?<!s)s$/, '').slice(0, 6)));
/** Where `raw` is written as a whole value: "$40" is not found inside "$400". */
const valueAt = (text: string, raw: string) => text.search(new RegExp(`${raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\d])`));

/** "…, replacing $40", "superseding the earlier $30 million": a value the fact itself records as replaced. */
function recordedAsReplaced(statement: string, raw: string): boolean {
  const lead = statement.slice(0, Math.max(0, valueAt(statement, raw))).split(/[$€£]?\d[\d,.]*/).at(-1) ?? '';
  return /(?:\breplac\w*|\bsupersed\w*|\binstead of|\brather than|\bpreviously|\bformerly)\b[^.;]{0,30}$/i.test(lead);
}

/** `text` with the one place `raw` is written as the value a clause records as replaced set to `to`. */
function inReplacedClause(text: string, raw: string, to: string): string {
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(
    new RegExp(`((?:\\breplac\\w*|\\bsupersed\\w*|\\binstead of|\\brather than|\\bpreviously|\\bformerly)\\b[^.;]{0,30}?)${escaped}(?![\\d])`, 'i'),
    (_, lead: string) => `${lead}${to}`
  );
}

/**
 * Which side of the replacement a value is on, from the words just before it:
 * "replace the $400 … with $800", "from $40 to $30", "$30, replacing $40",
 * "was $16,000, not $18,000". A fact that already holds the new value is not
 * offered the old one back.
 */
function side(piece: string, raw: string): 'old' | 'new' | null {
  const lead = piece.slice(0, Math.max(0, valueAt(piece, raw))).split(/[$€£]?\d[\d,.]*/).at(-1) ?? '';
  if (/(?:\bwith|\bto|→|->|\bnow|\bbecomes?)\s*(?:the\s+|a\s+|an\s+)?$/i.test(lead)) return 'new';
  if (/(?:\breplac\w*|\bfrom|\binstead of|\brather than|\bnot|\bsupersed\w*)\b[^.;]{0,60}$/i.test(lead)) return 'old';
  return null;
}

/**
 * What the user's instruction says about one value of a fact. `paired`: a
 * sentence about the same thing replaces it, and this is the value it names in
 * its place — "Replace the $40 ticket price with $30" gives $30. `restated`:
 * the instruction says the value again without replacing it ("Keep the
 * complete plan under 600 words"), so the fact keeps it.
 *
 * 2 Nov (production pass, Sean's photography brief): "Replace the $400 …
 * reserve with $800. Replace the $40 ticket price with $30." offered "Tickets
 * cost $800 per person", and "Keep the complete final plan under 600 words and
 * the promotional message under 80 words" offered the plan's limit as 80 and
 * the message's as 600. The value was chosen from the whole instruction.
 */
function inInstruction(instruction: string, m: ValueMention, statement: string): { paired?: ValueMention; restated: boolean; otherItem?: boolean } {
  const about = stemmed(statement.split(m.raw).join(' '));
  let restated = false;
  let otherItem = false;
  for (const piece of instruction.split(/(?<=[.!?;])\s+|\n+/)) {
    const here = valueMentions(piece).filter((x) => x.kind === m.kind);
    const own = here.find((x) => x.value === m.value);
    if (!own) continue;
    // A sentence about another item is not this fact's (L-270, 21 Nov, Sean,
    // scanner: "The Option B vendor has corrected the training charge from
    // $6,000 to $7,500" was offered as Option A's and Option C's new charge).
    if (aboutAnotherItem(piece, statement)) {
      otherItem = true;
      continue;
    }
    const others = here.filter((x) => x.value !== m.value && (m.kind !== 'limits' || sameUnit(x.value, m.value)));
    const sameThing = [...stemmed(piece)].some((w) => about.has(w));
    if (!REPLACING.test(piece) || !others.length) {
      restated = true;
      continue;
    }
    if (!sameThing) continue;
    // The fact already says what the sentence makes current: nothing to change.
    if (side(piece, own.raw) === 'new') {
      restated = true;
      continue;
    }
    const successors = others.filter((o) => side(piece, o.raw) !== 'old');
    if (!successors.length) continue;
    // The value nearest the old one in the sentence: "from $400 to $800 and
    // from $40 to $30" pairs $40 with $30.
    const at = valueAt(piece, own.raw);
    const nearest = successors
      .map((o) => ({ o, d: Math.abs(valueAt(piece, o.raw) - at) }))
      .sort((a, b) => a.d - b.d)[0].o;
    return { paired: nearest, restated: false };
  }
  return { restated, otherItem };
}

/**
 * The limit the instruction gives for this fact's subject: with more than one
 * limit fact in the unit, only a sentence that names what this one is about
 * ("the whole document … under 500 words" is not the promotional message's).
 */
function limitFor(instruction: string, m: ValueMention, statement: string, ambiguous: boolean): ValueMention | undefined {
  const about = stemmed(statement.split(m.raw).join(' '));
  for (const piece of instruction.split(/(?<=[.!?;])\s+|\n+/)) {
    const found = valueMentions(piece).find((x) => x.kind === 'limits' && x.value !== m.value && sameUnit(x.value, m.value));
    if (found && (!ambiguous || [...stemmed(piece)].some((w) => about.has(w)))) return found;
  }
  return undefined;
}

/**
 * For each current fact, the values the revision replaced.
 *
 * - A weekday, time, date or amount: the old version stated the fact's value,
 *   the new version does not, and the instruction or the new version states a
 *   different value of that kind.
 * - A length limit is not written in the document, so only the instruction
 *   can change it: "under 70 words" replaces the fact's "under 120 words".
 */
/**
 * The current facts a revision may offer to change: every one but the user's
 * decisions (L-278, 22 Nov, production pass of Sean's scanner case: with Option B
 * decided at $60,000, his correction of B's training charge offered, ticked, to
 * rewrite "Decided by the user — … Option B … $60,000" as "… now $61,500". Applied,
 * that superseded the decision inside the same change, so nothing set it aside
 * (L-272) and the approval stayed ticked). A decision a change concerns is set
 * aside by `decisionsSetAside`, and the user decides again.
 */
function reconcilable(facts: readonly ProjectFact[] | undefined): ProjectFact[] {
  return currentFacts(facts).filter((f) => !isDecisionRecord(f));
}

export function factChangesFromRevision(input: {
  facts: readonly ProjectFact[] | undefined;
  instruction: string;
  before: string;
  after: string;
}): FactChange[] {
  const said = byKind(input.instruction);
  const before = byKind(input.before);
  const after = byKind(input.after);
  const out: FactChange[] = [];
  // The user's decision is their record of what they chose, never a value to update (L-278).
  const current = reconcilable(input.facts);
  // How many facts hold a limit in each unit: with two, a new limit belongs to the one it names.
  const limitFacts = new Map<string, number>();
  for (const f of current) {
    for (const unit of new Set(valueMentions(answered(f.statement)).filter((x) => x.kind === 'limits').map((x) => x.value.split(':')[0]))) {
      limitFacts.set(unit, (limitFacts.get(unit) ?? 0) + 1);
    }
  }
  for (const fact of current) {
    const changes: FactValueChange[] = [];
    // A recorded answer carries the question it answered; only the answer is
    // the user's value (18 Oct, pilot: "$25,000" inside Go's question was
    // offered for change to "$18,000").
    const own = answered(fact.statement);
    const asked = fact.statement.slice(0, fact.statement.length - own.length);
    let proposed = own;
    // A fact the code cannot settle without a guess is left to the model's check, whole (18 Nov).
    let unsure = false;
    for (const span of timeRanges(own)) {
      const took = spanInItsPlace(span, input);
      if (took === 'keep') continue;
      if (took === 'unsure') {
        unsure = true;
        break;
      }
      changes.push({ kind: 'times', was: span.raw, now: took.raw });
      proposed = proposed.split(span.raw).join(took.raw);
    }
    for (const m of unsure ? [] : valueMentions(own)) {
      if (!RECONCILED.includes(m.kind)) continue;
      // A time inside a span is changed with its span, above.
      if (m.range) continue;
      // What the fact records it replaced is its history: "The ticket price is
      // $30 per person, replacing $40" keeps its $40 (2 Nov, production pass:
      // it was offered as "replacing $30").
      if (recordedAsReplaced(own, m.raw)) continue;
      // The user's own words first: a sentence that replaces this value names
      // its successor; one that only says it again keeps it.
      const told = inInstruction(input.instruction, m, own);
      let replacement: ValueMention;
      if (told.paired) {
        replacement = told.paired;
      } else {
        if (told.restated) continue;
        // The user's words gave this value's change to another item: the fact keeps it,
        // whatever the new text says of it (a revision that also rewrote Option A's row
        // without being asked does not get Option A's fact changed).
        if (told.otherItem) continue;
        const candidates = [
          ...(said.get(m.kind) ?? []).map((n) => ({ m: n, text: input.instruction })),
          ...(after.get(m.kind) ?? []).filter((a) => !has(before.get(m.kind), a.value)).map((n) => ({ m: n, text: input.after })),
        ].filter(({ m: n }) => n.value !== m.value && (m.kind !== 'limits' || sameUnit(n.value, m.value)));
        const newer = candidates.map((c) => c.m);
        if (!newer.length) continue;
        if (m.kind === 'limits') {
          const given = limitFor(input.instruction, m, own, (limitFacts.get(m.value.split(':')[0]) ?? 0) > 1);
          if (!given) continue;
          replacement = given;
        } else {
          if (!has(before.get(m.kind), m.value) || has(after.get(m.kind), m.value)) continue;
          // The value written where the old one stood; among equals, the user's
          // own words where they gave them, else the new version's.
          const placed = inItsPlace(m, [own, input.before], candidates, input.instruction);
          if (!placed) {
            unsure = true;
            break;
          }
          replacement = placed;
        }
      }
      const was = shown(m, [own]);
      if (changes.some((c) => c.kind === m.kind && c.was === was)) continue;
      changes.push({ kind: m.kind, was, now: shown(replacement, [input.instruction, input.after]) });
      // "p.m." before the fact's own full stop would read "p.m..".
      // "$16,000," from "was $16,000, not $18,000" would leave its comma behind.
      const unpunctuated = m.raw.endsWith(',') ? replacement.raw : replacement.raw.replace(/,$/, '');
      const words = m.raw.endsWith('.') ? unpunctuated : unpunctuated.replace(/\.$/, '');
      // "Under 120 words" stays capitalised as "Under 70 words".
      const cased = /^[A-Z]/.test(m.raw) ? words.charAt(0).toUpperCase() + words.slice(1) : words;
      // Going back to the value the fact records as replaced: the clause now names the value being
      // replaced (L-393, 30 Nov production pass, Copper Fern: restoring the $4m memo offered "EBITDA is
      // $4m, superseding $4m"; it reads "EBITDA is $4m, superseding $3.8m").
      const formerly = valueMentions(own).find((x) => x.kind === m.kind && x.value === replacement.value && recordedAsReplaced(own, x.raw));
      const MARK = '\u0001';
      if (formerly) proposed = inReplacedClause(proposed, formerly.raw, MARK);
      proposed = proposed.split(m.raw).join(cased);
      if (formerly) {
        const back = formerly.raw.endsWith(',') ? m.raw : m.raw.replace(/,$/, '');
        proposed = proposed.split(MARK).join(formerly.raw.endsWith('.') ? back : back.replace(/\.$/, ''));
      }
    }
    if (unsure) continue;
    proposed = asked + proposed;
    if (changes.length && proposed !== fact.statement) {
      out.push({ fact: { id: fact.id, statement: fact.statement, subject: fact.subject, kind: fact.kind }, changes, proposed });
    }
  }
  return out;
}

/** "Thursday → Wednesday; 12:30 p.m. → 1:00 p.m." */
export function describeFactChange(c: FactChange): string {
  return c.changes.map((v) => (v.kind === 'meaning' || v.kind === 'new' ? v.now : `${v.was} → ${v.now}`)).join('; ');
}

/** The id a standing change carries until it is recorded: it is not a fact yet. */
const NEW_PREFIX = 'new:';
/** The id a setup change carries: it is a field of the project, never a fact. */
const SETUP_PREFIX = 'setup:';

export function isNewFact(c: FactChange): boolean {
  return c.fact.id.startsWith(NEW_PREFIX);
}

/**
 * Which kind of change a review row is, so the review keeps them apart
 * (17 Oct, Sean, HARBOR: "Apply and update 6 facts" mixed facts, instructions
 * and statements that other information remained unchanged).
 */
export type FactChangeGroup = 'setup' | 'changed' | 'new' | 'approval' | 'request' | 'noted';

export function factChangeGroup(c: FactChange): FactChangeGroup {
  if (c.setup) return 'setup';
  if (!isNewFact(c)) return 'changed';
  if (c.noted) return 'noted';
  if (c.approvedBy !== undefined) return 'approval';
  return c.request ? 'request' : 'new';
}

export const FACT_CHANGE_GROUPS: ReadonlyArray<{ group: FactChangeGroup; label: string }> = [
  { group: 'setup', label: 'Project setup' },
  { group: 'changed', label: 'Changed values' },
  { group: 'new', label: 'New facts' },
  { group: 'approval', label: 'Approvals recorded' },
  { group: 'request', label: 'Requests noted (not approved)' },
  { group: 'noted', label: 'Noted — not recorded as an approval' },
];

/**
 * Whether the user's own words name `approvedBy` as approving something (L-366): a person or a role
 * the instruction gives as an approver. "Preserve the exact approved Friday version" names nobody
 * ("the exact"), and "approved for publishing" names no one at all.
 */
export function approverInWords(approvedBy: string, words: string): boolean {
  const bare = (x: string) => x.toLowerCase().replace(/^the\s+/, '').replace(/\s+/g, ' ').trim();
  const who = bare(approvedBy);
  if (!who || !words.trim()) return false;
  const named = [...approversNamed(words), ...rolesNamed(words)].map(bare).filter(Boolean);
  return named.some((n) => n === who || who.includes(n) || n.includes(who));
}

/** The changes the review starts unticked (L-366): a note that is not an approval is the user's to add. */
export function initiallyKept(changes: readonly FactChange[]): Set<string> {
  return new Set(changes.filter((c) => c.noted).map((c) => c.fact.id));
}

/** "the CEO", "the board", "Elena": a role takes "the", a name does not. */
function approverName(by: string): string {
  const bare = by.replace(/^the\s+/i, '').trim();
  return /^[A-Z][a-z]/.test(bare) ? bare : `the ${bare}`;
}

/** The line under a new fact in the review: what it will be recorded as, and from where. Shown only, in the interface's language. */
export function newFactNote(c: FactChange): string {
  const from = describeFactChange(c);
  switch (factChangeGroup(c)) {
    case 'approval':
      // English gives a role its "the"; other languages take the approver as written.
      return c.approvedBy
        ? tr('fnote.approvedBy', { by: getLocale() === 'en' ? approverName(c.approvedBy) : c.approvedBy.trim(), from })
        : tr('fnote.approval', { from });
    case 'request':
      return tr('fnote.request', { from });
    case 'noted':
      return tr('fnote.noted', { from });
    default:
      return tr(c.fact.kind === 'requirement' ? 'fnote.newRequirement' : 'fnote.newFact', { from });
  }
}

/**
 * Where a new fact came from, as stored on it: an approval keeps who granted
 * it and a request is marked, so a later reader of the record does not have
 * to work either out again from the wording.
 */
export function newFactSource(c: FactChange, from: Record<string, unknown>): Record<string, unknown> {
  return {
    ...from,
    ...(c.approvedBy !== undefined ? { approval: true, approved_by: c.approvedBy } : {}),
    ...(c.request ? { request: true } : {}),
  };
}

/** "Apply and record 3 changes": what the button does, whatever the mix. */
export function applyChangesLabel(count: number): string {
  return `Apply and record ${count === 1 ? '1 change' : `${count} changes`}`;
}

/**
 * The facts a revision contradicts in meaning, not by a value (L-72, 11 Oct:
 * in-office to fully remote). One small AI call for the facts the value
 * matcher did not already offer; each is kept only with a quote from the new
 * text. A failed check adds nothing.
 */
export async function withMeaningChanges(
  valueChanges: FactChange[],
  input: { facts: readonly ProjectFact[] | undefined; instruction: string; before: string; after: string; model?: string; setup?: { objective: string; constraints: string; output_format?: string } },
  check: (req: { instruction: string; before: string; after: string; facts: { id: string; statement: string }[]; model?: string; setup?: { objective: string; constraints: string; output_format?: string } }) => Promise<{
    changes: { fact_id: string; proposed: string; quote: string; why: string }[];
    additions?: { statement: string; kind: 'fact' | 'requirement'; quote: string; request?: boolean; approval?: boolean; approved_by?: string }[];
    setup_changes?: { field: 'objective' | 'constraints' | 'output_format'; proposed: string; quote: string }[];
  }>
): Promise<FactChange[]> {
  const offered = new Set(valueChanges.map((c) => c.fact.id));
  const rest = reconcilable(input.facts).filter((f) => !offered.has(f.id));
  // A standing change can come only from the user's own instruction (12 Oct,
  // Atlas: "the permitted evidence is now S1–S7"), so with none there is
  // nothing to add, and with no facts left there is nothing to contradict.
  const said = input.instruction.trim();
  if ((!rest.length && !said) || !input.after.trim() || input.before.trim() === input.after.trim()) return valueChanges;
  try {
    const res = await check({
      instruction: said || 'The user changed the text to the revised text themselves; every difference is theirs.',
      before: input.before, after: input.after, model: input.model,
      facts: rest.map((f) => ({ id: f.id, statement: f.statement })),
      // The setup is offered for change only by the user's own instruction.
      ...(said && input.setup ? { setup: input.setup } : {}),
    });
    const byId = new Map(rest.map((f) => [f.id, f]));
    const meaning = res.changes.flatMap((m): FactChange[] => {
      const fact = byId.get(m.fact_id);
      // The instruction names another item than this fact's (L-270): not this fact's change.
      if (fact && said && aboutAnotherItem(said, fact.statement)) return [];
      return fact
        ? [{ fact: { id: fact.id, statement: fact.statement, subject: fact.subject, kind: fact.kind }, changes: [{ kind: 'meaning', was: fact.statement, now: m.why ? `${m.why} — “${m.quote}”` : `“${m.quote}”` }], proposed: m.proposed }]
        : [];
    });
    const added = said
      ? (res.additions ?? []).map((a, i): FactChange => ({
          fact: { id: `${NEW_PREFIX}${i}`, statement: '', subject: null, kind: a.kind === 'requirement' ? 'requirement' : 'fact' },
          changes: [{ kind: 'new', was: '', now: `from your instruction — “${a.quote}”` }],
          proposed: a.statement,
          ...(a.approval
            ? approverInWords(a.approved_by ?? '', said) ? { approvedBy: (a.approved_by ?? '').trim() } : { noted: true }
            : a.request ? { request: true } : {}),
        }))
      : [];
    // A new fact that says what a changed value already says is offered once
    // (17 Oct, production pass: "As of November 7, 2026." was listed under
    // both "Changed values" and "New facts").
    const offeredChanges = [...valueChanges, ...meaning];
    const already = new Set(offeredChanges.map((c) => sameWords(c.proposed)));
    const fresh = added.filter((a) => !already.has(sameWords(a.proposed)) && !offeredChanges.some((c) => restates(a.proposed, c)));
    const setup = said && input.setup
      ? (res.setup_changes ?? []).map((c): FactChange => ({
          fact: { id: `${SETUP_PREFIX}${c.field}`, statement: input.setup![c.field] ?? '', subject: null, kind: 'requirement' },
          changes: [{ kind: 'meaning', was: input.setup![c.field] ?? '', now: `from your instruction — “${c.quote}”` }],
          proposed: c.proposed,
          setup: c.field,
        }))
      : [];
    return [...setup, ...valueChanges, ...meaning, ...fresh];
  } catch {
    return valueChanges;
  }
}

/**
 * How a version the user chose is recorded: their own instruction in the side
 * chat, an edit by hand, a restore. Go's versions and the stage's own drafts
 * are not on the list.
 */
export const USER_CHOSEN_OPERATIONS: ReadonlySet<string> = new Set(['chat_instruct', 'stage_edit', 'restore']);

/**
 * The values of the user's own latest version that a generated revision would
 * put back to what an accepted fact says (10 Oct, Sean: Go "corrected" the
 * Wednesday draft back to the Thursday the facts still held). Such a revision
 * is not saved; the user is asked which is right.
 */
export function revertsUserVersion(input: {
  facts: readonly ProjectFact[] | undefined;
  userText: string;
  generated: string;
  /** When the user's version was saved: a fact recorded after it is their later word, and wins. */
  userChosenAt?: string;
}): FactValueChange[] {
  const mine = byKind(input.userText);
  const next = byKind(input.generated);
  const at = input.userChosenAt ? Date.parse(input.userChosenAt) : NaN;
  const older = currentFacts(input.facts).filter((f) => Number.isNaN(at) || !(Date.parse(f.created_at) > at));
  const stated = byKind(older.map((f) => f.statement).join('\n'));
  const out: FactValueChange[] = [];
  for (const [kind, values] of mine) {
    if (kind === 'limits') continue;
    for (const v of values) {
      if (has(next.get(kind), v.value)) continue;
      const back = (next.get(kind) ?? []).find((n) => !has(mine.get(kind), n.value) && has(stated.get(kind), n.value));
      if (back && !out.some((o) => o.kind === kind && o.was === describeValue(v))) {
        out.push({ kind, was: describeValue(v), now: describeValue(back) });
      }
    }
  }
  return out;
}

/**
 * A new fact that only restates an offered change in other words: every value
 * it states is in the changed fact, and it states the value the change brings
 * (18 Oct, production pass: "As of November 5, 2026, spending to date is
 * $16,000." was offered as a new fact beside the change from $18,000 to
 * "…was reported as $16,000."). It takes two shared values, such as the date
 * and the amount: one shared date is too little to call a statement a repeat.
 * A new fact with a value of its own is kept.
 */
function restates(statement: string, change: FactChange): boolean {
  const mine = valueMentions(statement).filter((m) => RECONCILED.includes(m.kind));
  if (mine.length < 2) return false;
  const proposed = valueMentions(change.proposed);
  const was = valueMentions(change.fact.statement);
  const inProposed = (m: ValueMention) => proposed.some((p) => p.kind === m.kind && p.value === m.value);
  const brought = (m: ValueMention) => inProposed(m) && !was.some((w) => w.kind === m.kind && w.value === m.value);
  return mine.every(inProposed) && mine.some(brought);
}

/** A statement compared as words, whatever its case and punctuation. */
function sameWords(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9$]+/g, ' ').trim();
}
