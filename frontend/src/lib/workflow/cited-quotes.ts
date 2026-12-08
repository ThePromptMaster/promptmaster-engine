/**
 * A quote that contradicts the version it cites (L-480). Pure.
 *
 * The client's Willow Room (6 Dec): Final handoff v3 read
 *
 *   **Notice sentence:**
 *   > The Willow Room opens at 9:00 a.m.
 *   **Version approved:** Draft notice — v3
 *
 * while Draft notice v3 says "The Willow Room opens at 11:45 a.m.", and Go asked for the handoff's approval
 * over it. A quote is read as the cited version's text when it sits beside the citation: a block quote next to
 * the line that cites "<Stage> vN", or a quoted sentence on that line, nearest to it. It contradicts it when
 * the cited version has a sentence with the same words and other values (a time, a date, an amount). Anything
 * else is left alone: the history line "Draft notice v1, "…9:00 a.m.", was replaced by … v3, "…11:45 a.m.""
 * pairs each quote with its own version.
 *
 * A block quote with no citation in its own section is read against the one version the whole text cites, when
 * it cites only one (8 Dec, production pass: "## Version approved / **Draft notice v2.**" then "## Approved opening
 * sentence / > The Willow Room opens at 9:00 a.m." passed, a section apart). It is still flagged only when that
 * version has a sentence with the same words and another value.
 */
import type { AuditFinding } from '@/types';
import type { WorkflowTemplate } from './types';

export interface CitedQuoteConflict {
  /** The stage and version the text cites for the quote. */
  stageId: string;
  label: string;
  version: number;
  /** The quote as written, and the cited version's sentence it should match. */
  quote: string;
  says: string;
  /** The values that differ: as quoted, and as the cited version gives them. */
  quoted: string[];
  cited: string[];
  /** The line of the text the quote is on (0-based). */
  line: number;
}

type Bundles = Readonly<Record<string, { versions: readonly { version_number: number; content?: string | null }[] } | undefined>>;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A value: a time, an amount, a date or a figure. */
const VALUE = /(?:[$£€]\s?)?\d[\d,]*(?:[.:]\d+)*(?:\s?(?:a\.m\.|p\.m\.|am|pm|%))?/gi;
const valuesOf = (s: string) => [...s.matchAll(VALUE)].map((m) => m[0].trim().toLowerCase());
const wordsOf = (s: string) => new Set(s.toLowerCase().replace(VALUE, ' ').replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1));

function namesOf(stage: WorkflowTemplate['stages'][number]): string[] {
  return [...new Set([stage.label, stage.short_label].filter((x): x is string => Boolean(x && x.trim().length >= 4)).map((x) => x.trim()))].sort((a, b) => b.length - a.length);
}

