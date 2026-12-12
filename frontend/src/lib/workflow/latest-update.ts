/**
 * The latest update to a project, as one card in the Go panel (L-321, 27 Nov).
 *
 * Sean, 27 Nov: "What did my change affect, and where did Go stop? … Show affected records and
 * tasks, with links to open them. Start with a clickable summary in the existing Go panel." And,
 * correcting his own mockup: "Showing Alex's next step as ready would overstate what happened. A
 * better message would be 'Alex's exception recorded. Draft check blocked. Confirm the current
 * handoff before acting.' If an unrelated check is blocked, the UI can show that separately."
 *
 * Read from what the page holds: the change's event, the change summary (`changeSummary`, so the
 * notice and this agree), Go's steps since, and the task list (`currentTasks`, so the panel and this
 * use the same words). Pure.
 */

import type { ProjectTask } from '@/lib/supabase/tasks';
import { sectionChanges } from '@/lib/agent/approved-sections';
import type { OutdatedRecord } from './outdated';
import type { AgentStep } from '@/types/agent';
import type { ChangeSummary } from './change-summary';
import { changeDetail } from './timeline';
import type { WorkflowEvent, WorkflowState } from './types';

export interface LatestUpdate {
  at: string;
  /** What changed, in the new words: at most three, and how many more. */
  what: string[];
  more: number;
  /** Each record the change touched, and where it stands now. */
  records: LatestRecord[];
  /** The task list since the change: closed as done, retired, added; and on hold now. */
  tasks: { done: number; retired: number; added: number; onHold: number };
  /** Go's checks or repairs that failed since the change and have not been done since: unsafe to act on. */
  blocked: { stageId: string; reason: string; fromThisChange: boolean }[];
  /**
   * Approvals saved since the change, on their versions (L-380, 29 Nov, Sean's Copper Fern: "Recording the
   * v6 approval answer displaced the $3.8M EBITDA correction … Distinguish answer received from approval
   * saved"). Said beside the change, never in its place.
   */
  approvalsSaved?: { stageId: string; version: number | null; at: string }[];
}

export interface LatestRecord {
  stageId: string;
  /**
   * redone: a new version since the change; written: its first version since the change; kept: checked and
   * kept; being_redone / waiting / to_check: not yet updated; awaiting_approval: written or redone, and its
   * approval is the user's to give on this version (L-343).
   */
  state: 'redone' | 'written' | 'kept' | 'being_redone' | 'waiting' | 'to_check' | 'awaiting_approval' | 'declined' | 'left_as_is';
  version?: number | null;
  /** Its sections against the last version before the change, when it had one and has sections (L-343). */
  parts?: { name: string; state: 'revised' | 'unchanged' | 'new' | 'removed' }[];
  /**
   * The version `parts` compares with: the one the user approved when there is one, else the last before the change
   * (L-520, the client's Cedar Span: "Basis for the count — unchanged, still usable" was against a manual v2 while the
   * text had changed from the approved v1).
   */
  against?: { version: number; approved: boolean };
  /** A re-approval: what to approve, and what stands as approved (L-342). */
  approve?: { since: number; changed: string[]; unchanged: string[] };
  /** Waiting for its update: the newest decision recorded since its version, to open in Facts (L-340). */
  latest?: { statement: string; factId: string };
  /** Its approval was declined, on which version and by whom (28 Nov, Sean's Northline; L-347). */
  declined?: { version: number; by: string };
}

/** Go's moves that check or rewrite a stage: one that failed leaves it unconfirmed. */
const CHECKING = new Set(['recheck_stage', 'revise_stage', 'apply_findings', 'draft_stage', 'evaluate_stage', 'commit_delegated']);

/** The stage a step worked on: a repair names its target. */
const targetOf = (s: Pick<AgentStep, 'stage_id' | 'params'>) => (typeof s.params?.stage_id === 'string' && s.params.stage_id) || s.stage_id;

/** The first sentence or so of a step's output: why it stopped. */
function reasonOf(output: string): string {
  const t = output.replace(/\s+/g, ' ').trim();
  const cut = t.search(/(?<=[.!?])\s/);
  return (cut > 0 && cut < 260 ? t.slice(0, cut) : t.slice(0, 260)).trim();
}

/** How close together a user's changes are read as one update: entered one after another. */
export const ONE_UPDATE_MS = 5 * 60_000;

/**
 * The user's latest update: their latest change, with the changes they made just before it (27 Nov,
 * production pass: an exception entered as two requirements and a fact read as only its last line).
 */
export function latestChangeGroup(events: readonly WorkflowEvent[]): { since: string; events: WorkflowEvent[]; touched: string[] } | null {
  const mine = events.filter((e) => e.type === 'brief_changed' && e.actor === 'user' && changeDetail(e));
  const last = mine.at(-1);
  if (!last) return null;
  const group = mine.filter((e) => Date.parse(last.created_at) - Date.parse(e.created_at) <= ONE_UPDATE_MS);
  const touched = [...new Set(group.flatMap((e) => (Array.isArray(e.payload?.affected) ? (e.payload!.affected as { stage_id?: unknown }[]) : []).map((a) => (typeof a.stage_id === 'string' ? a.stage_id : '')).filter(Boolean)))];
  return { since: group[0].created_at, events: group, touched };
}

