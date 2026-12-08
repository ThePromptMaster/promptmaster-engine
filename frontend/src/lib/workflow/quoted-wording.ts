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

/** The wording a finding quotes, comparable; at least 24 characters each. */
export function quotedWording(text: string): string[] {
  return [...new Set(quotesIn(text).flatMap((q) => q.split(/\s*(?:…|\.\.\.)\s*/)).map(comparable).filter((q) => q.length >= 24))];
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
