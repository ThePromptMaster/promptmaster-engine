/**
 * Everything in the project that is waiting on the user, in one list (12 Nov).
 * Pure.
 *
 * A client: "If one answer clears three blockers, Go should ask once, apply
 * the answer everywhere it matters, and keep going." Go planned for the stage
 * it was on and asked one question at a time. A reserved approval two stages
 * on, a finding nobody had decided on an earlier table, a row carried forward
 * as unmet and a question it had set aside each came up as its own stop, one
 * after another, and a question set aside was listed and never asked.
 *
 * The list is read from what the project already holds — the outstanding
 * work, the approvals not given, the questions kept in the run — and each
 * item says what it holds up, counted from the workflow's own order. What an
 * answer does is not decided here: it is recorded as a fact, the items it
 * settles are closed by the user's own words (`settle.ts`), and what relied on
 * the opposite is reopened by the change check.
 */
import { asksForDecision } from '@/lib/workflow/decision-options';
import type { OutstandingItem } from '@/lib/workflow/engine';
import { isDone, type WorkflowState, type WorkflowTemplate } from '@/lib/workflow/types';
import type { StageArtifactBundle } from '@/lib/workflow/digest';

import type { KeptQuestion } from './account';

export type QueueKind = 'approval' | 'finding' | 'carried' | 'kept_question';

export interface QueueItem {
  /** `kind:stage:ref`: the same item is the same id from one read to the next. */
  id: string;
  kind: QueueKind;
  stageId: string;
  stageLabel: string;
  /** What is asked, as the project words it. */
  text: string;
  /** A carried row: the note recorded on it. */
  note?: string;
  /** One-click answers the project already holds for it. */
  choices?: string[];
  criterionId?: string;
  /** An approval: the version it was listed for, sent with the press (L-488). */
  versionId?: string;
  rowId?: string;
  stepId?: string;
  /** The stages that cannot finish until it is answered, in order, by name. */
  holdsUp: string[];
  /** Whether the project cannot be called finished with it open. */
  blocksFinish: boolean;
}

/** At most this many items on one stop: more than a screenful is a page of its own. */
export const QUEUE_MAX = 8;

const idOf = (kind: QueueKind, stageId: string, ref: string) => `${kind}:${stageId}:${ref}`;

/**
 * What waits on the user across every stage, most held up first.
 *
 * - a reserved approval on a stage that is written and not finished;
 * - a finding nobody has decided, where its table names the rows;
 * - a row carried forward as unmet that nothing has settled;
 * - a question Go set aside and has not had answered.
 *
 * With routine decisions handed to Go, an approval it may give itself is not
 * the user's wait and is left out. So is an approval on work that is about to
 * be redone.
 */
