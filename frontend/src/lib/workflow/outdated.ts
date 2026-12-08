/**
 * A record that is out of date says so, and points to what governs now (L-340). Pure.
 *
 * 28 Nov, Sean, Quartz: "Brief v5 still lacked Q9 and Q10. I'd like the project view itself to show
 * that the brief is stale and point the user to the current decision, so they can see it before
 * asking side chat." Helix Alder: "Clicking Brief opens the old version, which still shows the
 * original packet and pay range. The panel records D7, but I couldn't click through … Could the
 * update panel link to the controlling decision or show that current status while the brief is
 * waiting for recheck?"
 *
 * Read in code from the saved stage and the accepted facts: a stage waiting for its recheck is
 * outdated by the facts recorded after its current version that it does not carry; a finished
 * stage is outdated only by a decision that continues a series it records (Q9 after Q1–Q8). The
 * newest such fact is the user's own words, and the stage that already carries it, if one does.
 */

import type { ProjectFact } from '@/types/project';
import { decisionIdsOf, sentenceUsingFact, seriesCited } from './fact-dependencies';
import { currentFacts } from './facts';
import { isDone, type WorkflowState, type WorkflowTemplate } from './types';

export interface OutdatedRecord {
  stageId: string;
  /** The version that is out of date. */
  version: number;
  /** Facts recorded after it that it does not carry, newest first (at most three). */
  later: { factId: string; ids: string[]; statement: string; at: string }[];
  /** How many more there are. */
  more: number;
  /** The newest version of another stage that carries the newest of them. */
  carriedBy: { stageId: string; version: number } | null;
}

type Versions = Readonly<Record<string, { versions: readonly { version_number: number; content?: string | null; created_at?: string }[] } | undefined>>;

/** Whether `text` carries the fact: every decision id it records, or, with none, its own figures or words. */
function carries(text: string, statement: string): boolean {
  const ids = decisionIdsOf(statement);
  if (ids.length) return ids.every((d) => seriesCited(text, d.letter).has(d.n));
  return sentenceUsingFact(text, statement) !== null;
}

/** Whether the fact continues a decision series `text` records (two earlier ids or more) and is not in it. */
function extendsSeries(text: string, statement: string): boolean {
  return decisionIdsOf(statement).some((d) => {
    const cited = seriesCited(text, d.letter);
    return !cited.has(d.n) && [...cited].filter((n) => n < d.n).length >= 2;
  });
}

export function outdatedRecord(input: {
  template: Pick<WorkflowTemplate, 'stages'>;
  state: Pick<WorkflowState, 'stages'>;
  bundles: Versions;
  facts: readonly ProjectFact[] | null | undefined;
  stageId: string;
}): OutdatedRecord | null {
  const { template, state, bundles, stageId } = input;
  const head = bundles[stageId]?.versions.at(-1);
  if (!head?.content?.trim() || !head.created_at) return null;
  const status = state.stages[stageId]?.status;
  const waiting = status === 'stale';
  if (!waiting && !isDone(status)) return null;
  const text = head.content;
  // A fact that replaced one this record never stated changed nothing in it (Phase 7 hand pass, L-483): the
  // Parking note, waiting only because an earlier stage was saved again, read "Outdated" for the new opening
  // time, which it never gave.
  const all = input.facts ?? [];
  const replacedUnstated = (f: ProjectFact) => {
    const old = f.supersedes ? all.find((x) => x.id === f.supersedes) : undefined;
    return Boolean(old) && !carries(text, old!.statement);
  };
  const later = currentFacts(input.facts ?? undefined)
    .filter((f) => f.created_at > head.created_at! && !carries(text, f.statement) && (extendsSeries(text, f.statement) || (waiting && !replacedUnstated(f))))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  if (!later.length) return null;
  const newest = later[0];
  // The stage whose current text carries the newest decision: where to read what governs now.
  let carriedBy: OutdatedRecord['carriedBy'] = null;
  let carriedAt = '';
  for (const s of template.stages) {
    if (s.id === stageId) continue;
    const h = bundles[s.id]?.versions.at(-1);
    if (!h?.content || !carries(h.content, newest.statement) || (h.created_at ?? '') < carriedAt) continue;
    carriedBy = { stageId: s.id, version: h.version_number };
    carriedAt = h.created_at ?? '';
  }
  return {
    stageId,
    version: head.version_number,
    later: later.slice(0, 3).map((f) => ({ factId: f.id, ids: decisionIdsOf(f.statement).map((d) => d.id), statement: f.statement, at: f.created_at })),
    more: Math.max(0, later.length - 3),
    carriedBy,
  };
}
