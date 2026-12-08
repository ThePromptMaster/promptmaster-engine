/**
 * Which finished work used a fact (7 Oct, L-52).
 *
 * A changed fact used to reopen whatever one model call judged had relied on
 * it — whole stages, named by a summary. When a fact is changed or taken out,
 * what used it can be found in the text itself: the sentences that state its
 * figures, or most of its words. Those stages are reopened, each with the
 * sentence that used the old value, and nothing else is. No model call; the
 * repair is told the exact claim to correct.
 *
 * A fact that is only added has no old value to find; whether it matters to
 * work that never mentioned it is still a judgment (`assess-change`).
 */

import type { ProjectFact } from '@/types/project';
import { describeValue, factValues, leftoverMentions, supersededValues, type FactValues } from './fact-values';
import { answerOf, replacedClause, withoutPlaces } from './facts';
import { statedStages } from './stated-stages';

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const WORD = /[a-z]{5,}/g;
/** A fact without figures is used by a sentence holding this share of its longer words. */
const WORD_SHARE = 0.6;

function sentences(text: string): string[] {
  return text
    .replace(/\\n|\n/g, ' \n ')
    // Not after an abbreviated month: "Nov. 12" is one date, not two sentences.
    .split(/(?<=[.!?;])(?<!\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.)\s+|\s*\n\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function numbers(text: string): string[] {
  return (text.match(NUMBER) ?? []).map((n) => n.replace(/,/g, '')).filter((n) => n.length > 0);
}

/**
 * A source's id as a fact cites it: OPS-02, BANK-04, CITY-01, CAL-03, FIRM-01
 * (letters, a hyphen, digits). Not a file or item name like S4, N8 or B2: those
 * name what the work is about, not where a statement came from.
 */
const SOURCE_ID = /(?<![\p{L}\p{N}-])[A-Z]{2,8}-\d{1,4}[A-Za-z]?(?![\p{L}\p{N}-])/gu;

/** The source ids a text cites, as written. */
export function sourceIds(text: string): string[] {
  return [...new Set(text.match(SOURCE_ID) ?? [])];
}

/** The first sentence of `text` that uses the fact, or null. */
export function sentenceUsingFact(text: string, statement: string): string | null {
  return sentenceUsingValues(text, statement) ?? sentenceCitingSource(text, statement);
}

/**
 * A sentence that cites a source the changed fact cites (L-316, 27 Nov; Sean,
 * payroll cutover: the bank's correction and the first completion report changed,
 * and the Source log, which paraphrases each source beside its id, was never
 * reopened, so it went on lacking the two newest sources while it said Complete).
 * What cites the source relied on what it said.
 */
function sentenceCitingSource(text: string, statement: string): string | null {
  const ids = sourceIds(statement);
  if (!ids.length) return null;
  // The sentence that says most about it: a bare `"id": "OPS-01",` line of a table's rows quotes
  // nothing the user can read (27 Nov, production pass).
  let best: string | null = null;
  let bestWords = -1;
  for (const sentence of sentences(text)) {
    const cited = sourceIds(sentence);
    if (!ids.some((id) => cited.includes(id))) continue;
    const words = (sentence.match(/\p{L}{3,}/gu) ?? []).filter((w) => !/^(?:id|ids)$/i.test(w)).length;
    if (words >= 4) return sentence.slice(0, 300);
    if (words > bestWords) {
      best = sentence;
      bestWords = words;
    }
  }
  return best ? best.slice(0, 300) : null;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
};
/**
 * Number words as figures (L-404, a client's Willow Room reversal, 3 Dec): "Exactly four tables … at most
 * six people per table" was retired and the plan said "4 tables × 6", so no stage was found to use it.
 * "one" stays a word: it is too often not a count.
 */
export function withDigits(text: string): string {
  return text.replace(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred)\b/gi, (w) => String(NUMBER_WORDS[w.toLowerCase()]));
}

function sentenceUsingValues(text: string, given: string): string | null {
  // What the fact stated, not what it said it replaced: "This replaces the three-table limit" is no figure
  // a stage built on it uses (L-404).
  const statement = replacedClause(given)?.now ?? given;
  // A date or an amount of money is matched however it is written ("Nov 12",
  // "12 November", "$12.00"), and on its own: "launches Nov 12" uses "Launch
  // date: November 12, 2026" without repeating the year (8 Oct, TeamNotes).
  const distinctive = factValues(statement);
  if (distinctive.dates.length || distinctive.money.length) {
    for (const sentence of sentences(text)) {
      const found = factValues(sentence);
      if (distinctive.dates.some((d) => found.dates.includes(d)) || distinctive.money.some((m) => found.money.includes(m))) {
        return sentence.slice(0, 300);
      }
    }
    return null;
  }
  const figures = numbers(withDigits(statement));
  const words = [...new Set(statement.toLowerCase().match(WORD) ?? [])];
  for (const sentence of sentences(text)) {
    const plain = withDigits(sentence).replace(/,/g, '');
    const lower = sentence.toLowerCase();
    if (figures.length) {
      // Every figure of the fact, and at least one of its words, so "7" alone is not a match.
      if (figures.every((n) => new RegExp(`(?<![\\d.])${n.replace('.', '\\.')}(?![\\d])`).test(plain)) && (words.length === 0 || words.some((w) => lower.includes(w)))) {
        return sentence.slice(0, 300);
      }
    } else if (words.length >= 2 && words.filter((w) => lower.includes(w)).length >= Math.ceil(words.length * WORD_SHARE)) {
      return sentence.slice(0, 300);
    }
  }
  return null;
}

export interface StageText {
  stage_id: string;
  label: string;
  text: string;
}

/** The finished stages that used any of the removed facts, each with the sentence that did. */
export function stagesUsingFacts(removed: readonly string[], stages: readonly StageText[]): { stage_id: string; reason: string }[] {
  const out: { stage_id: string; reason: string }[] = [];
  for (const stage of stages) {
    for (const fact of removed) {
      const used = sentenceUsingFact(stage.text, fact);
      if (used) {
        out.push({ stage_id: stage.stage_id, reason: `It states "${fact}", which changed: "${used}"` });
        break;
      }
    }
  }
  return out;
}

/**
 * The stages, drafts in progress among them, that still state a value an added fact names as replaced
 * ("15 participant seats, replacing the earlier figure of 20"), each with the sentence (L-396, 1 Dec
 * second pass, Birch Room rebuild: a quick answer is a draft in progress, so the fact reopened nothing,
 * and the answer kept 20 seats and 40 in total with nothing saying so). Read in code, as a repair's
 * leftovers are.
 */
function replacedBy(added: readonly string[]) {
  return added.flatMap((statement) => {
    const clause = replacedClause(statement);
    if (!clause) return [];
    return supersededValues(withoutPlaces(clause.was), clause.now).map((v) => ({ ...v, now: statement, stated: clause.now, ...(clause.scope ? { scope: clause.scope } : {}) }));
  });
}

/** Every sentence of `text` that still states a value one of `added` names as replaced (L-430). */
export function sentencesStatingReplaced(added: readonly string[], text: string): string[] {
  const replaced = replacedBy(added);
  if (!replaced.length || !text.trim()) return [];
  return [...new Set(leftoverMentions(text, replaced).map((l) => l.sentence))];
}

export function stagesStatingReplaced(added: readonly string[], stages: readonly StageText[]): { stage_id: string; reason: string }[] {
  const replaced = replacedBy(added);
  if (!replaced.length) return [];
  return stages.flatMap((stage) => {
    const [left] = leftoverMentions(stage.text, replaced);
    if (!left) return [];
    const fact = left.value.now.replace(/^[-*]\s+/, '').trim();
    return [{ stage_id: stage.stage_id, reason: `It still states ${describeValue(left.value)}, which "${fact}" replaces: "${left.sentence.slice(0, 240)}"` }];
  });
}

/**
 * The stages a new requirement names, each with it (L-405, a client's Maple Room, 3 Dec): "In both
 * Setup plan and Final handoff, label that milestone 'Room setup complete'" reopened only Setup plan,
 * and Go asked to approve a Final handoff that still said "Setup finished by". A name of two words or
 * more is found in any case; a one-word name only as written, not starting the sentence. A statement
 * that lists the workflow's stages or asks for a new one is about the workflow, not these stages.
 */
export function stagesNamedIn(added: readonly string[], stages: readonly StageText[]): { stage_id: string; reason: string }[] {
  // An answer is read without the question it quotes (8 Dec, production, a two-scene book: "No… close the
  // record on the text as it stands" reopened Critique and Editing, which only Go's question named).
  const about = added.map(answerOf).filter((statement) => statedStages(statement).length < 2 && !/\b(?:insert|add|create)\b[^.]*\b(?:after|before|between)\b/i.test(statement));
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return stages.flatMap((stage) => {
    const label = stage.label.trim();
    if (!label || !stage.text.trim()) return [];
    const many = label.split(/\s+/).length > 1;
    const re = many ? new RegExp(`(?<![\\p{L}])${esc(label)}(?![\\p{L}])`, 'iu') : new RegExp(`(?<=[\\p{L},;:"“(]\\s+)${esc(label)}(?![\\p{L}])`, 'u');
    const statement = about.find((st) => re.test(st));
    return statement ? [{ stage_id: stage.stage_id, reason: `Your requirement names ${label}: "${statement.slice(0, 240)}"` }] : [];
  });
}

/** The fact statements in a facts text (`factsText`): one per "- " line. */
export function statementsOf(factsText: string): string[] {
  return factsText
    .split('\n')
    .map((l) => l.replace(/^- (Requirement: )?/, '').trim())
    .filter(Boolean);
}

/**
 * Whether a changed fact only rewords the one it replaced: every date, amount,
 * weekday, time, limit and number the same (27 Nov, production pass of Sean's
 * test design, change 4: "a fact restated in different words with the same
 * meaning; nothing should change"). The old fact's values are still true, so
 * finding them in the work says nothing about it: "$410 per person per day",
 * restated, reopened the Budget and the plan, and the plan was rewritten.
 * Whether the new words matter is judged, as for an added fact. A fact with no
 * values is never only reworded: its words are what the work uses.
 */
export function rewordedOnly(was: string, now: string | undefined): boolean {
  if (!now) return false;
  const a = factValues(was);
  const b = factValues(now);
  const kinds = Object.keys(a) as (keyof FactValues)[];
  if (!kinds.some((k) => a[k].length)) return false;
  return kinds.every((k) => a[k].length === b[k].length && a[k].every((v) => b[k].includes(v)));
}

/** The statement that replaced `was` (a line of `statementsOf`), found by `supersedes`; undefined when none. */
export function replacementOf(was: string, facts: readonly ProjectFact[]): string | undefined {
  const line = (f: ProjectFact) => `${f.subject ? `${f.subject}: ` : ''}${f.statement}`;
  const old = [...facts].reverse().find((f) => f.retired_at && line(f) === was);
  const now = old ? facts.find((f) => f.supersedes === old.id && !f.retired_at) : undefined;
  return now ? line(now) : undefined;
}

/** A decision's id: one capital letter and its number, "Q9", "D7", "A4", "S7". */
const DECISION_ID = /(?<![\p{L}\p{N}-])([A-Z])(\d{1,3})(?![\p{L}\p{N}]|-\p{L})/gu;
/** What may stand before the id a fact introduces: its start, a sentence's start, "decision", or a short dated lead-in. */
const INTRODUCES = /(?:^\s*|[.;:]\s+|\bdecisions?\s+|^[^.\n]{0,40},\s*)$/i;

export interface DecisionId {
  id: string;
  letter: string;
  n: number;
}

/**
 * The decisions a fact records, by the ids it introduces (28 Nov, Sean, Quartz; L-338):
 * "Simulated Dec 8, Q9. The director authorizes …", "Confirmed decision Q2: …", "D7: The
 * director withdraws D6 …", "Decision A3, simulated Jan 8: …". An id it only mentions later
 * ("… quotes the authorization from Q9") is not one it records.
 */
export function decisionIdsOf(statement: string): DecisionId[] {
  const out: DecisionId[] = [];
  for (const m of statement.matchAll(DECISION_ID)) {
    const before = statement.slice(0, m.index);
    const after = statement.slice((m.index ?? 0) + m[0].length);
    if (!INTRODUCES.test(before) || !/^(?:[.:,;)\s—–]|$)/.test(after)) continue;
    if (!out.some((d) => d.id === m[0])) out.push({ id: m[0], letter: m[1], n: Number(m[2]) });
  }
  return out;
}