export function userQueue(input: {
  template: Pick<WorkflowTemplate, 'stages'>;
  state: Pick<WorkflowState, 'stages'>;
  outstanding: readonly OutstandingItem[];
  bundles: Record<string, StageArtifactBundle> | null | undefined;
  manualChecks: Record<string, boolean> | null | undefined;
  routine: 'ask' | 'handle' | null | undefined;
  kept?: readonly KeptQuestion[];
  /**
   * Stages whose current version's check says no plan can meet the requirements (L-413, a client's Willow
   * Room): there is nothing to approve, so their approval is not offered.
   */
  blocked?: ReadonlySet<string>;
}): QueueItem[] {
  const { template, state } = input;
  const order = template.stages.map((s) => s.id);
  const label = (id: string) => {
    const s = template.stages.find((x) => x.id === id);
    return s ? s.short_label || s.label : id;
  };
  const open = (id: string) => {
    const status = state.stages[id]?.status;
    return !isDone(status) && status !== 'skipped';
  };
  // On a stage still open: that stage and every unfinished stage after it
  // wait behind the item. On a finished stage the work has moved on, and what
  // the item holds up is the finish.
  const heldBy = (stageId: string) => {
    const at = order.indexOf(stageId);
    return at < 0 || !open(stageId) ? [] : order.slice(at).filter(open).map(label);
  };
  const out: QueueItem[] = [];
  // An approval is of the text as it stands. Where a stage, or one before it, is waiting to be
  // redone, that text is about to change: the approval is asked for when the work is up to date.
  // A sign-off was offered from the list while the draft two stages back still had the user's
  // new answers to take in (12 Nov, production pass).
  const outOfDate = input.outstanding.filter((o) => o.kind === 'stale_stage').map((o) => order.indexOf(o.stageId)).filter((at) => at >= 0);
  const firstOutOfDate = outOfDate.length ? Math.min(...outOfDate) : Infinity;

  // A done stage whose approval was given on an earlier text waits on the user too (L-362, 29 Nov,
  // Sean's Copper Fern: "keep the stage awaiting approval until the current version is approved").
  const again = new Set(input.outstanding.flatMap((o) => (o.kind === 'approval_on_earlier_version' && o.criterionId ? [o.criterionId] : [])));
  // A stage the work has not reached: never entered, with a stage before it still open (L-463, a client's Pine
  // Dock, 6 Dec: "Also waiting on you" offered Final approval on the quick answer's carried text while Check
  // and Final were still ahead). Its text is rewritten when it is reached; it is approved then.
  const notReached = (id: string) => {
    const status = state.stages[id]?.status ?? 'not_started';
    return status === 'not_started' && order.slice(0, order.indexOf(id)).some(open);
  };
  for (const stage of template.stages) {
    if (notReached(stage.id)) continue;
    const written = Boolean((input.bundles?.[stage.id]?.versions.at(-1)?.content ?? '').trim());
    const reapprove = stage.exit_criteria.some((c) => again.has(c.id));
    // So does one finished with a required approval never given on its current version (30 Nov production pass,
    // Alder Dock: three repaired records were missing from "Also waiting on you").
    const unapproved = (c: (typeof stage.exit_criteria)[number]) => c.check === 'manual' && Boolean(c.blocking) && !input.manualChecks?.[c.id];
    const pendingHere = stage.exit_criteria.some(unapproved);
    if (!written || (!open(stage.id) && !reapprove && !pendingHere) || order.indexOf(stage.id) >= firstOutOfDate || input.blocked?.has(stage.id)) continue;
    for (const c of stage.exit_criteria) {
      if (c.check !== 'manual' || (input.manualChecks?.[c.id] && !again.has(c.id))) continue;
      if (!open(stage.id) && !again.has(c.id) && !unapproved(c)) continue;
      if (c.authority === 'delegable' && input.routine === 'handle') continue;
      out.push({
        id: idOf('approval', stage.id, c.id), kind: 'approval', stageId: stage.id, stageLabel: label(stage.id),
        text: c.label, criterionId: c.id, holdsUp: heldBy(stage.id), blocksFinish: Boolean(c.blocking),
        ...(input.bundles?.[stage.id]?.versions.at(-1)?.id ? { versionId: input.bundles[stage.id]!.versions.at(-1)!.id } : {}),
      });
    }
  }

  for (const item of input.outstanding) {
    if (item.kind === 'open_findings' && item.rows?.length) {
      for (const row of item.rows) {
        out.push({
          id: idOf('finding', item.stageId, row.id), kind: 'finding', stageId: item.stageId, stageLabel: label(item.stageId),
          text: row.suggested_change ? `${row.text} — suggested change: ${row.suggested_change}` : row.text,
          rowId: row.id, holdsUp: heldBy(item.stageId), blocksFinish: !item.optional,
        });
      }
    }
    if (item.kind === 'carried_forward') {
      for (const row of item.items ?? []) {
        out.push({
          id: idOf('carried', item.stageId, row.id), kind: 'carried', stageId: item.stageId, stageLabel: label(item.stageId),
          text: row.text, ...(row.note ? { note: row.note } : {}), rowId: row.id, holdsUp: heldBy(item.stageId), blocksFinish: true,
        });
      }
    }
  }

  for (const k of input.kept ?? []) {
    out.push({
      id: idOf('kept_question', k.stageId, k.stepId), kind: 'kept_question', stageId: k.stageId, stageLabel: label(k.stageId),
      text: k.question, ...(k.choices.length ? { choices: k.choices } : {}), stepId: k.stepId, holdsUp: heldBy(k.stageId), blocksFinish: false,
    });
  }

  // Most held up first; what blocks the finish before what does not; then the workflow's own order.
  return out
    .map((item, i) => ({ item, i }))
    .sort((a, b) =>
      b.item.holdsUp.length - a.item.holdsUp.length ||
      Number(b.item.blocksFinish) - Number(a.item.blocksFinish) ||
      order.indexOf(a.item.stageId) - order.indexOf(b.item.stageId) ||
      a.i - b.i
    )
    .map(({ item }) => item)
    .slice(0, QUEUE_MAX);
}