/** Each "<Stage> vN" a line cites, with where it is. */
function citations(line: string, stages: WorkflowTemplate['stages'], self: string): { stageId: string; label: string; version: number; at: number; end: number }[] {
  const out: { stageId: string; label: string; version: number; at: number; end: number }[] = [];
  for (const stage of stages) {
    if (stage.id === self) continue;
    for (const name of namesOf(stage)) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}\\s*(?:[—–-]\\s*)?,?\\s*(?:v|version\\s+)(\\d{1,3})\\b`, 'giu');
      for (const m of line.matchAll(re)) out.push({ stageId: stage.id, label: name, version: Number(m[1]), at: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
      if (out.some((o) => o.stageId === stage.id)) break;
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The cited version's sentence a quote stands for: the same words, and values that differ. */
function counterpart(quote: string, cited: string): { says: string; quoted: string[]; cited: string[] } | null {
  const q = wordsOf(quote);
  const qv = valuesOf(quote);
  if (q.size < 3 || !qv.length) return null;
  const sentences = cited.split(/\n+|(?<=[.!?]["”]?)\s+(?=[A-Z"“])/).map((s) => s.replace(/^[>\s*#-]+/, '').replace(/\*\*/g, '').trim()).filter(Boolean);
  for (const s of sentences) {
    const w = wordsOf(s);
    const shared = [...q].filter((x) => w.has(x)).length;
    if (shared / Math.max(q.size, w.size) < 0.8) continue;
    const sv = valuesOf(s);
    if (!sv.length) continue;
    const quoted = qv.filter((v) => !sv.includes(v));
    const said = sv.filter((v) => !qv.includes(v));
    if (quoted.length && said.length) return { says: s, quoted, cited: said };
  }
  return null;
}

const QUOTED = /"([^"\n]{12,400})"|“([^”\n]{12,400})”/g;

export function citedQuoteConflicts(template: Pick<WorkflowTemplate, 'stages'>, bundles: Bundles, stageId: string, text: string): CitedQuoteConflict[] {
  if (!text.trim()) return [];
  const lines = text.split('\n');
  const cites = lines.map((l) => citations(l, template.stages, stageId));
  const heading = (l: string) => /^\s*#/.test(l);
  const out: CitedQuoteConflict[] = [];
  const everyCite = cites.flat().filter((c, k, all) => all.findIndex((x) => x.stageId === c.stageId && x.version === c.version) === k);
  const consider = (quote: string, c: { stageId: string; label: string; version: number }, line: number) => {
    const v = bundles[c.stageId]?.versions.find((x) => x.version_number === c.version);
    if (!v?.content) return;
    const plainQuote = quote.replace(/\*\*/g, '').trim();
    if (v.content.includes(plainQuote)) return;
    const found = counterpart(plainQuote, v.content);
    if (found && !out.some((o) => o.quote === plainQuote && o.stageId === c.stageId && o.version === c.version)) {
      out.push({ stageId: c.stageId, label: c.label, version: c.version, quote: plainQuote, ...found, line });
    }
  };
  lines.forEach((line, i) => {
    // A block quote: the citation on the nearest lines around it, within its section.
    const block = /^\s*>\s*(.+)$/.exec(line);
    if (block) {
      const near: { stageId: string; label: string; version: number }[] = [];
      for (const dir of [-1, 1]) {
        let seen = 0;
        for (let j = i + dir; j >= 0 && j < lines.length && seen < 3; j += dir) {
          if (heading(lines[j])) break;
          if (!lines[j].trim() || /^\s*>/.test(lines[j])) continue;
          seen += 1;
          if (cites[j].length === 1) {
            near.push(cites[j][0]);
            break;
          }
          if (cites[j].length > 1) break;
        }
      }
      const distinct = near.filter((c, k) => near.findIndex((x) => x.stageId === c.stageId && x.version === c.version) === k);
      if (distinct.length === 1) consider(block[1], distinct[0], i);
      else if (!near.length && everyCite.length === 1) consider(block[1], everyCite[0], i);
      return;
    }
    // A quote on a line that cites: the nearest citation before it, else the nearest after it.
    if (!cites[i].length) return;
    for (const m of line.matchAll(QUOTED)) {
      const at = m.index ?? 0;
      const before = cites[i].filter((c) => c.end <= at).at(-1);
      const after = cites[i].find((c) => c.at >= at + m[0].length);
      // Between two citations, the one it follows is its own ("v1, "…", was replaced by … v3, "…"").
      const own = before ?? after;
      if (own) consider(m[1] ?? m[2], own, i);
    }
  });
  return out;
}

export const QUOTE_DIFFERS = 'Quote differs from its source';

/** Each conflict as a check finding: substantive, so it holds an approval of the version (Fix it first). */
export function citedQuoteFindings(conflicts: readonly CitedQuoteConflict[]): AuditFinding[] {
  return conflicts.slice(0, 6).map((c, i) => ({
    id: `cited-quote-${i + 1}`,
    category: QUOTE_DIFFERS,
    summary: `Quotes ${c.quoted.join(', ')} as ${c.label} v${c.version}; ${c.label} v${c.version} says ${c.cited.join(', ')}: "${c.says}"`,
    suggested_change: `Quote ${c.label} v${c.version} word for word: "${c.says}"`,
  }));
}

/**
 * The text with each conflicting quote replaced by the cited version's sentence, in code, on its own line only:
 * the same words quoted elsewhere as history are left as they are.
 */
export function fixCitedQuotes(text: string, conflicts: readonly CitedQuoteConflict[]): { text: string; changed: string[] } {
  const lines = text.split('\n');
  const changed: string[] = [];
  for (const c of conflicts) {
    const at = lines[c.line]?.indexOf(c.quote) ?? -1;
    if (at < 0) continue;
    lines[c.line] = lines[c.line].slice(0, at) + c.says + lines[c.line].slice(at + c.quote.length);
    changed.push(`${c.label} v${c.version}: "${c.says}"`);
  }
  return { text: lines.join('\n'), changed };
}
