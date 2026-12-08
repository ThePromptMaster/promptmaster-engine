/**
 * Entries the side chat may propose for another stage (L-481, the client's Regge project, 6 Dec: a result
 * worked out in the chat on Objective could not be turned into a Claim ledger entry; every proposal was
 * held to the stage on screen). Only a stage the user names in their own question is offered, only one
 * whose work is a list or a review table, and its rows are added undecided, after the user reviews them.
 * Pure.
 */

import type { ReplyAction, SuggestActionsRequest } from '@/types';
import type { StageDefinition } from './types';
import { effectiveRenderer, itemSchemaFor, parseItems } from './stage-artifact';

const STOP = new Set(['and', 'the', 'of', 'for', 'to', 'a', 'an', 'in', 'on', 'with', 'by', 'or', 'stage', 'next']);

const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}$%]+/gu, ' ').trim().replace(/\s+/g, ' ');
const stem = (w: string) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/**
 * The user's words name the stage: its whole name, or two of its words ("the claim ledger" for "Claim
 * inventory and evidence ledger"); one word when that is all the name has. Mirrors `asked_for_stage` in
 * `promptmaster/reply_actions.py`, which checks it again.
 */
export function namesStage(question: string, label: string): boolean {
  const name = norm(label);
  const asked = ` ${norm(question)} `;
  if (name.length >= 4 && asked.includes(` ${name} `)) return true;
  const words = new Set(name.split(' ').filter((w) => w.length >= 3 && !STOP.has(w)).map(stem));
  if (!words.size) return false;
  const said = new Set(asked.trim().split(' ').map(stem));
  let hits = 0;
  for (const w of words) if (said.has(w)) hits += 1;
  return hits >= Math.min(2, words.size);
}

type OtherTable = NonNullable<SuggestActionsRequest['other_tables']>[number];

/** The tables of other list or review stages the question names, at most three, with their current rows. */
export function namedStageTables(
  stages: readonly StageDefinition[],
  currentStageId: string,
  question: string,
  headContent: (stageId: string) => string | null | undefined
): OtherTable[] {
  const out: OtherTable[] = [];
  for (const s of stages) {
    if (s.id === currentStageId || out.length >= 3) continue;
    const renderer = effectiveRenderer(s);
    if (renderer !== 'list' && renderer !== 'review') continue;
    if (!namesStage(question, s.label)) continue;
    const schema = itemSchemaFor(s);
    const rows = (parseItems(headContent(s.id)) ?? []).slice(-20).map((item) =>
      Object.fromEntries(Object.entries(item).filter(([k, v]) => typeof v === 'string' && k !== 'status_source' && k !== 'status')) as Record<string, string>
    );
    out.push({
      stage: s.label,
      table: { item_label: schema.itemLabel, fields: schema.fields.map((f) => ({ key: f.key, label: f.label })), statuses: [], rows },
    });
  }
  return out;
}

/** The stage an `add_rows_to` action is for, by the name the backend returned. */
export function targetStage(stages: readonly StageDefinition[], action: ReplyAction): StageDefinition | null {
  if (action.kind !== 'add_rows_to' || !action.stage) return null;
  const want = norm(action.stage);
  return stages.find((s) => norm(s.label) === want) ?? null;
}