/** The numbers a text cites in one series: "Q1", "Q3" and a range "Q1–Q8" (both ends). */
export function seriesCited(text: string, letter: string): Set<number> {
  const out = new Set<number>();
  const one = new RegExp(String.raw`(?<![\p{L}\p{N}-])${letter}(\d{1,3})(?![\p{L}\p{N}])`, 'gu');
  for (const m of text.matchAll(one)) out.add(Number(m[1]));
  return out;
}

/**
 * The stages a new decision belongs in (L-338): a stage that records earlier decisions of the
 * same series and not this one. Sean, Quartz: "Brief v5 still lacked Q9 and Q10", while the
 * brief restated Q1–Q8 and still said the Annex move was not approved. Read in code.
 */
export function stagesExtendingSeries(added: readonly string[], stages: readonly StageText[]): { stage_id: string; reason: string }[] {
  const out: { stage_id: string; reason: string }[] = [];
  for (const stage of stages) {
    for (const fact of added) {
      const found = decisionIdsOf(fact).find((d) => {
        const cited = seriesCited(stage.text, d.letter);
        return !cited.has(d.n) && [...cited].filter((n) => n < d.n).length >= 2;
      });
      if (!found) continue;
      const cited = [...seriesCited(stage.text, found.letter)].filter((n) => n < found.n);
      out.push({
        stage_id: stage.stage_id,
        reason: `It records ${found.letter}${Math.min(...cited)}–${found.letter}${Math.max(...cited)}, and ${found.id} was recorded after it: "${fact.slice(0, 220)}"`,
      });
      break;
    }
  }
  return out;
}
