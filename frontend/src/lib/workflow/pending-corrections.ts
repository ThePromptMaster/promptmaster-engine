/**
 * A correction a check accepted, still not in the text it corrects (L-505). Pure.
 *
 * The client's Cedar Span, 9 Dec: Check dates accepted "Replace 'so 1 June is four weekdays on from Wednesday'
 * with 'so 1 June is four days on from Wednesday'", and its approval read "I agree the step dates are correct once
 * the accepted fixes are applied". Nothing applied it: accepted findings were carried only into a lone manuscript.
 * Step dates v1 kept the old wording, the project finished, and every record read Ready. "The target should show
 * the correction as pending wherever readiness is displayed."
 *
 * Read in code: an accepted row whose suggested change quotes wording the stage it checks still holds, word for
 * word. A row that names no wording, or whose wording is gone, is not pending.
 */
import { effectiveRenderer, parseItems, positiveVerdict, type StageItem } from './stage-artifact';
import { isSuperseded } from './superseded-rows';
import type { StageDefinition, WorkflowTemplate } from './types';

export interface PendingCorrection {
  /** The stage whose text still holds the old wording. */
  stageId: string;
  /** The check that accepted it, and its version. */
  fromStageId: string;
  fromLabel: string;
  fromVersion: number;
  rowId: string;
  /** The wording to change, as the stage holds it. */
  old: string;
  /** What it becomes; null when the row only says to take it out. */
  replacement: string | null;
  /** Accepted by the user, not by Go under the routine policy. */
  byUser: boolean;
  /** `<check stage>:<row id>`, so a repair carries each one once. */
  key: string;
}

/** Quoted passages, straight or curly quotes, at least eight characters. */
const QUOTED = /["“”]([^"“”]{8,600})["“”]/g;
/**
 * Single-quoted passages: the quote opens after a space or the start and closes before a space or punctuation, so
 * an apostrophe inside a word ("Step 2's") never opens or closes one. 11 Dec hand pass, Cedar rebuild: Check dates
 * wrote "In the Step 2 sentence, replace 'starts on Thursday 3 June 2026' with 'starts on Wednesday 3 June 2026'."
 */
const SINGLE_QUOTED = /(?:^|[\s(:,;])['‘]([^'‘’\n]{8,600}?)['’](?=$|[\s.,;:)!?])/g;

/** Text as compared: markdown emphasis off, curly quotes straight, one space between words. */
export function normalised(text: string): string {
  return text
    .replace(/\*\*|__/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The wording a suggested change replaces, and what with: "Replace "X" with "Y"", "Change "X" to "Y"",
 * ""X" → "Y"", or "Delete "X"". Null when it quotes nothing to replace.
 */
export function replacementIn(suggested: string | null | undefined): { old: string; replacement: string | null } | null {
  const text = (suggested ?? '').trim();
  if (!text) return null;
  const double = [...text.matchAll(QUOTED)];
  const quotes = (double.length ? double : [...text.matchAll(SINGLE_QUOTED)]).map((m) => m[1].trim().replace(/[.,;:]$/, ''));
  if (!quotes.length) return null;
  if (quotes.length >= 2 && /\b(?:replace|change|reword|rewrite|amend|correct)\b[\s\S]*\b(?:with|to|into|by)\b|→|->/i.test(text)) {
    return { old: quotes[0], replacement: quotes[1] };
  }
  if (/^\s*(?:delete|remove|drop|cut|strike)\b/i.test(text)) return { old: quotes[0], replacement: null };
  return null;
}

/** The stages a check's correction may be for: the one it checks first, then every earlier stage that writes text. */
function candidates(template: Pick<WorkflowTemplate, 'stages'>, check: StageDefinition): StageDefinition[] {
  // As `reviewedStage` reads it (context.ts imports this module): the nearest earlier stage that writes text.
  const at = template.stages.findIndex((s) => s.id === check.id);
  const earlier = template.stages.slice(0, Math.max(0, at)).reverse();
  const reviewed = earlier.find((s) => s.renderer === 'prose' || s.renderer === 'long_form');
  // A review of chapters carries its accepted findings by the manuscript's own path.
  if (reviewed?.renderer === 'long_form' || template.stages.slice(0, Math.max(0, at)).some((s) => s.renderer === 'long_form')) return [];
  return earlier.filter((s) => s.renderer === 'prose');
}

/**
 * Every accepted correction still waiting to be made, oldest check first. A manuscript's are left to the
 * manuscript's own path (`fixesToCarry`), and a stage that is skipped is never a target.
 */
export function pendingCorrections(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Readonly<Record<string, { versions: readonly { content: string; version_number: number }[] } | undefined>>,
  skipped: ReadonlySet<string> = new Set(),
  /** Stages kept as written (an original held for reviewer comments): a check's findings on them are reported only. */
  kept: ReadonlySet<string> = new Set()
): PendingCorrection[] {
  const out: PendingCorrection[] = [];
  for (const check of template.stages) {
    if (effectiveRenderer(check) !== 'review' || skipped.has(check.id)) continue;
    const head = bundles[check.id]?.versions.at(-1);
    const rows = parseItems(head?.content) ?? [];
    for (const row of rows) {
      if (!isPending(row)) continue;
      const change = replacementIn(row.suggested_change);
      if (!change) continue;
      const old = normalised(change.old);
      const target = candidates(template, check).find((s) => !skipped.has(s.id) && normalised(bundles[s.id]?.versions.at(-1)?.content ?? '').includes(old));
      if (!target || kept.has(target.id)) continue;
      out.push({
        stageId: target.id,
        fromStageId: check.id,
        fromLabel: check.label,
        fromVersion: head?.version_number ?? 0,
        rowId: row.id,
        old: change.old,
        replacement: change.replacement,
        byUser: row.status_source === 'user',
        key: `${check.id}:${row.id}`,
      });
    }
  }
  return out;
}

function isPending(row: StageItem): boolean {
  return row.status === 'accepted' && row.status_source !== 'proposed' && !isSuperseded(row) && !positiveVerdict(row);
}

/** The pending corrections on one stage, grouped by the check that accepted them. */
export function correctionsOn(list: readonly PendingCorrection[], stageId: string): PendingCorrection[] {
  return list.filter((c) => c.stageId === stageId);
}

/** "correction accepted in Check dates v1 not applied yet", once per check, for a status line. */
export function correctionWords(list: readonly PendingCorrection[]): string[] {
  const by = new Map<string, PendingCorrection[]>();
  for (const c of list) by.set(`${c.fromLabel} v${c.fromVersion}`, [...(by.get(`${c.fromLabel} v${c.fromVersion}`) ?? []), c]);
  return [...by.entries()].map(([from, cs]) => (cs.length === 1 ? `correction accepted in ${from} not applied yet` : `${cs.length} corrections accepted in ${from} not applied yet`));
}

/**
 * The text with each correction made, in code, when each old wording occurs exactly once in it as written.
 * Null when any does not: the change is then left to a writer, told the rows.
 */
export function applyCorrections(text: string, list: readonly Pick<PendingCorrection, 'old' | 'replacement'>[]): string | null {
  let out = text;
  for (const c of list) {
    const at = out.indexOf(c.old);
    if (at < 0 || out.indexOf(c.old, at + 1) >= 0) return null;
    out = out.slice(0, at) + (c.replacement ?? '') + out.slice(at + c.old.length);
  }
  return out === text ? null : out;
}
