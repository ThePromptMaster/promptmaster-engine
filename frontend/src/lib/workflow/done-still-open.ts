/**
 * A task the user has said is done, still marked open in a table (L-358). Pure.
 *
 * Sean, 28 Nov (Northline): the brief said "Legal Checklist contains one independent open
 * task, verify entity names. Leave it open." He then recorded "Legal counsel has verified
 * the entity names against the signed charter and acquisition agreement." Legal v4 recorded
 * the verification and kept the row "| 1 | Verify entity names | Open |", "because the
 * checklist requires it to be left open". The app's own task closed as Done four seconds
 * later, so the record and the task list disagreed.
 *
 * Read in code: a table row whose status cell says open, whose task cell's words a fact the
 * user recorded since says were done ("verified", "completed", "signed", …). An approval is
 * never done by a fact: only the approval gives it, so a row about one is left alone.
 */
import type { ProjectFact } from '@/types/project';

/** A fact that reports something done. */
const DONE_WORDS = /\b(?:verified|completed|complete|done|finished|signed|filed|received|confirmed|closed|resolved|submitted|delivered|checked|cleared)\b/i;
/** A status cell that says it is not done. */
const OPEN_STATUS = /^(?:open|pending|to do|todo|not started|outstanding|in progress|not done|not yet done|incomplete|awaiting)\.?$/i;
/** What only an approval settles. */
const APPROVAL_WORDS = /\bapprov|\bsign-?off\b|\bauthori[sz]/i;
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'against', 'task', 'tasks', 'item', 'owner', 'confirm', 'status']);

/** A word as compared: its first five letters, so "verify" and "verified" are the same word. */
function stems(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).filter((w) => !STOP.has(w)).map((w) => w.slice(0, 5));
}

function cellsOf(line: string): string[] | null {
  const t = line.trim();
  if (!t.startsWith('|') || /^\|[\s:|-]+\|?$/.test(t)) return null;
  return t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

export interface DoneStillOpen {
  /** The task as the row names it. */
  task: string;
  /** The row's status as written. */
  status: string;
  /** The user's fact that says it was done. */
  fact: string;
}

/** Each table row marked open whose task a fact here says was done. */
export function doneStillOpen(text: string, facts: readonly Pick<ProjectFact, 'statement'>[]): DoneStillOpen[] {
  const done = facts.filter((f) => DONE_WORDS.test(f.statement)).map((f) => ({ statement: f.statement, stems: new Set(stems(f.statement)) }));
  if (!done.length || !text) return [];
  const out: DoneStillOpen[] = [];
  for (const line of text.split('\n')) {
    const cells = cellsOf(line);
    if (!cells) continue;
    const status = cells.find((c) => OPEN_STATUS.test(c.replace(/[*_]/g, '').trim()));
    if (!status) continue;
    // The task is the cell with the most words that is not the status.
    const task = cells.filter((c) => c !== status).sort((a, b) => stems(b).length - stems(a).length)[0] ?? '';
    const want = stems(task);
    if (!want.length || APPROVAL_WORDS.test(task)) continue;
    for (const f of done) {
      const hits = want.filter((w) => f.stems.has(w)).length;
      if (hits >= Math.min(2, want.length) && hits / want.length >= 0.6) {
        out.push({ task, status, fact: f.statement });
        break;
      }
    }
  }
  return out;
}

/** The user's own current facts: what they said, not what Go or the setup assumed. */
export function usersOwnFacts<F extends Pick<ProjectFact, 'retired_at' | 'origin'>>(facts: readonly F[] | null | undefined): F[] {
  return (facts ?? []).filter((f) => !f.retired_at && f.origin !== 'model_assumed' && f.origin !== 'policy');
}