/**
 * The kept questions an answer already covers, by the step that set each
 * aside: one answered from the list (its fact names the step), and one a later
 * answer settled (the settle step names it).
 */
export function answeredKept(
  facts: readonly { source_ref?: Record<string, unknown> | null; retired_at?: string | null }[] | null | undefined,
  steps: readonly { action_key: string; params?: Record<string, unknown> | null }[] = [],
  /** An approval given by an answer from the list names the questions it answered (L-480). */
  events: readonly { type: string; payload?: Record<string, unknown> | null }[] = []
): Set<string> {
  const out = new Set<string>();
  for (const e of events) {
    const ids = e.type === 'approval_given' ? e.payload?.kept_step_ids : undefined;
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') out.add(id);
  }
  for (const f of facts ?? []) {
    if (f.retired_at) continue;
    const ids = f.source_ref?.kept_step_ids;
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') out.add(id);
  }
  for (const s of steps) {
    const ids = s.params?.kept_settled;
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') out.add(id);
  }
  return out;
}

/** A kept question's id where rows and questions are read against the user's words. */
export const KEPT_PREFIX = 'kept::';

const settleId = (item: QueueItem): string | null =>
  item.kind === 'carried' && item.rowId ? `${item.stageId}::${item.rowId}`
    : item.kind === 'kept_question' && item.stepId ? `${KEPT_PREFIX}${item.stepId}`
      : null;

/**
 * The rows and kept questions of one entry, as the settle check reads them.
 * The note on a row is not sent: only the answer just given may close it here.
 */
export function answerItems(entry: Pick<QueueEntry, 'items'>): { id: string; stage: string; text: string; note: string }[] {
  return entry.items.flatMap((item) => {
    const id = settleId(item);
    return id ? [{ id, stage: item.stageLabel, text: item.text.slice(0, 2_400), note: '' }] : [];
  });
}

/**
 * Which of an entry's items the answer settles, by the check's own verdicts
 * (12 Nov, production pass). An answer used to close every item of its entry.
 * Two findings were asked as one question, "what are the fees, and are they
 * per session or per head?", and the choices offered included "Fixed fee per
 * session, figures to follow" and "I'll confirm both next week": the first
 * answers one finding and not the other, and the second answers neither.
 * A verdict counts only when it names the answer and quotes it. With no
 * verdicts (the check failed) nothing is closed: the answer is still recorded.
 */
export function closedByAnswer(
  entry: Pick<QueueEntry, 'items'>,
  verdicts: readonly { id: string; by: string; quote: string }[] | null | undefined,
  statementId: string
): { closed: QueueItem[]; open: QueueItem[] } {
  const settled = new Set((verdicts ?? []).filter((v) => v.by === statementId && v.quote?.trim()).map((v) => v.id));
  const answerable = entry.items.filter((item) => settleId(item));
  return {
    closed: answerable.filter((item) => settled.has(settleId(item)!)),
    open: answerable.filter((item) => !settled.has(settleId(item)!)),
  };
}

/**
 * Whether the list is on the page: while Go is paused for the user and not
 * working. It used to need the stop's own card, and an answer given from the
 * list changes the project, which replaces that card with "Ready to carry on —
 * press Resume": the first answer took the rest of the list away until the
 * next stop (12 Nov, production pass). The list stays for as long as the run
 * can be resumed, so everything on it can be answered before Resume.
 */
export function showsQueue(at: { entries: number; active: boolean; pendingStep: boolean; need: boolean; canResume: boolean }): boolean {
  return at.entries > 0 && !at.active && !at.pendingStep && (at.need || at.canResume);
}

