/**
 * The current facts, and how they are named to a model and to the user (F1,
 * 7 Oct). Pure; the rows come from `lib/supabase/facts.ts`.
 */
import type { Project, ProjectFact } from '@/types/project';
import type { PMInput } from '@/types';
import { factValues, supersededValues, type SupersededValue } from './fact-values';
import { inheritedForRequest, levelWords, projectReplacements, unresolvedProjectFacts, type Inherited } from '@/lib/folders/inheritance';

/** Facts sent with a request: enough for every prompt, bounded. */
export const MAX_FACTS_SENT = 200;

export function currentFacts(facts: readonly ProjectFact[] | undefined): ProjectFact[] {
  return (facts ?? []).filter((f) => !f.retired_at);
}

/** A line that records the user's decision, not a fact a decision rests on. */
export const DECISION_LINE = /^(?:Decision:\s*)?Decided by the user\b/i;

/**
 * A fact that records the user's decision: "Decided by the user — on …", or one
 * written with the criterion and the choice it decided (L-278). It is the
 * user's record of what they chose, never a value for a revision to update.
 */
export function isDecisionRecord(fact: Pick<ProjectFact, 'statement'> & { source_ref?: Record<string, unknown> | null }): boolean {
  const ref = fact.source_ref ?? {};
  return DECISION_LINE.test(fact.statement.trim()) || (typeof ref.criterion_id === 'string' && typeof ref.choice === 'string');
}

const SOURCE_WORDS: Record<ProjectFact['source_kind'], string> = {
  brief: 'added to the brief',
  file: 'from a file',
  chat: 'from the side chat',
  user_edit: 'edited',
  stage: 'from a stage',
};

