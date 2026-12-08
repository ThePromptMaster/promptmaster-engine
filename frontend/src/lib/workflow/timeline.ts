/**
 * The project's history in one list (14 Oct call, Sean: "you're having these
 * versions as you're going along … can you look up what you've done in the
 * past?"). Every saved version of every stage, and the decisions that moved
 * the project — approvals, reopened stages, brief changes, Go's assessments —
 * newest first. Built from what the workspace has already loaded: the
 * versions are the append-only record and the events are the log, so nothing
 * here is new state. Pure.
 */

import { coversOf, throughLabel } from './approval-covers';
import { statementsOf } from './fact-dependencies';
import { operationLabel } from './labels';
import { plainReason } from './plain-reason';
import type { StageDefinition, WorkflowEvent, WorkflowTemplate } from './types';

/**
 * What one change did, read from its event (26 Nov, L-290): the facts it replaced,
 * dropped or added, and the stages it reopened, each with why in the user's words.
 * The event always carried this; the timeline said only "The brief changed".
 */
export interface ChangeDetail {
  /** A fact replaced by another: the old statement and the new. */
  pairs: { from: string; to: string }[];
  removed: string[];
  added: string[];
  reopened: { stageId: string; reason: string }[];
  /** Choices the change set aside, to be made again. */
  setAside: string[];
}

const WORDS = /[\p{L}\p{N}]{3,}/gu;
const overlap = (a: string, b: string) => {
  const wa = new Set(a.toLowerCase().match(WORDS) ?? []);
  const wb = new Set(b.toLowerCase().match(WORDS) ?? []);
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared += 1;
  return shared / Math.min(wa.size, wb.size);
};

/** The change a `brief_changed` event recorded, or null for one that changed only wording. */
export function changeDetail(e: Pick<WorkflowEvent, 'type' | 'payload'>): ChangeDetail | null {
  if (e.type !== 'brief_changed' || !e.payload || e.payload.presentation_only) return null;
  const p = e.payload;
  const before = typeof p.before === 'string' ? p.before : '';
  const after = typeof p.after === 'string' ? p.after : '';
  const isFacts = p.field === 'facts';
  const was = isFacts ? statementsOf(before) : [];
  const now = isFacts ? statementsOf(after) : [];
  const removed = Array.isArray(p.changed_facts) ? (p.changed_facts as unknown[]).filter((x): x is string => typeof x === 'string') : was.filter((f) => !now.includes(f));
  const added = now.filter((f) => !was.includes(f));
  // Each replaced fact paired with the new one that says most of the same thing.
  const pairs: ChangeDetail['pairs'] = [];
  const left = [...added];
  const dropped: string[] = [];
  for (const from of removed) {
    let best = -1;
    let score = 0;
    left.forEach((to, i) => {
      const o = overlap(from, to);
      if (o > score) {
        score = o;
        best = i;
      }
    });
    if (best >= 0 && score >= 0.5) pairs.push({ from, to: left.splice(best, 1)[0] });
    else dropped.push(from);
  }
  const affected = Array.isArray(p.affected) ? (p.affected as { stage_id?: unknown; reason?: unknown }[]) : [];
  const reopened = affected
    .filter((a) => typeof a.stage_id === 'string')
    .map((a) => ({ stageId: a.stage_id as string, reason: plainReason(typeof a.reason === 'string' ? a.reason : '') ?? '' }));
  const aside = Array.isArray(p.decisions_set_aside) ? (p.decisions_set_aside as { choice?: unknown }[]) : [];
  return {
    pairs,
    removed: dropped,
    added: left,
    reopened,
    setAside: aside.map((d) => (typeof d.choice === 'string' ? d.choice : '')).filter(Boolean),
  };
}

export interface TimelineEntry {
  key: string;
  at: string;
  stageId: string;
  stageLabel: string;
  kind: 'version' | 'decision';
  /** One line: "v3 · Revised in chat", "Stage approved". */
  title: string;
  /** A version's source operation, so the screen can name it in its own language. */
  operation?: string;
  /** What changed, when it was recorded. */
  detail?: string;
  /** Set on a version: opening it shows that version on its stage. */
  versionId?: string;
  versionNumber?: number;
  /** The palette recorded on the version, for its colour. */
  colourScheme?: string | null;
  /** The colour the user chose for the version, if any. */
  colour?: string | null;
  /** The newest version of its stage. */
  current?: boolean;
  /** A brief or fact change: what it replaced and what it reopened (L-290). */
  change?: ChangeDetail;
  /** Stages a saved version reopened, or that a check kept, by id. */
  reopenedStages?: string[];
  /** Who approved this version, and when (L-377). */
  approved?: string;
}

