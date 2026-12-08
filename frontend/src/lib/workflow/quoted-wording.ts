/**
 * The wording a finding quotes, compared with other findings and with the text (L-479). Pure.
 */
import { normalised, quotesIn } from '@/lib/evidence/quote-links';
import type { StageItem, StageItemSchema } from './stage-artifact';

/** The comparable form of a quote: lower case, one space, plain quotes, no closing punctuation. */
export const comparable = (q: string) => normalised(q).norm.replace(/^["'\s]+|["'\s.,;:!?…]+$/g, '');

/** What a row says is wrong: its first field, where the finding quotes the text it is about. */
export function findingText(row: StageItem, schema: StageItemSchema): string {
  const key = schema.fields.find((f) => f.key !== 'severity')?.key;
  return key ? String(row[key] ?? '') : '';
}

/**
 * Single-quoted wording: 'like this', or ‘like this’. A finding written inside JSON quotes the text this way
 * (8 Dec hand pass, a test book: every Critique and Continuity row did, so no accepted fix ever read as addressed,
 * and no two stages' findings were found quoting the same words). A mark opens a quote after a space or an opening
 * mark, and closes one before a space or a closing mark, so an apostrophe inside a word ("somebody's") does
 * neither; reading carries on after each closing mark, so the end of one quote never opens the next.
 */
function singleQuoted(text: string): string[] {
  const out: string[] = [];
  const opensAfter = /[\s(\[{"“—–:]/;
  const closesBefore = /[\s.,;:!?)\]}"”—–]/;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if ((c === "'" || c === '‘') && (i === 0 || opensAfter.test(text[i - 1])) && /\S/.test(text[i + 1] ?? '')) {
      let j = i + 1;
      while (j < text.length && text[j] !== '\n' && !((text[j] === "'" || text[j] === '’') && /\S/.test(text[j - 1]) && (j + 1 === text.length || closesBefore.test(text[j + 1])))) j += 1;
      if (j < text.length && text[j] !== '\n') {
        const span = text.slice(i + 1, j);
        if (span.length >= 24 && span.length <= 800) out.push(span);
        i = j + 1;
        continue;
      }
    }
    i += 1;
  }
  return out;
}

/** The wording a finding quotes, comparable; at least 24 characters each. */
export function quotedWording(text: string): string[] {
  return [...new Set([...quotesIn(text), ...singleQuoted(text)].flatMap((q) => q.split(/\s*(?:…|\.\.\.)\s*/)).map(comparable).filter((q) => q.length >= 24))];
}

/** Whether two sets of quoted wording share a passage: one contains the other. */
export function sharesWording(a: readonly string[], b: readonly string[]): boolean {
  return a.some((x) => b.some((y) => x.includes(y) || y.includes(x)));
}

/**
 * An accepted finding whose quoted wording is in none of the text now (L-479): the change it asked for is made,
 * or the passage is gone. The client's Amber Compass: accepted fixes already in the text were listed as open
 * again by the closing review. Not a finding that quotes nothing, nor one still quoting what is there.
 */
export function addressedInText(row: StageItem, schema: StageItemSchema, text: string): boolean {
  if (row.status !== 'accepted' || !text.trim()) return false;
  const wording = quotedWording(findingText(row, schema));
  if (!wording.length) return false;
  const body = comparable(text);
  return wording.every((q) => !body.includes(q));
}