function day(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** "from the side chat, 6 Oct" — the provenance chip. */
export function factSource(f: Pick<ProjectFact, 'source_kind' | 'source_ref' | 'created_at' | 'accepted_by' | 'origin'>): string {
  const file = typeof f.source_ref?.name === 'string' ? ` ${f.source_ref.name}` : '';
  const base =
    f.source_kind === 'file' && file
      ? `from${file}`
      : f.source_kind === 'chat' && f.source_ref?.via === 'front door'
        ? 'from your conversation'
        : f.source_ref?.delegated
          ? 'chosen by Go when you left it to Go'
        : f.source_ref?.via === 'go answer'
          ? 'your answer to Go'
          : f.source_ref?.via === 'revision'
            ? 'updated with your revision'
            : SOURCE_WORDS[f.source_kind];
  const by = f.accepted_by === 'policy' ? ', accepted under your routine-decision policy' : '';
  // What someone else said, in every prompt and chip (5 Nov, a pasted agent report).
  const reported = f.source_ref?.reported ? ', reported and not verified' : '';
  // Said apart from what the user said, in the chip and in every prompt (S2b).
  const assumed = f.origin === 'model_assumed' && !f.source_ref?.delegated ? ', assumed by PromptMaster (you did not say it)' : '';
  const when = day(f.created_at);
  return `${base}${when ? `, ${when}` : ''}${by}${assumed}${reported}`;
}

/**
 * Words in a fact that introduce the value it replaces: "…12 business days,
 * replacing 20 business days", "…$27 million, superseding the earlier $30
 * million", "revenue was $27 million, not $30 million" (a "not" after a comma,
 * before a figure). The last two are how
 * a correction to a figure only the brief stated is written (18 Oct, Sean,
 * Ridgeway): there is no earlier fact to supersede, so the statement itself is
 * the record of what is no longer true.
 */
export const REPLACING =
  /\b(?:replacing|replaces|replaced|instead of|rather than|no longer|previously|formerly|changed from|down from|up from|supersed(?:ing|es|ed)|corrected from|(?<=,\s?)not(?=\s+(?:the\s+)?[$€£]?\d))\b/i;

/**
 * What an answer recorded as a fact states: the answer, without the question it
 * quotes (`Chosen by Go when you left it to Go — asked "…": …`, `Decided by the
 * user — asked "…", answered: …`, `… — on "…" (Stage): …`). Any other fact whole.
 *
 * 27 Nov, production (ops plan): Go's own question "…about 9.7% of the subtotal,
 * instead of the 10% used now…" was read as the answer replacing 10, so every
 * stage that said 10% counted as stating a replaced value. A delivery date
 * change then rewrote the Budget, which the date never touched, and took out
 * the 10% working that explained the contingency.
 */
export function answerOf(statement: string): string {
  const open = statement.match(/^(?:Decision:\s*)?(?:Chosen by Go when you left it to Go|Decided by the user) — (?:asked|on(?: the finding)?) "/);
  if (!open) return statement;
  const rest = statement.slice(open[0].length);
  const close = rest.match(/"(?: \([^)]*\))?(?:, answered)?: /);
  return close?.index !== undefined ? rest.slice(close.index + close[0].length) : statement;
}

/**
 * Who a replacement is limited to: "for Alex Rivera only", "only for Alex Rivera",
 * "for Alex Rivera alone" (L-318, 27 Nov; Sean, Calder: "This supersedes CAL-01 for
 * Alex Rivera only" was applied to the whole handoff, and Morgan Lee's CAL-01 terms
 * were read as left behind). A name: capitalised words, up to four.
 */
const NAME = "(?:the\\s+)?[A-Z][\\p{L}'’.-]*(?:\\s+[A-Z][\\p{L}'’.-]*){0,3}";
const SCOPE_AFTER = new RegExp(`\\bfor\\s+(${NAME})\\s+(?:only|alone)\\b`, 'u');
const SCOPE_BEFORE = new RegExp(`\\bonly\\s+(?:for|to)\\s+(${NAME})`, 'u');

/** The one person or thing a statement limits itself to, with the words that say so; null when none. */
export function scopeOf(text: string): { scope: string; phrase: string } | null {
  const m = SCOPE_AFTER.exec(text) ?? SCOPE_BEFORE.exec(text);
  return m ? { scope: m[1].replace(/^the\s+/i, '').trim(), phrase: m[0] } : null;
}

/**
 * "…with 18", "…to 12", "…, now Monday": the value a replacement brings in, after the
 * one it replaces (27 Nov, a seat limit: "supersedes the 24-seat limit with 18" read 18
 * as the old value, and every repair "still gave 18"). A second clause that says what something is now ends
 * the replaced one: "45 staff now attend instead of 30, and the approved budget is now $2,000" replaces 30 only
 * (28 Nov, a peer's quick-answer rerun: every repair "still gave $2000"). A list ("$30, $40, and $50 tiers")
 * has no verb after its "and", and stays whole. "changed from March 9, 2027 to March 11, 2027" replaces March 9 only
 * (L-495, a client's Lakeside: March 11 was read as replaced too, by the fact that set it).
 */
const NEW_VALUE = /\s+(?:with|to)\s+(?=(?:the\s+|a\s+|an\s+)?(?:[$€£]?\d|[A-Z]{1,8}-?\d|(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d))|,\s*now\b|,\s*(?:and|but|while|whereas)\s+(?=[^.;]*\b(?:now|becomes?|is|are|was|were|has|have|holds?)\b)/;

/**
 * A fact that names what it replaces, split: what it says now, and the clause
 * that names the earlier value, up to the end of that sentence. Null when it
 * names nothing. An answer is read without its question (`answerOf`). The new
 * value a clause brings in ("with 18") belongs to what it says now; a limit to
 * one person ("for Alex Rivera only") is its `scope`.
 */
export function replacedClause(statement: string): { now: string; was: string; scope?: string } | null {
  const said = answerOf(statement);
  const at = said.search(REPLACING);
  if (at <= 0) return null;
  const rest = said.slice(at);
  // The clause ends at its sentence, a colon or a dash: "superseding the earlier Studio A limit of 24: the
  // room now has 18 seats" replaces 24, and 18 is what it says now (27 Nov, a workshop seat limit: every
  // repair "still gave 18"). "10:00" has no space after its colon.
  const end = rest.search(/[.;:](?=\s|$)|\s[—–]\s/);
  let was = end > 0 ? rest.slice(0, end) : rest;
  let now = end > 0 ? said.slice(0, at) + rest.slice(end) : said.slice(0, at);
  const scoped = scopeOf(was);
  if (scoped) was = was.replace(scoped.phrase, ' ').replace(/\s+/g, ' ').trim();
  const cut = was.search(NEW_VALUE);
  if (cut > 0) {
    now = `${now} ${was.slice(cut).trim()}`;
    was = was.slice(0, cut);
  }
  return { now, was, ...(scoped ? { scope: scoped.scope } : {}) };
}

/**
 * Of a fact recorded with the user's words, those PromptMaster did not take
 * from them: every figure must be the user's, and without figures most of its
 * words. The front door's drafter can only add what it was told (figures are
 * checked on the server), but a requirement in words of its own is still its
 * assumption, and is recorded as one.
 */
export function assumedByModel(statement: string, userText: string): boolean {
  const said = userText.toLowerCase().replace(/,/g, '');
  const numbers = (statement.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));
  if (numbers.length) return !numbers.every((n) => said.includes(n));
  const words = (statement.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  return !words.length || words.filter((w) => said.includes(w)).length < Math.max(1, Math.ceil(words.length / 2));
}

/**
 * What a request carries: the current facts, each with its source in words,
 * then the rules the project's folders hand down (Sean, 23 Nov). The
 * project's own come first, so a conflict check's F1, F2, … name the same
 * project facts with or without folders (`factCitedAs`).
 */
export type RequestFact = NonNullable<PMInput['facts']>[number];

export function factsForRequest(facts: readonly ProjectFact[] | undefined, inherited?: Inherited | null): RequestFact[] {
  const byId = new Map((facts ?? []).map((f) => [f.id, f]));
  const replacing = projectReplacements(inherited);
  const unresolved = unresolvedProjectFacts(inherited);
  const own = currentFacts(facts)
    .slice(-MAX_FACTS_SENT)
    .map((f) => {
      // The value it replaced rides with it, so every prompt is told what is
      // no longer true rather than left to reconcile two dates (8 Oct).
      // A correction to a figure only the brief stated names it in its own
      // words, with no earlier fact to point at (18 Oct, Ridgeway).
      const replaced = (f.supersedes ? byId.get(f.supersedes)?.statement : undefined) ?? namedReplaced(f.statement);
      // A folder's default this project replaces: still true where it applies, not here.
      const rule = replacing.get(f.id);
      return {
        statement: f.statement, subject: f.subject ?? '', kind: f.kind, source: factSource(f),
        ...(replaced ? { replaces: replaced } : {}),
        ...(f.origin === 'model_assumed' || f.origin === 'policy' ? { origin: f.origin } : {}),
        ...(rule ? { replaces_default: `${rule.fact.statement} (the default of ${levelWords(rule.level)})` } : {}),
        // Disagrees with a folder's rule, and the user has not chosen yet (Sean, 23 Nov).
        ...(unresolved.get(f.id) ? { unresolved_with: unresolved.get(f.id) } : {}),
      };
    });
  return [...own, ...inheritedForRequest(inherited).facts];
}

/**
 * A decision made on an approval, or the fact standing where one stood (12
 * Nov). Its wording describes options: "Option A: take the carrier's 20 units
 * for $2,400…". Choosing B instead does not make the carrier's quote untrue,
 * and every stage rightly goes on stating it. When a decision made again began
 * to supersede the earlier one, the figures of the option not chosen were
 * read as values a repair must remove: on production the repairs of two
 * stages failed on "$2,400" and the run ended failed. Whether a text follows
 * the new decision is read from the text, not from its figures.
 */
export function replacesADecision(f: Pick<ProjectFact, 'source_ref' | 'supersedes'>, byId: ReadonlyMap<string, Pick<ProjectFact, 'source_ref' | 'supersedes'>>): boolean {
  const decides = (x: Pick<ProjectFact, 'source_ref'> | undefined) => typeof (x?.source_ref as { criterion_id?: unknown } | null | undefined)?.criterion_id === 'string';
  if (decides(f)) return true;
  let earlier = f.supersedes ? byId.get(f.supersedes) : undefined;
  for (let hops = 0; earlier && hops < 20; hops += 1) {
    if (decides(earlier)) return true;
    earlier = earlier.supersedes ? byId.get(earlier.supersedes) : undefined;
  }
  return false;
}

/**
 * The values the user's fact changes made untrue: for each current fact that
 * superseded another, what the old one stated that the new one does not.
 * A repair must not leave any of these in place (D2, 8 Oct).
 */
export function supersededFactValues(
  facts: readonly ProjectFact[] | undefined,
  /** Rules a folder hands down that are in force here: what they state is still true (L-318). */
  inheritedStatements: readonly string[] = []
): SupersededValue[] {
  const byId = new Map((facts ?? []).map((f) => [f.id, f]));
  const current = currentFacts(facts);
  // A value another current fact still states is still true, whatever was
  // replaced: "as of November 7" moved to November 8, but "reconciliation
  // finished November 7" stands, and every repair of Output failed on it
  // (15 Oct, HARBOR: "the new version still states November 7").
  // What each fact states now: not the earlier value it names as replaced.
  // An answer's question is not what it states: an old value it mentions is not kept alive by it.
  const live: { fact: ProjectFact | null; values: ReturnType<typeof factValues> }[] = [
    ...current.map((f) => ({ fact: f, values: factValues(replacedClause(f.statement)?.now ?? answerOf(f.statement)) })),
    ...inheritedStatements.map((st) => ({ fact: null, values: factValues(replacedClause(st)?.now ?? st) })),
  ];
  const stated = (v: SupersededValue, except: (l: (typeof live)[number]) => boolean) =>
    live.some((l) => !except(l) && l.values[v.kind].includes(v.value));
  return current.flatMap((f) => {
    // A choice between options changes no value: the other option's figures are still true.
    if (replacesADecision(f, byId)) return [];
    const old = f.supersedes ? byId.get(f.supersedes) : undefined;
    if (old) {
      // A replacement limited to one person replaces the old value for them alone (L-318).
      const scope = scopeOf(answerOf(f.statement))?.scope;
      // What the earlier fact stated as current against what this one does: "changed from March 9 to March 11"
      // after "changed from March 5 to March 9" replaces March 9, never the March 5 the earlier change had already
      // moved from (L-495, a client's Lakeside: March 5 was also the crew's notice deadline, and every repair failed).
      const newClause = replacedClause(f.statement);
      return supersededValues(replacedClause(old.statement)?.now ?? old.statement, newClause?.now ?? f.statement)
        .map((v) => ({ ...v, was: old.statement, now: f.statement, ...(newClause ? { stated: newClause.now } : {}) }))
        .map((v) => (scope ? { ...v, scope } : v))
        .filter((v) => v.scope || !stated(v, () => false));
    }
    // "…to $27 million, superseding the earlier $30 million": the brief's
    // $30 million is what a repair must not leave (18 Oct, Ridgeway).
    const clause = replacedClause(f.statement);
    if (!clause) return [];
    return supersededValues(withoutPlaces(clause.was), clause.now)
      .map((v) => ({ ...v, now: f.statement, stated: clause.now, ...(clause.scope ? { scope: clause.scope } : {}) }))
      // A scoped replacement leaves the old value true for everyone else; it is checked only where the text is
      // about the one person. An earlier fact about the same thing is what the clause replaces: "Studio A holds
      // 24 people" does not keep 24 alive beside "superseding the earlier Studio A limit of 24" (27 Nov). One
      // about something else still does ("reconciliation finished November 7", HARBOR).
      .filter((v) => v.scope || !stated(v, (l) => l.fact === f || (l.fact !== null && earlier(l.fact, f) && sameSubject(clause.was, l.fact.statement))));
  });
}

const earlier = (a: Pick<ProjectFact, 'created_at'>, b: Pick<ProjectFact, 'created_at'>) => Date.parse(a.created_at) < Date.parse(b.created_at);

/**
 * A replaced clause without the ids that say where the old value sat: "the Week 6 Friday launch target
 * in D1" replaces a date, and D1 stands (27 Nov, a peer's Alder rerun: every current mention of D1 was
 * read as left behind and the repair stopped). An id after "in", "of", "under", "from" or "within" is
 * the record holding the value; "supersedes CAL-01 for Alex" still replaces CAL-01.
 */
export function withoutPlaces(was: string): string {
  return was.replace(
    /\b(?:in|of|under|from|within|per)\s+(?:(?:the|decision|rule|fact|record|item|section|row|clause)\s+){0,2}[A-Z]{1,8}-?\d{1,4}[A-Za-z]?(?![\p{L}\p{N}]|-[\p{L}\p{N}])/gu,
    ' '
  );
}

/** Words that name what a clause is about, not that it replaces something or how. */
const NOT_A_SUBJECT = new Set(['earlier', 'previous', 'previously', 'former', 'formerly', 'replacing', 'replaces', 'replaced', 'superseding', 'supersedes', 'superseded', 'instead', 'rather', 'longer', 'changed', 'from', 'with', 'that', 'this', 'than', 'were', 'limit', 'total', 'value', 'figure', 'number']);

/** Whether an older fact is about what a replacing clause names: a word of four or more letters in common. */
function sameSubject(was: string, statement: string): boolean {
  const words = (t: string) => new Set((t.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !NOT_A_SUBJECT.has(w)));
  const a = words(was);
  for (const w of words(statement)) if (a.has(w)) return true;
  return false;
}

/** "the earlier $30 million for the same quarter": the clause a fact says it replaces, without its leading word. */
function namedReplaced(statement: string): string | undefined {
  const word = answerOf(statement).match(REPLACING)?.[0] ?? '';
  const was = replacedClause(statement)?.was.slice(word.length).replace(/^[\s,:]+/, '').trim();
  return was && /\d/.test(was) ? was : undefined;
}

/**
 * The facts as one text, for the change check: a fact added, changed or
 * retired is a change to the brief like an edit of its context (C1).
 */
export function factsText(facts: readonly ProjectFact[] | undefined): string {
  return currentFacts(facts).map(factLine).join('\n');
}

/** One fact's line in `factsText`. */
export function factLine(f: ProjectFact): string {
  return `- ${f.kind === 'requirement' ? 'Requirement: ' : ''}${f.subject ? `${f.subject}: ` : ''}${f.statement}`;
}

/** Superseded and retired facts, newest first: the history. */
export function retiredFacts(facts: readonly ProjectFact[] | undefined): ProjectFact[] {
  return (facts ?? []).filter((f) => f.retired_at).reverse();
}

/**
 * The documents attached to the project, as their text in the project context
 * ("### From <file>" sections, written when a PDF or Word file is attached).
 */
export function attachedDocuments(context: string | undefined): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  const parts = (context ?? '').split(/^### From (.+)$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const text = (parts[i + 1] ?? '').trim();
    if (text) out.push({ name: parts[i].trim(), text });
  }
  return out;
}

/** Attached documents whose facts are not on record yet (L-51). */
export function documentsAwaitingFacts(project: Pick<Project, 'context' | 'facts'>): boolean {
  const recorded = new Set(
    currentFacts(project.facts)
      .filter((f) => f.source_kind === 'file' && typeof f.source_ref?.name === 'string')
      .map((f) => f.source_ref.name as string)
  );
  return attachedDocuments(project.context).some((d) => !recorded.has(d.name));
}

/**
 * The fact a conflict check cites as "F3". The check numbers the facts it is
 * sent, in the order `factsForRequest` sends them, skipping blank statements
 * (`fact_sources` in backend/promptmaster/conflicts.py). Null when the id is
 * not one of those, or the statement no longer matches what was cited.
 */
export function factCitedAs(id: string, citedText: string, facts: readonly ProjectFact[] | undefined): ProjectFact | null {
  const m = /^F(\d+)$/.exec(id.trim());
  if (!m) return null;
  const sent = currentFacts(facts).slice(-MAX_FACTS_SENT).filter((f) => f.statement.trim());
  const fact = sent[Number(m[1]) - 1];
  if (!fact) return null;
  const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
  return norm(fact.statement).slice(0, 2_000) === norm(citedText) ? fact : null;
}