/** Events that say something to a reader; the rest (jobs, cursor moves) are bookkeeping. */
export const DECISIONS: Partial<Record<WorkflowEvent['type'], string>> = {
  project_created: 'Project started',
  stage_marked_complete: 'Stage marked complete',
  stage_completed: 'Stage completed',
  stage_reopened: 'Stage reopened to change it',
  outline_approved: 'Outline approved',
  brief_changed: 'The brief changed',
  brief_change_dismissed: 'Kept the stages as they were',
  criterion_committed: 'Approval recorded by Go',
  objective_assessed: 'Objective checked',
  project_finalized: 'Project finished',
  project_reopened: 'Project reopened',
  routine_policy_changed: 'Routine decisions changed',
  web_access_changed: 'Web access changed',
  revision_refused: 'A revision was refused',
  version_shared: 'Recorded who has a version',
  approval_declined: 'Declined an approval',
  review_answered: 'A reviewer answered',
  version_predates_change: 'Saved from the project before a change; reopened',
  approval_given: 'Approved',
  stage_returned: 'Went back to an earlier stage',
  stage_blocked: 'Marked stuck',
};

/** A Go run that ended waiting on the user or stuck, as the timeline says it (L-377). */
export interface RunStop {
  at: string;
  status: string;
  reason: string;
}

/**
 * Who approved each version, and when, by version id (L-377, 29 Nov, Sean's Copper Fern: "Show who
 * approved each version and when, and display the approval for the version being viewed").
 */