/** Words shared in a row that make two wordings one question (8 Dec, book pass: 12 were). */
const SAME_QUESTION_RUN = 10;
const wordsOf = (text: string): string[] => text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(Boolean);

/**
 * Whether a question Go asks now is one it set aside earlier in other words. 8 Dec, production pass
 * on a two-scene book: Go set aside "…Should the novel go back to Editing to make that cut, or finish
 * without it?", then its objective step asked "…Should the novel go back to Editing to make that cut,
 * or finish as it stands?", and the stop listed both. The answer to either settles the other.
 */
export function sameQuestion(asked: string, kept: string): boolean {
  const a = wordsOf(asked);
  const k = wordsOf(kept);
  if (!a.length || !k.length) return false;
  if (a.join(' ').includes(k.join(' ').slice(0, 80))) return true;
  if (a.length < SAME_QUESTION_RUN || k.length < SAME_QUESTION_RUN) return false;
  const runs = new Set<string>();
  for (let i = 0; i + SAME_QUESTION_RUN <= a.length; i++) runs.add(a.slice(i, i + SAME_QUESTION_RUN).join(' '));
  for (let i = 0; i + SAME_QUESTION_RUN <= k.length; i++) if (runs.has(k.slice(i, i + SAME_QUESTION_RUN).join(' '))) return true;
  return false;
}

/** The queue without the item a stop is already asking about. */
export function restOfQueue(queue: readonly QueueItem[], asking: { criterionId?: string; rowIds?: readonly string[]; question?: string } | null): QueueItem[] {
  if (!asking) return [...queue];
  const rows = new Set(asking.rowIds ?? []);
  const asked = asking.question ?? '';
  return queue.filter((q) => {
    if (asking.criterionId && q.criterionId === asking.criterionId) return false;
    if (q.rowId && rows.has(q.rowId)) return false;
    if (asked.trim() && q.kind === 'kept_question' && sameQuestion(asked, q.text)) return false;
    return true;
  });
}

/**
 * While Go asks a choice the document leaves open (L-422), that stage's plain sign-off waits for the
 * version that records the answer, so it is not offered beside the question. 5 Dec, production pass
 * on Marsh Point: the source question's stop listed "I approve this final handoff — Approve" under
 * "Also waiting on you", on the version before the choice was written in. An approval worded as the
 * decision stays: the answer can be that decision.
 */
export function heldForOpenChoice(queue: readonly QueueItem[], openChoice: { stageId: string } | null | undefined): QueueItem[] {
  if (!openChoice) return [...queue];
  return queue.filter((q) => !(q.kind === 'approval' && q.stageId === openChoice.stageId && !asksForDecision(q.text)));
}

