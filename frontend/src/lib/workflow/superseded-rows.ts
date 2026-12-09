/**
 * A decided review row whose finding rests on a value a later fact replaced
 * is kept, and said to be superseded (17 Oct, Sean: "The current review
 * retained old 20-day checks alongside a later superseding correction, making
 * current versus historical findings harder to interpret").
 *
 * The row is the user's decision, so it is never changed or dropped
 * (`restoreDecided`): it gains a `superseded_by` note naming the fact that
 * replaced its value, and the review folds it under "Earlier findings".
 * Pure.
 */

import { answerOf, currentFacts, REPLACING, replacedClause, replacesADecision } from './facts';
import { factValues, supersededValues, type SupersededValue } from './fact-values';
import type { StageItem } from './stage-artifact';
import type { ProjectFact } from '@/types/project';

/**
 * The values the current facts made untrue: those of a fact a newer one
 * superseded, and those a fact itself says it replaces ("replacing 20
 * business days") — the 20→12 change was recorded as one fact, with no
 * superseded row to compare.
 */
export function replacedValues(facts: readonly ProjectFact[] | undefined): SupersededValue[] {
  const byId = new Map((facts ?? []).map((f) => [f.id, f]));
  const current = currentFacts(facts);
  const out: SupersededValue[] = [];
  for (const f of current) {
    // A decision made again changes no value (`replacesADecision`).
    if (replacesADecision(f, byId)) continue;
    const old = f.supersedes ? byId.get(f.supersedes) : undefined;
    const clause = replacedClause(f.statement);
    // What the earlier fact stated as current against what this one does (L-495, `supersededFactValues`).
    if (old) out.push(...supersededValues(replacedClause(old.statement)?.now ?? old.statement, clause?.now ?? f.statement).map((v) => ({ ...v, was: old.statement, now: f.statement })));
    if (clause) out.push(...supersededValues(clause.was, clause.now).map((v) => ({ ...v, now: f.statement, stated: clause.now })));
  }
  // Still true where another current fact states it.
  // An answer is read without the question it quotes (`answerOf`).
  const said = current.map((f) => answerOf(f.statement));
  const live = said.map((s) => factValues(s));
  return out.filter((v) => !live.some((l, i) => l[v.kind].includes(v.value) && !REPLACING.test(said[i])));
}

/**
 * The decided rows of `rows` that state a replaced value as current, marked; every other row as it is.
 * On a table of findings an undecided row is marked too (19 Nov, Sean, Inventory Selection): i8 quoted the
 * retired $35,000 subscription, lost its status in a repair, and was carried as open.
 */
export function markSuperseded(
  rows: readonly StageItem[],
  replaced: readonly SupersededValue[],
  /** A table of findings: its undecided rows are findings too. A list's items are not. */
  findings = false
): StageItem[] {
  if (!replaced.length) return [...rows];
  return rows.map((row) => {
    if (row.superseded_by || (!row.status && !findings)) return row;
    const text = Object.entries(row)
      .filter(([k, v]) => !['id', 'status', 'status_source', 'superseded_by'].includes(k) && typeof v === 'string')
      .map(([, v]) => v)
      .join('. ');
    // A row that itself records the change ("rows citing 20 days are superseded") is current.
    if (REPLACING.test(text) || /\bsupersed/i.test(text)) return row;
    // A quotation counts: "each document states \"20 business days\"" is the old check.
    const found = factValues(text);
    const hit = replaced.find((v) => found[v.kind].includes(v.value) && !factValues(v.now)[v.kind].some((n) => n !== v.value && found[v.kind].includes(n)));
    return hit ? { ...row, superseded_by: hit.now } : row;
  });
}

export const isSuperseded = (row: StageItem) => Boolean(row.superseded_by?.trim());

/**
 * The findings a review's rewrite reads again against the text it reviews as it is now (L-374, L-479): every
 * decided one, and every undecided one carried from the review's previous version, whose passage a change since
 * may have removed. Never a row this rewrite added, which was written about the text as it is now, nor one
 * already set aside. At most 40.
 */
export function findingsToRecheck(rows: readonly StageItem[], previous: readonly StageItem[] | null | undefined): StageItem[] {
  const carried = new Set((previous ?? []).map((r) => r.id));
  return rows.filter((r) => !isSuperseded(r) && ((r.status ?? '').trim() || carried.has(r.id))).slice(0, 40);
}