export function approvalsByVersion(
  events: readonly (Pick<WorkflowEvent, 'type' | 'payload' | 'created_at'> & { stage_id?: string | null })[],
  /** The workflow's stages, to name the approving version on a version it covers (L-480). */
  stages: readonly Pick<StageDefinition, 'id' | 'label' | 'short_label'>[] = []
): Map<string, string[]> {
  const approvedBy = new Map<string, string[]>();
  for (const e of events) {
    const p = (e.payload ?? {}) as { version_id?: unknown; version_number?: unknown; evidence_version_id?: unknown; by?: unknown; policy?: unknown };
    const when = new Date(e.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    if (e.type === 'approval_given' && typeof p.version_id === 'string') {
      const who = typeof p.by === 'string' && p.by.trim() ? p.by.trim() : 'you';
      approvedBy.set(p.version_id, [...(approvedBy.get(p.version_id) ?? []), `approved by ${who}, ${when}`]);
      // The earlier record it approves: "approved through Human approval v3 · by you, 6 Dec" on Draft notice v3.
      for (const c of coversOf(e.payload)) {
        approvedBy.set(c.version_id, [...(approvedBy.get(c.version_id) ?? []), `approved through ${throughLabel(stages, e.stage_id ?? '', p.version_number)} · by ${who}, ${when}`]);
      }
    }
    if (e.type === 'criterion_committed' && p.policy === 'routine_decisions' && typeof p.evidence_version_id === 'string') {
      approvedBy.set(p.evidence_version_id, [...(approvedBy.get(p.evidence_version_id) ?? []), `approved by Go under your routine policy, ${when}`]);
    }
  }
  for (const [k, v] of approvedBy) approvedBy.set(k, [...new Set(v)]);
  return approvedBy;
}

/**
 * The line over a version being read that is not the current one (L-377): "Reading v1 · approved by
 * you, 29 Nov · v3 is current, awaiting approval". The approval said is the one given on this version.
 */
export function viewedVersionLine(input: {
  viewed: { id: string; version_number: number };
  current: { id: string; version_number: number };
  events: readonly Pick<WorkflowEvent, 'type' | 'payload' | 'created_at'>[];
  /** Approvals given on this version that the tick on the project still records, but no event does (before L-377). */
  tickedOn?: readonly string[];
  /** The current version waits for an approval of its own. */
  currentAwaits?: boolean;
  stages?: readonly Pick<StageDefinition, 'id' | 'label' | 'short_label'>[];
}): string {
  const said = approvalsByVersion(input.events, input.stages).get(input.viewed.id) ?? [];
  const approval = said.length ? said.join('; ') : input.tickedOn?.includes(input.viewed.id) ? 'approved' : 'not approved';
  return `Reading v${input.viewed.version_number} · ${approval} · v${input.current.version_number} is current${input.currentAwaits ? ', awaiting approval' : ''}`;
}

export function projectTimeline(
  template: Pick<WorkflowTemplate, 'stages'>,
  events: readonly WorkflowEvent[],
  stages: Record<string, { versions: readonly { id: string; version_number: number; source_operation: string; change_summary: string | null; created_at: string; colour_scheme?: string | null; colour?: string | null }[] } | undefined>,
  /** Where Go's runs stopped for the user, newest last (L-377). */
  stops: readonly RunStop[] = []
): TimelineEntry[] {
  const label = (id: string) => template.stages.find((s) => s.id === id)?.label ?? id;
  const out: TimelineEntry[] = [];
  const approvedBy = approvalsByVersion(events, template.stages);
  for (const s of template.stages) {
    const versions = stages[s.id]?.versions ?? [];
    const head = versions.at(-1)?.id;
    for (const v of versions) {
      out.push({
        key: `v-${v.id}`,
        at: v.created_at,
        stageId: s.id,
        stageLabel: s.label,
        kind: 'version',
        title: `v${v.version_number} · ${operationLabel(v.source_operation)}`,
        operation: v.source_operation,
        ...(v.change_summary ? { detail: v.change_summary } : {}),
        versionId: v.id,
        versionNumber: v.version_number,
        colourScheme: v.colour_scheme ?? null,
        colour: v.colour ?? null,
        current: v.id === head,
        ...(approvedBy.has(v.id) ? { approved: [...new Set(approvedBy.get(v.id))].join('; ') } : {}),
      });
    }
  }
  for (const st of stops) {
    if (!st.reason.trim()) continue;
    out.push({ key: `stop-${st.at}`, at: st.at, stageId: '', stageLabel: '', kind: 'decision', title: st.status === 'blocked' ? 'Go stopped: stuck' : 'Go stopped for you', detail: st.reason.slice(0, 600) });
  }
  events.forEach((e, i) => {
    let title = DECISIONS[e.type];
    let reason = typeof e.reason === 'string' && e.reason.trim() ? e.reason.trim() : undefined;
    let reopenedStages: string[] | undefined;
    // A version the user saved that reopened later stages says so (26 Nov).
    if (e.type === 'stage_version_saved' && e.actor === 'user' && Array.isArray(e.payload?.affected) && (e.payload!.affected as unknown[]).length) {
      title = 'Your change reopened later stages';
      reopenedStages = (e.payload!.affected as unknown[]).map((a) => (typeof a === 'string' ? a : typeof (a as { stage_id?: unknown })?.stage_id === 'string' ? (a as { stage_id: string }).stage_id : '')).filter(Boolean);
    }
    if (e.type === 'stage_marked_complete' && e.payload?.checked_unchanged) title = 'Checked after a change and kept';
    // The revision finished, with the user's approval of it still to give (L-362 follow-up).
    if (e.type === 'stage_marked_complete' && e.payload?.awaiting_approval) title = 'Revision saved; approval pending';
    if (e.type === 'stage_advanced' && e.payload?.awaiting_approval) title = 'Revision checked; your approval pending';
    if (e.type === 'version_shared') {
      const p = e.payload ?? {};
      if (typeof p.undoes === 'string') title = 'Took back a record of who has a version';
      else {
        const how = typeof p.how === 'string' && p.how ? ` (${p.how})` : '';
        reason = p.not_sending === true
          ? `They keep their version. ${typeof p.note === 'string' ? p.note : ''}`.trim()
          : `v${p.version_number} to ${p.to}, ${p.on}${how}`;
      }
    }
    if (e.type === 'review_answered') {
      const p = e.payload ?? {};
      reason = `${typeof p.by === 'string' ? p.by : ''}: ${p.decision} v${p.version_number}${typeof p.note === 'string' && p.note ? ` — ${p.note}` : ''}`;
    }
    if (e.type === 'approval_given') {
      const p = e.payload ?? {};
      title = `Approved v${p.version_number}`;
      reason = `${typeof p.label === 'string' ? `“${p.label}”` : ''}${typeof p.by === 'string' && p.by.trim() ? ` — ${p.by.trim()}` : ' — you'}${typeof p.note === 'string' && p.note ? `: ${p.note}` : ''}`;
    }
    if (e.type === 'approval_declined') {
      const p = e.payload ?? {};
      if (p.undone === true) title = 'Took back a decline';
      else reason = `v${p.version_number}${typeof p.by === 'string' && p.by ? `, by ${p.by}` : ''}${typeof p.note === 'string' && p.note ? `: ${p.note}` : ''}`;
    }
    if (!title) return;
    const change = changeDetail(e);
    out.push({
      key: `e-${i}-${e.created_at}`,
      at: e.created_at,
      stageId: e.stage_id,
      stageLabel: e.stage_id ? label(e.stage_id) : '',
      kind: 'decision',
      title,
      ...(reason ? { detail: reason } : {}),
      ...(change ? { change } : {}),
      ...(reopenedStages?.length ? { reopenedStages } : {}),
      // An approval opens the very version it was given on.
      ...(e.type === 'approval_given' && typeof e.payload?.version_id === 'string' ? { versionId: e.payload.version_id as string, ...(typeof e.payload.version_number === 'number' ? { versionNumber: e.payload.version_number } : {}) } : {}),
    });
  });
  // Newest first; a version and the event it caused share a moment, and the version reads first.
  return out.sort((a, b) => (a.at === b.at ? (a.kind === 'version' ? -1 : 1) : a.at < b.at ? 1 : -1));
}
