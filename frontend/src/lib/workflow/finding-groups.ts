/**
 * A check's findings grouped by the change they come from and the passage they are about (L-395,
 * 29 Nov, Sean's Birch Room: "The check correctly found 30 seats for 34 people, four short, but
 * offered 16 overlapping recommendations and several similarly named Apply buttons. Group findings
 * that come from the same changed assumption and make each Apply button's scope clear."). Pure.
 *
 * Read in code, never by a model. A finding is about a passage when it quotes words of it, or, with no
 * quote found, when one passage alone shares one of its figures and most of its words. It comes from a
 * change of fact when it names the old or the new value with a word of what the fact is about, when it
 * is about the same passage as one that does, or when it is the check of conclusions that the changed
 * facts no longer support (`stale-conclusion-…`) and only one change is on record.
 */
import { factValues, type FactValues, type SupersededValue } from './fact-values';
import { readableMath } from './figure-changes';

export interface FindingLike {
  id: string;
  summary: string;
  suggested_change?: string;
}

export interface FindingPlace {
  /** The passage as a reader sees it; null for findings about no one passage. */
  passage: string | null;
  ids: string[];
}

export interface FindingGroup {
  /** The change these come from: the fact as the user stated it, and its value then and now. */
  change: { statement: string; was: string; now: string | null } | null;
  ids: string[];
  places: FindingPlace[];
}

const QUOTE = /“([^”]{6,})”|"([^"]{6,})"|‘([^’]{6,})’|(?<![A-Za-z])'([^']{6,})'(?![A-Za-z])/g;
const PLAIN = new Set(['that', 'this', 'with', 'from', 'than', 'have', 'there', 'their', 'they', 'into', 'each', 'only', 'more', 'less', 'must', 'should', 'would', 'which', 'what', 'when', 'where', 'while', 'still', 'also', 'some', 'none', 'just', 'says', 'said', 'draft', 'text', 'version', 'state', 'states', 'stated', 'given', 'gives', 'give']);