export function latestUpdate(input: {
  events: readonly WorkflowEvent[];
  state: Pick<WorkflowState, 'stages'>;
  summary: ChangeSummary | null;
  steps: readonly AgentStep[];
  tasks: readonly ProjectTask[];
  /** Open tasks on hold now (`currentTasks(...).onHold.length`). */
  onHold: number;
  /** Each stage's versions, oldest first: to say what is new and which sections changed (L-343). */
  versions?: (stageId: string) => readonly { version_number: number; created_at: string; content?: string | null }[];
  /** A stage's "Outdated" reading (`outdatedRecord`): the decision a waiting record has not taken in. */
  outdated?: (stageId: string) => OutdatedRecord | null;
  /** Standing declines (`declinedNow`): "someone who missed the update should … see Declined" (L-347). */
  declines?: readonly { stageId: string; versionNumber: number; by: string; at: string }[];
  /** The version of a stage the user last approved, by number, or null (L-520). */
  approvedVersion?: (stageId: string) => number | null;
}): LatestUpdate | null {
  const group = latestChangeGroup(input.events);
  if (!group) return null;
  const at = group.since;
  const fieldWords: Record<string, string> = { objective: 'The objective changed', constraints: 'The constraints changed', audience: 'The audience changed', output_format: 'The format changed', context: 'The project material changed', facts: 'The facts changed' };
  const said: string[] = [];
  const touched = new Set(group.touched);
  // Newest first: the change just made leads, and an earlier one in the same update follows (28 Nov, a
  // peer's Morrow rerun: D2, added three minutes after another fact, fell past the three lines shown).
  // A fact the same update went on to replace is not what was recorded, and a change taken up from the impact panel
  // says what changed through the offer it takes up (Phase 7 hand pass, L-483: "Recorded: The facts changed · …
  // 11:45 a.m. · … 9:00 a.m.", the 9:00 fact added a minute before it was changed).
  const replaced = new Set(group.events.flatMap((e) => changeDetail(e)?.pairs.map((p) => p.from) ?? []));
  const offers = new Set(group.events.filter((e) => e.payload?.offered === true).map((e) => e.created_at));
  for (const change of [...group.events].reverse()) {
    const d = changeDetail(change)!;
    for (const r of d.reopened) touched.add(r.stageId);
    const takesUp = change.payload?.takes_up;
    if (typeof takesUp === 'string' && [...offers].some((at) => Date.parse(at) === Date.parse(takesUp))) continue;
    const ref = change.payload?.reference as { name?: unknown } | undefined;
    const field = typeof change.payload?.field === 'string' ? change.payload.field : '';
    const lines = [...d.pairs.map((p) => p.to), ...d.added.filter((a) => !replaced.has(a)), ...d.removed.map((r) => `No longer: ${r}`)];
    // A change with no fact lines of its own (an edited constraint, a refreshed linked project) still says what changed.
    if (!lines.length && !d.added.length) lines.push(typeof ref?.name === 'string' && ref.name ? `${ref.name} changed` : (fieldWords[field] ?? 'The brief changed'));
    for (const l of lines) if (!said.includes(l)) said.push(l);
  }

  const records: LatestUpdate['records'] = [];
  // What waits on the user's approval now, by stage: a first approval, or one given on an earlier version.
  const approvals = new Map<string, LatestRecord['approve'] | null>();
  for (const n of input.summary?.needsYou ?? []) {
    if (n.kind === 'reapprove') approvals.set(n.stageId, n.sections ? { since: n.version, ...n.sections } : null);
    else if (n.kind === 'approval' && !approvals.has(n.stageId)) approvals.set(n.stageId, null);
  }
  for (const r of input.summary?.redoing ?? []) {
    touched.add(r.stageId);
    const versions = input.versions?.(r.stageId) ?? [];
    const before = [...versions].reverse().find((v) => v.created_at < at);
    const head = versions.at(-1);
    const fresh = Boolean(head && head.created_at >= at);
    let state: LatestRecord['state'] =
      r.state === 'updated' ? (before || !fresh ? 'redone' : 'written') : r.state === 'open' ? (fresh ? (before ? 'redone' : 'written') : 'being_redone') : r.state;
    if ((state === 'redone' || state === 'written') && approvals.has(r.stageId)) state = 'awaiting_approval';
    const version = r.version ?? (fresh ? head?.version_number : undefined);
    const record: LatestRecord = { stageId: r.stageId, state, ...(version !== undefined ? { version } : {}) };
    // Which parts changed since the version before the change (Sean, 28 Nov: "open the revised schedule
    // and handoff, see that the notice is waiting on approval, and see that the stock checklist is still usable").
    const approvedN = input.approvedVersion?.(r.stageId) ?? null;
    const approvedV = approvedN !== null && head && approvedN < head.version_number ? versions.find((v) => v.version_number === approvedN) : undefined;
    const base = fresh ? (approvedV?.content ? approvedV : before) : undefined;
    if (base?.content && head?.content) {
      const parts = sectionChanges(base.content, head.content).map((p) => ({ name: p.name, state: p.state === 'same' ? ('unchanged' as const) : p.state === 'changed' ? ('revised' as const) : p.state === 'added' ? ('new' as const) : ('removed' as const) }));
      if (parts.length) {
        record.parts = parts;
        record.against = { version: base.version_number, approved: base === approvedV };
      }
    }
    const approve = approvals.get(r.stageId);
    if (approve) record.approve = approve;
    if (state === 'waiting') {
      const o = input.outdated?.(r.stageId);
      if (o?.later[0]) record.latest = { statement: o.later[0].statement, factId: o.later[0].factId };
    }
    records.push(record);
  }
  for (const u of input.summary?.usable ?? []) {
    if (u.kept === 'checked' || u.kept === 'by_you' || touched.has(u.stageId)) records.push({ stageId: u.stageId, state: 'kept' });
  }
  // Left as it was by the user when they took up the change (L-483): said, never counted as redone.
  for (const e of input.events) {
    if ((e.type !== 'brief_changed' && e.type !== 'brief_change_dismissed') || e.created_at < at || !Array.isArray(e.payload?.not_updated)) continue;
    for (const k of e.payload!.not_updated as { stage_id?: unknown; version_number?: unknown }[]) {
      if (typeof k.stage_id !== 'string') continue;
      const i = records.findIndex((r) => r.stageId === k.stage_id);
      if (i >= 0 && records[i].state !== 'kept') continue;
      const record: LatestRecord = { stageId: k.stage_id, state: 'left_as_is', ...(typeof k.version_number === 'number' ? { version: k.version_number } : {}) };
      if (i >= 0) records[i] = record;
      else records.push(record);
    }
  }
  // A stage the change did not touch whose approval is now asked again: Final pack v4 (Quartz, 28 Nov).
  for (const [stageId, approve] of approvals) {
    if (records.some((r) => r.stageId === stageId)) continue;
    const head = input.versions?.(stageId).at(-1);
    if (!head || head.created_at < at) continue;
    records.push({ stageId, state: 'awaiting_approval', version: head.version_number, ...(approve ? { approve } : {}) });
  }

  // Declined (L-347): on the record it belongs to, and listed when the decline is this update.
  const DECLINE_WINDOW_MS = 10 * 60_000;
  for (const d of input.declines ?? []) {
    const mark = { version: d.versionNumber, by: d.by };
    const listed = records.find((r) => r.stageId === d.stageId);
    if (listed) listed.declined = mark;
    else if (d.at && Date.parse(d.at) >= Date.parse(at) - DECLINE_WINDOW_MS) records.push({ stageId: d.stageId, state: 'declined', version: d.versionNumber, declined: mark });
  }

  // A check or repair that failed since the change, on a stage nothing has redone since.
  const since = input.steps.filter((s) => s.started_at >= at);
  const blocked: LatestUpdate['blocked'] = [];
  for (const s of since) {
    if (!CHECKING.has(s.action_key) || (s.status !== 'failed' && s.status !== 'blocked')) continue;
    const stageId = targetOf(s);
    const later = since.some((o) => o.started_at > s.started_at && targetOf(o) === stageId && o.status === 'succeeded' && CHECKING.has(o.action_key));
    if (later || blocked.some((b) => b.stageId === stageId)) continue;
    blocked.push({ stageId, reason: reasonOf(s.output), fromThisChange: touched.has(stageId) || input.state.stages[stageId]?.status === 'stale' });
  }

  const after = (t?: string | null) => Boolean(t) && t! >= at;
  const tasks = {
    done: input.tasks.filter((t) => t.status === 'done' && t.resolved_by === 'system' && after(t.resolved_at)).length,
    retired: input.tasks.filter((t) => t.status === 'dismissed' && t.resolved_by === 'system' && after(t.resolved_at)).length,
    added: input.tasks.filter((t) => t.origin === 'system' && after(t.created_at)).length,
    onHold: input.onHold,
  };
  const approvalsSaved = input.events
    .filter((e) => e.type === 'approval_given' && e.created_at >= at && e.stage_id)
    .map((e) => ({ stageId: e.stage_id as string, version: typeof e.payload?.version_number === 'number' ? (e.payload.version_number as number) : null, at: e.created_at }));
  return { at, what: said.slice(0, 3), more: Math.max(0, said.length - 3), records, tasks, blocked, ...(approvalsSaved.length ? { approvalsSaved } : {}) };
}
