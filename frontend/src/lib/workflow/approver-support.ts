/**
 * An approver must have a source (15 Oct, Sean, HARBOR: "One version named
 * Elena as the original $40,000 budget approver, although the baseline did not
 * identify that approver").
 *
 * Like the figure check (`figure-support.ts`), this is lexical and by code:
 * every person a stage's text names as approving something — "approved by
 * Elena", "Elena approved", "Elena's approval", "Approver: Elena" — must be
 * named as approving something in the project's own material (the brief, its
 * context, the accepted facts). Earlier stages do not count: a model wrote
 * them, and the misattribution travels stage to stage. One that is not
 * becomes a finding on the stage check.
 *
 * It checks the name, not the item: Elena approving the November change does
 * not let the check tell whether she approved the baseline too. The prompt
 * (HISTORY_RULE) asks for that; the register says so.
 *
 * Roles count as approvers too — the board, the CEO (18 Oct, Sean, Summit:
 * the decision log said the analysis approver was unknown while quoting the
 * board's authorization). A role named as approving needs the same source a
 * name does, and a line that calls an approver unknown is checked against the
 * material: if the material records who authorized that item, it is a finding.
 *
 * "Approved" also describes things (12 Nov, a client: the fact "Original
 * approved plan: interview three…" was read as a person called Original who
 * approved it; the check then told a draft that rightly said "approver not
 * recorded" to name the approver on record, the fix wrote "Approver: to
 * confirm", and the routine approval was refused over that placeholder). A
 * participle in front of the noun it describes names nobody.
 */

import type { AuditFinding } from '@/types';
import type { Project } from '@/types/project';
import { currentFacts } from './facts';
import { referenceText } from './references';

const NAME = String.raw`([A-Z][a-z]{2,})`;
/** Approving bodies and officers, as the material names them. */
const ROLE_WORDS = String.raw`board(?: of directors)?|(?:audit |finance |steering )?committee|CEO|CFO|COO|CTO|CIO|chair(?:man|woman|person)?|president|managing partner|chief [a-z]+ officer`;
const ROLE = String.raw`(?:the\s+)?(${ROLE_WORDS})`;
const PATTERNS = [
  new RegExp(String.raw`\b(?:approved|authori[sz]ed|signed off)\s+by\s+(?:sponsor\s+)?${NAME}`, 'g'),
  new RegExp(String.raw`\b${NAME}\s+(?:has\s+|had\s+)?(?:approved|authori[sz]ed|signed off)\b`, 'g'),
  new RegExp(String.raw`\b${NAME}['’]s\s+(?:approval|authori[sz]ation|sign-?off)\b`, 'g'),
  new RegExp(String.raw`\bapprover\s*[:\-–—]\s*${NAME}`, 'gi'),
];
const ROLE_PATTERNS = [
  new RegExp(String.raw`\b(?:approved|authori[sz]ed|signed off)\s+by\s+${ROLE}\b`, 'gi'),
  new RegExp(String.raw`\b${ROLE}\s+(?:has\s+|had\s+)?(?:approved|authori[sz]ed|authori[sz]es|approves|signed off)\b`, 'gi'),
  new RegExp(String.raw`\b${ROLE}['’]s\s+(?:approval|authori[sz]ation|sign-?off)\b`, 'gi'),
  new RegExp(String.raw`\bapprover\s*[:\-–—]\s*${ROLE}\b`, 'gi'),
];
/** A role as one spelling: "the Board of Directors" and "board" are the same approver. */
function roleKey(role: string): string {
  const r = role.toLowerCase().replace(/\s+/g, ' ').trim();
  return /^board/.test(r) ? 'board' : /^[a-z]{3}$/.test(r) ? r.toUpperCase() : r;
}
function roleIn(sentence: string, role: string): boolean {
  const re = role === 'board' ? /\bboard\b/i : new RegExp(String.raw`\b${role.replace(/\s+/g, '\\s+')}\b`, /^[A-Z]{3}$/.test(role) ? '' : 'i');
  return re.test(sentence);
}
/** Capitalised words that are not people. */
const NOT_NAMES = new Set([
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'The', 'This', 'That', 'Not', 'Never', 'Was', 'Has', 'Have', 'Had', 'Been', 'Budget', 'Launch', 'Date', 'Sponsor',
  'Change', 'Changes', 'Plan', 'Project', 'Board', 'Committee', 'Chair', 'Chairman', 'President', 'Nobody', 'None', 'Who', 'Which', 'Already', 'Formally', 'Also', 'Since',
  // What an approved thing is called, not who approved it: "Original approved plan".
  'Original', 'Initial', 'Current', 'Previous', 'Prior', 'Final', 'Revised', 'Updated', 'Latest', 'New', 'Old', 'First', 'Second', 'Last',
  'Earlier', 'Previously', 'Newly', 'Recently', 'Fully', 'Only', 'Once', 'Now', 'Then', 'Still', 'Both', 'All', 'Each', 'Every', 'Any', 'Our', 'Your', 'Their', 'Its',
  // What a log writes where it has no approver: "Approver: Unknown".
  'Unknown', 'Unspecified', 'Unrecorded', 'Pending', 'Awaiting', 'Tbd', 'Tbc',
  // A place or a part of one, named for what it holds (4 Dec, L-431, a client's Juniper Terrace: "North Room's
  // approval" read as a person called Room, and "North's sign-off cannot cover South" as North approving).
  'North', 'South', 'East', 'West', 'Northern', 'Southern', 'Eastern', 'Western', 'Central', 'Upper', 'Lower', 'Main',
  'Room', 'Rooms', 'Hall', 'Building', 'Site', 'Floor', 'Wing', 'Office', 'Suite', 'Studio', 'Venue', 'Dock', 'Warehouse', 'Store',
  'Team', 'Department', 'Section', 'Rule', 'Stage', 'Draft', 'Source', 'Phase', 'Zone', 'Area', 'Unit', 'Lot', 'Site',
  // What was approved, as a heading names it (8 Dec production pass, a Willow Room copy: "Version approved" over
  // "Draft notice v2." read as a person called Version; L-480).
  'Version', 'Versions', 'Notice', 'Text', 'Wording', 'Sentence', 'Document', 'Record', 'Handoff', 'Item', 'Items', 'Status', 'Copy', 'Opening',
]);
/** A person's name as written: a capital, then lower case. "Approver: unknown" and "Approver: TBD" name nobody. */
const isName = (word: string) => /^[A-Z][a-z]/.test(word) && !NOT_NAMES.has(word);
/** The pattern that reads "Elena approved …": the one where "approved" may instead describe the noun after it. */
const NAME_THEN_VERB = 1;
/** What follows a verb rather than a noun being described: "approved the budget", "approved on 2 Nov", "approved it". */
const AFTER_A_VERB = new Set([
  'the', 'a', 'an', 'this', 'that', 'these', 'those', 'it', 'its', 'them', 'all', 'both', 'each', 'every', 'any', 'some', 'no',
  'our', 'his', 'her', 'their', 'my', 'your', 'on', 'in', 'at', 'for', 'by', 'of', 'to', 'with', 'and', 'or', 'but', 'as', 'up', 'only',
  'after', 'before', 'when', 'while', 'because', 'so', 'what', 'which', 'yesterday', 'today', 'last', 'one', 'two', 'three', 'four', 'five',
]);
/**
 * "Original approved plan", "Signed approved contract": the participle describes
 * the noun that follows, so the word before it approved nothing. A verb is
 * followed by its object's determiner, a preposition, a gerund ("approved
 * changing the launch"), a figure, punctuation or the end.
 */