/** A passage as matched: no markdown marks or LaTeX delimiters, plain quotes, one space, lower case. */
export function plainText(text: string): string {
  return text
    .replace(/\*\*|__|`|\\[()[\]]|\$\$/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\\times/g, '×')
    .replace(/^\s*(?:#+|[-*]|\d+\.)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The passages of a text: its lines, a table row being one line. */
function passagesOf(content: string): { shown: string; plain: string }[] {
  const out: { shown: string; plain: string }[] = [];
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line || /^\|?\s*:?-{2,}/.test(line) || line === '$$') continue;
    const shown = readableMath(line.startsWith('|')
      ? line.split('|').map((c) => c.replace(/\*\*/g, '').trim()).filter(Boolean).join(' | ')
      : line.replace(/\*\*|__|`/g, '').replace(/^\s*(?:#+|[-*]|\d+\.)\s+/, '').trim()).replace(/\s+/g, ' ').trim();
    out.push({ shown, plain: plainText(line) });
  }
  return out;
}

const stems = (text: string) =>
  new Set((text.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !PLAIN.has(w)).map((w) => w.replace(/(?:ing|ed|es|s)$/, '').slice(0, 6)));

const allValues = (v: FactValues) => (['money', 'numbers', 'dates', 'times', 'weekdays', 'limits'] as const).flatMap((k) => v[k].map((x) => `${k}:${x}`));

/** The passage a finding is about, by index, or -1. */
function placeOf(f: FindingLike, passages: readonly { shown: string; plain: string }[]): number {
  for (const m of f.summary.matchAll(QUOTE)) {
    const quote = plainText(m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').replace(/[.…]+$/, '');
    if (quote.length < 6) continue;
    const at = passages.findIndex((p) => p.plain.includes(quote));
    if (at >= 0) return at;
  }
  // No quote found: the one passage that shares a figure and the most words with it.
  const said = `${f.summary} ${f.suggested_change ?? ''}`;
  const figures = new Set(allValues(factValues(said)));
  const words = stems(said);
  if (!figures.size) return -1;
  const scored = passages.map((p, i) => {
    const shared = allValues(factValues(p.shown)).some((x) => figures.has(x));
    const common = [...stems(p.shown)].filter((w) => words.has(w)).length;
    return { i, score: shared && common >= 2 ? common : 0 };
  });
  const top = Math.max(0, ...scored.map((s) => s.score));
  const best = scored.filter((s) => s.score === top && top > 0);
  return best.length === 1 ? best[0].i : -1;
}

/** What a changed fact states now in the value's place: "15" of "15 participant seats, replacing the earlier figure of 20". */
function newValueOf(v: SupersededValue): string | null {
  const sentence = v.now.split(/(?<=[.!?])\s+/).find((s) => s.includes(v.was)) ?? v.now;
  const lead = sentence.slice(0, Math.max(0, sentence.indexOf(v.was)));
  const values = factValues(lead)[v.kind];
  return values.length ? values[values.length - 1] : null;
}

/** Whether a finding names the change's old or new value, with a word of what the fact is about. */
function namesChange(f: FindingLike, v: SupersededValue, now: string | null): boolean {
  const said = `${f.summary} ${f.suggested_change ?? ''}`;
  const values = factValues(said)[v.kind];
  if (!values.includes(v.value) && !(now && values.includes(now))) return false;
  const about = stems(v.stated ?? v.now);
  return [...stems(said)].some((w) => about.has(w));
}

/**
 * The findings in groups, those from a change first, each group's passages in the text's order. Findings
 * from no change are one group with `change: null`. Fewer than two findings from any change: one
 * ungrouped list, still by passage.
 */
export function groupFindings(
  findings: readonly FindingLike[],
  content: string,
  superseded: readonly SupersededValue[]
): FindingGroup[] {
  const passages = passagesOf(content);
  const place = new Map(findings.map((f) => [f.id, placeOf(f, passages)]));
  // One change per old value: a fact that replaced two values is still one change.
  const changes = [...new Map(superseded.map((v) => [v.now, v])).values()];
  const owner = new Map<string, number>();
  changes.forEach((v, ci) => {
    const now = newValueOf(v);
    for (const f of findings) if (!owner.has(f.id) && namesChange(f, v, now)) owner.set(f.id, ci);
  });
  if (changes.length === 1) for (const f of findings) if (!owner.has(f.id) && /^stale-conclusion/.test(f.id)) owner.set(f.id, 0);
  // A finding about the same passage as one from a change is fixed with it.
  for (const f of findings) {
    if (owner.has(f.id)) continue;
    const at = place.get(f.id)!;
    const near = at >= 0 ? findings.find((g) => owner.has(g.id) && place.get(g.id) === at) : undefined;
    if (near) owner.set(f.id, owner.get(near.id)!);
  }
  const byPlace = (ids: readonly string[]): FindingPlace[] => {
    const at = new Map<number, string[]>();
    for (const id of ids) at.set(place.get(id)!, [...(at.get(place.get(id)!) ?? []), id]);
    return [...at.entries()]
      .sort(([a], [b]) => (a < 0 ? 1 : b < 0 ? -1 : a - b))
      .map(([i, list]) => ({ passage: i >= 0 ? passages[i].shown : null, ids: list }));
  };
  const groups: FindingGroup[] = changes
    .map((v, ci) => {
      const ids = findings.filter((f) => owner.get(f.id) === ci).map((f) => f.id);
      return { change: { statement: v.now, was: v.value, now: newValueOf(v) }, ids, places: byPlace(ids) };
    })
    .filter((g) => g.ids.length >= 2);
  const grouped = new Set(groups.flatMap((g) => g.ids));
  const rest = findings.filter((f) => !grouped.has(f.id)).map((f) => f.id);
  return rest.length ? [...groups, { change: null, ids: rest, places: byPlace(rest) }] : groups;
}
