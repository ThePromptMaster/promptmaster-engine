/**
 * Questions the side chat offers before the user types. Pure; no model call.
 *
 * The client wanted a chat that "knows when it's directed", like Copilot
 * (3 Oct call): one that opens on the question the page is posing rather than
 * on a blank box. Derived from what the stage holds, so the same page always
 * offers the same questions, and at most three.
 */

import type { StageRenderer } from './types';
import { translate, type Vars } from '@/lib/i18n/translate';

/** The words for a key in the interface's language; English unless the caller says otherwise. */
export type Say = (key: string, vars?: Vars) => string;
const english: Say = (key, vars) => translate('en', key, vars);

export interface StarterInput {
  renderer: StageRenderer;
  stageLabel: string;
  hasContent: boolean;
  /** Rows on a table stage nobody has decided yet. */
  openRows: number;
  /** Labels of required exit criteria still open. */
  requiredOpen: string[];
  nextStageLabel: string | null;
}

export const STARTERS_MAX = 3;

/** In the interface's language (24 Oct: they were the one part of the side chat left in English). */
export function starterQuestions(input: StarterInput, t: Say = english): string[] {
  const { renderer, stageLabel, hasContent, openRows, requiredOpen, nextStageLabel } = input;
  const out: string[] = [];

  if (!hasContent) {
    out.push(t('starter.produce', { stage: stageLabel }));
  } else if (renderer === 'review' || renderer === 'list') {
    if (openRows > 0) {
      out.push(t('starter.openRows', { count: openRows }));
      out.push(t('starter.summarise'));
    } else {
      out.push(t('starter.tableWrong'));
    }
  } else if (renderer === 'outline') {
    out.push(t('starter.outlineCovers'));
    out.push(t('starter.outlineWeakest'));
  } else if (renderer === 'long_form') {
    out.push(t('starter.chapterWork'));
    out.push(t('starter.chaptersContradict'));
  } else {
    out.push(t('starter.weakest'));
    out.push(t('starter.objective'));
  }

  // The open criterion is said as not met: "(An output exists)" beside a chat
  // saying "There is no draft here yet" read as a contradiction (14 Oct, Sean).
  // With nothing drafted, the first question already asks what it should hold.
  const open = hasContent ? requiredOpen : requiredOpen.filter((l) => !/(?:output|draft|artifact|text).*exists?/i.test(l));
  if (open.length > 0) {
    // Lower-cased to run on in English ("Not yet: an output exists"); other languages keep the label as it is.
    const criterion = t === english && !/^I\b/.test(open[0]) ? open[0][0].toLowerCase() + open[0].slice(1) : open[0];
    out.push(t('starter.stillNeeds', { criterion }));
  } else if (nextStageLabel) {
    out.push(t('starter.ready', { stage: nextStageLabel }));
  }

  return out.slice(0, STARTERS_MAX);
}

/** The outline questions, in the order they are offered next. */
const OUTLINE_NEXT = [
  'starter.outlineCovers',
  'starter.outlineWeakest',
  'starter.outlineMissing',
  'starter.outlineOrder',
  'starter.outlineOverlap',
  'starter.outlineSplit',
] as const;

/** How many questions are offered after a reply. */
export const NEXT_MAX = 3;

const asWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * What the user could ask next on an outline stage, after a reply (Sean, 8 Dec: "when in outline mode, a
 * suggestion of what the next prompt could be"). Pure; no model call. The outline questions not yet asked,
 * two at a time, then what the stage still needs or whether it is ready to move on; an empty outline is
 * asked what it should hold. Nothing on any other stage, and nothing asked already.
 */
export function nextQuestions(input: StarterInput, asked: readonly string[], t: Say = english): string[] {
  if (input.renderer !== 'outline') return [];
  const done = new Set(asked.map(asWords));
  const fresh = (q: string) => !done.has(asWords(q));
  const pool = input.hasContent ? OUTLINE_NEXT.map((key) => t(key)) : [t('starter.produce', { stage: input.stageLabel })];
  const out = pool.filter(fresh).slice(0, NEXT_MAX - 1);
  // The stage's own last line, as the starters end: what it still needs, or whether it is ready.
  const closing = starterQuestions(input, t).at(-1);
  if (closing && fresh(closing) && !out.includes(closing) && !pool.includes(closing)) out.push(closing);
  return out.slice(0, NEXT_MAX);
}