function describesWhatFollows(sentence: string, match: RegExpMatchArray): boolean {
  if (/\b(?:has|had)\s/.test(match[0])) return false;
  const next = /^\s+([A-Za-z][A-Za-z'’-]*)/.exec(sentence.slice((match.index ?? 0) + match[0].length))?.[1];
  return Boolean(next) && /^[a-z]/.test(next!) && !/ing$/.test(next!) && !AFTER_A_VERB.has(next!);
}
/** A sentence that says someone has NOT approved names no approver. */
const NEGATED = /\b(?:not|never|cannot|can['’]t|hasn['’]t|hadn['’]t|no one|nobody|without|pending|awaiting|unapproved)\b/i;
/**
 * A rule about approvals, not a record of one: "each room requires its own signed approval", "only the
 * requester may approve" (L-431). It says who may or must approve, never who did.
 */
const RULE = /\b(?:requires?|required|must|may only|may not|needs? (?:its|their|a|an) own|rule|policy)\b|\bonly\b[^.]{0,60}\bmay\b/i;
const APPROVING = /\b(?:approv|authori[sz]|sign(?:ed)?[- ]?off)/i;

function sentences(text: string): string[] {
  return text.replace(/\\n/g, '\n').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)
    // A heading or a label alone ("## Version approved", "**Approved notice text**") records nobody's approval.
    .filter((s) => !/^(?:#{1,6}\s+[^.!?]{1,60}|\*\*[^*.!?]{1,60}\*\*:?)$/.test(s));
}

/** The people `text` names as approving something. */
export function approversNamed(text: string): string[] {
  const out: string[] = [];
  for (const s of sentences(text)) {
    if (NEGATED.test(s)) continue;
    PATTERNS.forEach((re, i) => {
      for (const m of s.matchAll(re)) {
        const name = m[1];
        if (i === NAME_THEN_VERB && describesWhatFollows(s, m)) continue;
        if (name && isName(name) && !out.includes(name)) out.push(name);
      }
    });
  }
  return out;
}

/** The roles `text` names as approving something: "board", "CEO". */
export function rolesNamed(text: string): string[] {
  const out: string[] = [];
  for (const s of sentences(text)) {
    if (NEGATED.test(s)) continue;
    for (const re of ROLE_PATTERNS) {
      for (const m of s.matchAll(re)) {
        const role = m[1] ? roleKey(m[1]) : '';
        if (role && !out.includes(role)) out.push(role);
      }
    }
  }
  return out;
}

/** The names and roles in `content` given as approvers whom none of `sources` names as approving anything. */
export function unsupportedApprovers(content: string, sources: readonly string[]): string[] {
  const approving = sources.flatMap(sentences).filter((s) => APPROVING.test(s));
  const names = approversNamed(content).filter((name) => !approving.some((s) => new RegExp(String.raw`\b${name}\b`).test(s)));
  const roles = rolesNamed(content).filter((role) => !approving.some((s) => roleIn(s, role)));
  return [...names, ...roles.map((r) => (r === 'board' ? 'the board' : `the ${r}`))];
}

/** "Approver unknown", "approver not specified", "approver: not recorded", "approved by an unknown approver". */
const UNKNOWN_APPROVER = /\b(?:approver|approved by|authori[sz]ed by)\b[^.;\n]{0,40}?\b(?:unknown|not (?:specified|recorded|known|stated|identified|named)|unrecorded|unspecified|tbd)\b|\bunknown approver\b/i;
const FIGURE = /\d[\d,]*(?:\.\d+)?/g;
const STOP = new Set(['the', 'a', 'an', 'of', 'for', 'to', 'and', 'or', 'in', 'on', 'with', 'by', 'is', 'was', 'be', 'has', 'have', 'had', 'this', 'that', 'approver', 'approved', 'approval', 'authorized', 'authorised', 'authorizes', 'authorises', 'authorization', 'unknown', 'not', 'recorded', 'up', 'its', 'it', 'as', 'at', 'from', 'no']);

function words(s: string): Set<string> {
  return new Set((s.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []).filter((w) => !STOP.has(w)));
}

/**
 * Lines in `content` that call an approver unknown about an item the material
 * records as authorized: same figure, or at least three shared words. Each
 * comes back with the source sentence that records the approval.
 */
export function missedApprovals(content: string, sources: readonly string[]): { line: string; source: string }[] {
  const approving = sources.flatMap(sentences).filter((s) => APPROVING.test(s) && !NEGATED.test(s) && !RULE.test(s) && (approversNamed(s).length || rolesNamed(s).length));
  const out: { line: string; source: string }[] = [];
  // A line, not a sentence: a decision log puts the item and "Approver:
  // unknown" in one row, with a full stop between them.
  for (const line of content.replace(/\\n/g, '\n').split(/\n+/).map((l) => l.trim()).filter(Boolean)) {
    if (!UNKNOWN_APPROVER.test(line)) continue;
    const figures = new Set((line.match(FIGURE) ?? []).map((f) => f.replace(/,/g, '')).filter((f) => f.length >= 2));
    const mine = words(line);
    const source = approving.find((s) => {
      if ((s.match(FIGURE) ?? []).some((f) => figures.has(f.replace(/,/g, '')))) return true;
      let shared = 0;
      for (const w of words(s)) if (mine.has(w)) shared += 1;
      return shared >= 3;
    });
    if (source) out.push({ line: line.length > 240 ? `${line.slice(0, 239).trimEnd()}…` : line, source: source.slice(0, 240) });
  }
  return out;
}

/** The project's own material: never another stage, which a model wrote. */
export function approverSources(
  project: Pick<Project, 'objective' | 'constraints' | 'audience' | 'output_format' | 'context' | 'facts'> & Partial<Pick<Project, 'references'>>
): string[] {
  // A linked project is the user's own material too (L-367): an approver it names is on record.
  return [project.objective, project.constraints, project.audience, project.output_format, project.context ?? '', ...currentFacts(project.facts).map((f) => f.statement), ...referenceText(project.references)].filter(Boolean);
}

export const UNSUPPORTED_APPROVERS = 'Unsupported approver';

export const MISSED_APPROVER = 'Approver on record';

/** The findings, or none: one naming the unsupported approvers, one per approval called unknown that the project records. */
export function approverFindings(content: string, sources: readonly string[]): AuditFinding[] {
  const out: AuditFinding[] = [];
  const names = unsupportedApprovers(content, sources);
  if (names.length) {
    out.push({
      id: 'unsupported-approvers',
      category: UNSUPPORTED_APPROVERS,
      summary: `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} named as approving something, but nothing in the project says ${names.length === 1 ? 'that approver' : 'they'} approved anything.`,
      suggested_change: 'Name an approver only where the project material names that person or body as approving that item; otherwise write "approver not specified". That is the whole record: never "to confirm", and never a question about who approved.',
    });
  }
  missedApprovals(content, sources).forEach(({ line, source }, i) => {
    out.push({
      id: `missed-approver-${i + 1}`,
      category: MISSED_APPROVER,
      summary: `"${line}" says the approver is not known, but the project records the authorization: "${source}"`,
      suggested_change: 'Name the approver the project records for this item — a person or a body such as the board or the CEO.',
    });
  });
  return out;
}
