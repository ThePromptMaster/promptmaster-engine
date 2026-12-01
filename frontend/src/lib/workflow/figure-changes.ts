/**
 * The figures and formulas that changed between an approved version and the current one, each line
 * as it was and as it is (L-394, 29 Nov, Sean's Copper Fern: "Go's approval prompt should link to the
 * comparison, with the changed figures and formulas shown as before → after lines"). Pure.
 *
 * A line is a sentence, a table row or a formula. A line that holds a figure and is gone from the
 * current text is paired with the new line most like it in words (a table row by its first cell, a
 * labelled line by its label), and shown only when its figures differ.
 */

export interface FigureChange {
  before: string;
  after: string;
  /** The figures the approved line had that the current one does not. */
  was: string[];
  /** The figures the current line has that the approved one did not. */
  now: string[];
}

const FIGURE = /[$€£]?\d[\d,]*(?:\.\d+)?(?:\s?(?:%|×|x\b|m\b|bn\b|k\b|million\b|billion\b))?/gi;
const PLAIN = new Set(['the', 'and', 'for', 'are', 'was', 'with', 'from', 'this', 'that', 'each', 'into', 'its', 'has', 'have', 'not', 'but', 'any', 'all']);

/** Inline LaTeX as a reader would write it: "\\frac{16}{3.8}" is "16 / 3.8", "\\text{x}" is "x" (1 Dec, hand pass). */
export function readableMath(text: string): string {
  let out = text;
  for (let i = 0; i < 3; i += 1) out = out.replace(/\\(?:text|mathrm|mathbf|textbf)\{([^{}]*)\}/g, '$1').replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1 / $2');
  return out
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '·')
    .replace(/\\approx/g, '≈')
    .replace(/\\div/g, '÷')
    .replace(/\\(?:le|leq)\b/g, '≤')
    .replace(/\\(?:ge|geq)\b/g, '≥')
    .replace(/\\[,;! ]/g, ' ')
    .replace(/\\[()[\]]|\$\$/g, '');
}

/** A line as a reader sees it: no markdown marks, LaTeX's common operators as symbols. */
function readable(line: string): string {
  return readableMath(line)
    .replace(/\*\*|__|`/g, '')
    .replace(/^#+\s*|^[-*]\s+|^\d+\.\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every line or sentence that states a figure. A table row is one line; its cells are joined. */
function lines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || /^\|?\s*:?-{2,}/.test(line)) continue;
    if (line.startsWith('|')) {
      const cells = line.split('|').map((c) => readable(c)).filter(Boolean);
      if (cells.length) out.push(cells.join(' | '));
      continue;
    }
    for (const sentence of readable(line).split(/(?<=[.!?])\s+(?=[A-Z(])/)) if (sentence.trim()) out.push(sentence.trim());
  }
  return [...new Set(out)].filter((l) => /\d/.test(l));
}

const figures = (line: string) => (line.match(FIGURE) ?? []).map((f) => f.replace(/,/g, '').replace(/\s+/g, '').toLowerCase());
const words = (line: string) => new Set((line.toLowerCase().replace(/[$€£]?\d[\d,.]*/g, ' ').match(/[a-z]{3,}/g) ?? []).filter((w) => !PLAIN.has(w)));
/** What a line is about by its own label: a table row's first cell, or the words before a colon. */
const labelOf = (line: string) => {
  const cut = line.includes(' | ') ? line.indexOf(' | ') : line.indexOf(':');
  return cut > 0 && cut <= 60 ? line.slice(0, cut).toLowerCase().trim() : null;
};

function likeness(a: string, b: string): number {
  const la = labelOf(a);
  if (la && la === labelOf(b)) return 1;
  const wa = words(a);
  const wb = words(b);
  if (!wa.size && !wb.size) return 0.5;
  const shared = [...wa].filter((w) => wb.has(w)).length;
  return shared / Math.max(1, new Set([...wa, ...wb]).size);
}

/** The lines whose figures changed, approved line first, at most `limit` of them, in the current text's order. */
export function figureChanges(before: string, after: string, limit = 8): FigureChange[] {
  if (before === after) return [];
  const was = lines(before);
  const now = lines(after);
  const kept = new Set(now);
  const had = new Set(was);
  const free = now.filter((l) => !had.has(l));
  const out: (FigureChange & { at: number })[] = [];
  for (const old of was.filter((l) => !kept.has(l))) {
    let best = -1;
    let score = 0;
    free.forEach((l, i) => {
      const s = likeness(old, l);
      if (s > score) {
        score = s;
        best = i;
      }
    });
    if (best < 0 || score < 0.5) continue;
    const next = free.splice(best, 1)[0];
    const a = figures(old);
    const b = figures(next);
    const gone = a.filter((f) => !b.includes(f));
    const came = b.filter((f) => !a.includes(f));
    if (!gone.length && !came.length) continue;
    out.push({ before: old, after: next, was: [...new Set(gone)], now: [...new Set(came)], at: now.indexOf(next) });
  }
  return out
    .sort((x, y) => x.at - y.at)
    .slice(0, limit)
    .map((c) => ({ before: c.before, after: c.after, was: c.was, now: c.now }));
}