/** What an item holds up, in a few words: "holds up Cap decision, Final pack and the finish". */
export function holdsUpLine(item: Pick<QueueItem, 'holdsUp' | 'blocksFinish'>): string {
  const stages = item.holdsUp.slice(0, 3);
  const more = item.holdsUp.length - stages.length;
  const parts = [...stages, ...(more > 0 ? [`${more} more stage${more === 1 ? '' : 's'}`] : []), ...(item.blocksFinish ? ['the finish'] : [])];
  if (!parts.length) return '';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** The queue as lines the planner reads: asked already or about to be, so it does not ask them itself. */
export function queueLines(queue: readonly QueueItem[]): string[] {
  return queue.map((q) => `${q.stageLabel}: ${q.kind === 'approval' ? `approval "${q.text}"` : q.text.slice(0, 240)}`);
}

/** One thing to ask: a single item, or several that one answer settles. */
export interface QueueEntry {
  /** Stable for the same items: the ids, joined. */
  key: string;
  items: QueueItem[];
  /** The one question for a merged entry; absent for a single item. */
  question?: string;
  choices?: string[];
}

/** What one answer would settle together, as the grouping call returned it. */
export interface QuestionGroup { ids: string[]; question: string; choices: string[] }

/**
 * Only what is put as a question can share an answer: a row carried forward
 * and a question set aside. An approval is the user's own act on one piece of
 * work, and an undecided finding is accepted or rejected on its own change.
 */
export const mergeable = (item: Pick<QueueItem, 'kind'>): boolean => item.kind === 'carried' || item.kind === 'kept_question';

/** The items sent to be grouped, each with its note beside it. */
export function groupingItems(queue: readonly QueueItem[]): { id: string; stage: string; text: string }[] {
  return queue.filter(mergeable).map((q) => ({ id: q.id, stage: q.stageLabel, text: (q.note ? `${q.text} (note on it: ${q.note})` : q.text).slice(0, 2_400) }));
}

/**
 * The queue with the items one answer settles merged into one entry, in the
 * queue's own order: a merged entry stands where its first item stood. A group
 * that names an item no longer waiting, or one that cannot share an answer, is
 * dropped, and its items are asked on their own.
 */
export function mergeQueue(queue: readonly QueueItem[], groups: readonly QuestionGroup[] | null | undefined): QueueEntry[] {
  const byId = new Map(queue.map((q) => [q.id, q]));
  const groupOf = new Map<string, QuestionGroup>();
  for (const g of groups ?? []) {
    const members = g.ids.filter((id) => byId.has(id) && mergeable(byId.get(id)!) && !groupOf.has(id));
    if (members.length < 2 || members.length !== g.ids.length || !g.question.trim()) continue;
    for (const id of members) groupOf.set(id, g);
  }
  const out: QueueEntry[] = [];
  const done = new Set<string>();
  for (const item of queue) {
    if (done.has(item.id)) continue;
    const g = groupOf.get(item.id);
    if (!g) {
      out.push({ key: item.id, items: [item], ...(item.choices?.length ? { choices: item.choices } : {}) });
      done.add(item.id);
      continue;
    }
    const items = g.ids.map((id) => byId.get(id)!);
    for (const m of items) done.add(m.id);
    out.push({ key: g.ids.join('|'), items, question: g.question.trim(), ...(g.choices.length ? { choices: g.choices.slice(0, 4) } : {}) });
  }
  return out;
}

/** What an entry holds up: everything its items do, each named once. */
export function entryHoldsUp(entry: Pick<QueueEntry, 'items'>): string {
  const stages = [...new Set(entry.items.flatMap((i) => i.holdsUp))];
  return holdsUpLine({ holdsUp: stages, blocksFinish: entry.items.some((i) => i.blocksFinish) });
}

/**
 * What is still waiting once an answer is given on Go's own card (17 Nov). Sean:
 * "When I clicked one, Go continued before I could answer the others … Could I
 * record all four answers while Go stays paused, then hit Resume once?" The card's
 * answer resumes the run only when nothing else on the list waits.
 */
export function stillWaiting(
  entries: readonly QueueEntry[],
  answered: { criterionIds?: readonly string[]; rowIds?: readonly string[] }
): QueueEntry[] {
  const criteria = new Set(answered.criterionIds ?? []);
  const rows = new Set(answered.rowIds ?? []);
  return entries.filter((e) => e.items.some((i) => wouldStopGo(i) && !(i.criterionId && criteria.has(i.criterionId)) && !(i.rowId && rows.has(i.rowId))));
}

/**
 * An item that keeps the run paused after an answer on the card: one Go would
 * stop for. 19 Nov, Sean: "you click the approve and resume button but then
 * another resume button pops up right after". The only other item was a
 * question Go had set aside on a stage already finished: it held nothing up,
 * and Go asks a set-aside question itself when it reaches it.
 */
function wouldStopGo(i: QueueItem): boolean {
  return i.kind !== 'kept_question' && (i.holdsUp.length > 0 || i.blocksFinish);
}

/**
 * Findings whose own text says they are resolved (17 Nov). Sean, Hidden Innovation:
 * completion was blocked on "three manuscript findings it described as resolved" —
 * "Resolved in consolidated manuscript v2 …", undecided. They are the user's to accept,
 * so they are offered together as one press, never closed by Go.
 */
export function resolvedFindings(entries: readonly QueueEntry[]): QueueEntry[] {
  return entries.filter((e) => e.items.length === 1 && e.items[0].kind === 'finding' && RESOLVED.test(e.items[0].text));
}
const RESOLVED = /^\s*(?:\*\*)?(?:resolved|fixed|addressed|already (?:fixed|resolved|carried|in the (?:text|manuscript)))\b/i;
