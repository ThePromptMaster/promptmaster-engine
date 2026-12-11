/**
 * The workflow engine: pure functions over a template and project state.
 *
 * No I/O, no model calls, no React. Everything here is deterministic, which is
 * what lets exit criteria be trustworthy — a gate that sometimes fails because
 * a network call timed out is a gate users learn to resent.
 */

import { tr } from '@/lib/i18n/store';
import { translate } from '@/lib/i18n/translate';
import { shownCheckText } from '@/lib/i18n/check-text';
import { templateWord } from '@/lib/i18n/templates';
import type { Locale } from '@/lib/i18n/locales';
import type { CarriedRow } from './settled-rows';
import type {
  OpenFindingRow,
  CriterionResult,
  ExitCriterion,
  StageContext,
  StageDefinition,
  StageEvaluation,
  StageState,
  WorkflowEvent,
  WorkflowState,
  WorkflowTemplate,
} from './types';
import { isDone, type BlockKind } from './types';

const isBlockKind = (k: unknown): k is BlockKind => k === 'tool_missing' || k === 'data_missing' || k === 'needs_decision';

export function getStage(
  template: WorkflowTemplate,
  stageId: string
): StageDefinition | undefined {
  return template.stages.find((s) => s.id === stageId);
}

// --- exit criteria ----------------------------------------------------------

/**
 * Whether a table's rows each need a decision before the stage is done. The
 * table's own "optional — does not block finishing" label reads this, and so
 * do Go and the outstanding-work list: until 8 Oct Go stopped for decisions on
 * rows its own page called optional (Sean, emails 2, 4, 6.6, 8).
 */
export function rowsRequired(stage: Pick<StageDefinition, 'exit_criteria'>): boolean {
  // 17 Nov (Sean, Hidden Innovation): a check stage whose "every finding decided"
  // rule says it does not block was still read as requiring every row, and its
  // undecided rows blocked the finish of a written memo. The rule's own word counts.
  return stage.exit_criteria.some((c) => (c.rule?.type === 'every_item_has_status' || c.rule?.type === 'all_findings_triaged') && c.blocking !== false);
}

/** Renderers whose artifact is a list of items that count rules can count. */
const COUNTABLE_RENDERERS = new Set(['list', 'review', 'outline', 'assess', 'outreach']);

function evaluateCriterion(
  criterion: ExitCriterion,
  stageId: string,
  ctx: StageContext,
  renderer?: string
): CriterionResult {
  const base = {
    id: criterion.id,
    label: criterion.label,
    blocking: criterion.blocking ?? false,
    ...(criterion.hint ? { hint: criterion.hint } : {}),
  };

  // A sign-off recorded as not applying to the current version is met, and says why (18 Nov).
  const na = ctx.manualChecks[criterion.id] ? undefined : ctx.notApplicable?.[criterion.id];
  // A reserved approval declined on this text is decided, not approved (28 Nov, L-347): nothing
  // asks for it again, and the page says Declined, by whom and on which version.
  // `declined` holds only the declines no approval on that version or a newer one outranks (29 Nov).
  const no = na ? undefined : ctx.declined?.[criterion.id];
  const manual = {
    ...base, manual: true, satisfied: Boolean(ctx.manualChecks[criterion.id]) || Boolean(na) || Boolean(no),
    ...(na ? { notApplicable: na.quote } : {}),
    ...(no ? { declined: { versionNumber: no.versionNumber, by: no.by, note: no.note, at: no.at, via: no.via } } : {}),
  };

  if (criterion.check === 'manual') {
    const left = criterion.leftToGo ? { leftToGo: criterion.leftToGo } : {};
    return criterion.authority === 'delegable' ? { ...manual, ...left, authority: 'delegable' } : manual;
  }

  const rule = criterion.rule;
  if (!rule) {
    // An auto criterion with no rule is a template authoring mistake. Degrade
    // to a manual checklist item rather than throwing: an admin editing a
    // template should get a checkbox, not a broken workflow.
    return { ...manual, degraded: true };
  }

  // A count rule on a stage with nothing to count — Book's "at least two
  // comparables" on the prose Positioning stage (PM-02) — can never be met by
  // anything the user does. Same degradation: let them tick it.
  if (
    (rule.type === 'min_items' || rule.type === 'every_item_has_status' || rule.type === 'every_item_has_fields' || rule.type === 'min_items_with_status') &&
    renderer !== undefined &&
    !COUNTABLE_RENDERERS.has(renderer)
  ) {
    return { ...manual, degraded: true, detail: manual.satisfied ? undefined : 'tick when the draft covers it' };
  }

  // Revision's "Accepted findings applied": the findings live on the review
  // stage before it, so on the long-form stage itself there are none, and the
  // rule read as satisfied before anything had been applied. Tick it instead.
  if (rule.type === 'all_findings_triaged' && renderer === 'long_form') {
    return { ...manual, degraded: true, detail: manual.satisfied ? undefined : 'tick once the findings are applied' };
  }

  switch (rule.type) {
    case 'artifact_non_empty':
      return { ...base, satisfied: Boolean(ctx.artifactNonEmpty[stageId]) };

    case 'field_non_empty':
      return { ...base, satisfied: (ctx.fields[rule.field] ?? '').trim().length > 0 };

    case 'min_items': {
      const have = ctx.itemCounts[stageId] ?? 0;
      return {
        ...base,
        satisfied: have >= rule.n,
        detail: have >= rule.n ? undefined : `${have} of ${rule.n}`,
      };
    }

    case 'all_sections_complete': {
      const { complete: done, total, cut = [] } = ctx.sections[stageId] ?? { total: 0, complete: 0 };
      return {
        ...base,
        // Zero sections is not "all complete" — it means drafting hasn't started.
        // A section cut off mid-sentence is written but not finished (8 Nov).
        satisfied: total > 0 && done >= total && cut.length === 0,
        detail: total === 0 ? 'no sections yet' : done < total ? `${done} of ${total}` : cut.length ? `${cut.length} cut off` : undefined,
      };
    }

    case 'every_item_has_status': {
      const missing = ctx.itemsMissingStatus[stageId] ?? 0;
      // A table that has not been drafted yet has no rows to be undecided,
      // and read as "done · ready to move on" while it was still being
      // written (production pass, 2026-10-01). A drafted table with no rows
      // is a different thing and stays a valid, finished answer.
      const drafted = ctx.artifactNonEmpty[stageId] === true;
      return {
        ...base,
        satisfied: drafted && missing === 0,
        detail: !drafted ? 'nothing drafted yet' : missing === 0 ? undefined : `${missing} still unresolved — each needs a decision`,
      };
    }

    // What PromptMaster can see for itself it should not ask the user to
    // vouch for: "each has a prediction and a disconfirmer" was a box to tick
    // on a table whose rows already had both columns (1 Oct, item 6).
    case 'every_item_has_fields': {
      const have = ctx.itemCounts[stageId] ?? 0;
      const gaps = ctx.itemFieldGaps?.[stageId] ?? {};
      const short = rule.fields.map((f) => gaps[f] ?? 0).reduce((a, b) => Math.max(a, b), 0);
      return {
        ...base,
        satisfied: have > 0 && short === 0,
        detail: have === 0 ? 'nothing to check yet' : short === 0 ? undefined : `${short} of ${have} incomplete`,
      };
    }

    // Three works named is not three works established (1 Oct, item 12).
    case 'min_items_with_status': {
      const counts = ctx.itemStatusCounts?.[stageId] ?? {};
      const have = rule.statuses.reduce((n, s) => n + (counts[s] ?? 0), 0);
      return { ...base, satisfied: have >= rule.n, detail: have >= rule.n ? undefined : `${have} of ${rule.n}` };
    }

    case 'outline_approved':
      return { ...base, satisfied: ctx.outlineApproved };

    case 'all_findings_triaged': {
      const held = ctx.findings[stageId] ?? { total: 0, triaged: 0 };
      const outstanding = held.total - held.triaged;
      // A review that has not been drafted has no findings to be untriaged,
      // and read as "nothing outstanding — move on" on a Critique stage Go
      // had just marked stuck for having no table (2 Oct, screenshot 2).
      // The same guard every_item_has_status has. A drafted table with no
      // rows is still a finished answer.
      const drafted = ctx.artifactNonEmpty[stageId] === true;
      return {
        ...base,
        satisfied: drafted && outstanding <= 0,
        detail: !drafted ? 'nothing drafted yet' : outstanding <= 0 ? undefined : `${outstanding} untriaged`,
      };
    }

    default: {
      // An unrecognised rule type — an admin added one this build predates.
      // Degrade to a manual check rather than a 500.
      const unknown = rule as { type: string };
      return { ...manual, degraded: true, label: `Manual check: ${unknown.type}` };
    }
  }
}

export function evaluateStage(
  template: WorkflowTemplate,
  stageId: string,
  ctx: StageContext
): StageEvaluation {
  const stage = getStage(template, stageId);
  if (!stage) {
    return { stageId, criteria: [], canAdvance: true, unmet: [] };
  }

  const criteria = [
    ...stage.exit_criteria.map((c) => evaluateCriterion(c, stageId, ctx, stage.renderer)),
    // What the user asked for in numbers, counted on the saved text (C1, 8 Oct).
    ...(ctx.measured?.[stageId] ?? []).map((m) => ({ ...m, blocking: true })),
    // A limit code could not count is said as not verified, and holds nothing up (4 Nov).
    ...(ctx.unverified?.[stageId] ?? []).map((m) => ({ ...m, blocking: false })),
  ];
  const unmet = criteria.filter((c) => !c.satisfied);
  return {
    stageId,
    criteria,
    unmet,
    // Only blocking criteria gate the happy path. Everything else is advice.
    canAdvance: unmet.every((c) => !c.blocking),
  };
}

/**
 * The work is done as far as PromptMaster can tell, and the only required
 * thing open is the user's say-so. One function, so the checklist, the stage
 * header and the rail cannot disagree about it: "complete" beside a stage
 * that is still open read as a contradiction (1 Oct, item 7; 2 Oct, item 3).
 */
export function approvalPending(criteria: readonly Pick<CriterionResult, 'satisfied' | 'blocking' | 'manual'>[]): boolean {
  const verified = criteria.filter((c) => !c.manual);
  const yours = criteria.filter((c) => c.manual);
  return verified.every((c) => c.satisfied || !c.blocking) && yours.some((c) => c.blocking && !c.satisfied);
}

// --- navigation -------------------------------------------------------------

export function nextSuggestedStage(
  template: WorkflowTemplate,
  state: WorkflowState
): string | null {
  const current = getStage(template, state.current_stage_id);
  if (current?.transitions.default_next) return current.transitions.default_next;

  // Fall back to the first stage that has not been dealt with, so a user who
  // jumped around still gets a sensible suggestion.
  const pending = template.stages.find((s) => {
    const status = state.stages[s.id]?.status ?? 'not_started';
    return s.required && !isDone(status) && status !== 'skipped';
  });
  return pending?.id ?? null;
}

/** The words on the button that starts a new round. */
export const nextRoundLabel = (stageShortLabel: string) => `Start the next round from ${stageShortLabel}`;

export interface TransitionOption {
  kind: 'advance' | 'skip' | 'return' | 'finish';
  toStageId: string | null;
  label: string;
  /** True when a criterion is unmet — the UI relabels to "Override and advance". */
  requiresNote: boolean;
  /**
   * Finish from any stage with what the project has (a tester via Sean, 26 Oct:
   * "a check all the boxes and finish option … with potential caveat to come
   * back"). Writes only `project_finalized`, with what was still open as its
   * caveats; no stage is marked complete and no approval is given.
   */
  early?: boolean;
}

export function availableTransitions(
  template: WorkflowTemplate,
  state: WorkflowState,
  evaluation: StageEvaluation,
  /**
   * Work that holds up the finish beyond this stage's own criteria (18 Nov,
   * Sean, Hidden Innovation: "3 of 3 done" and Finish, while two findings
   * stayed undecided on the review and Go said the objective was open).
   */
  opts: { blockingElsewhere?: number } = {}
): TransitionOption[] {
  const stage = getStage(template, state.current_stage_id);
  if (!stage) return [];

  const options: TransitionOption[] = [];
  const next = stage.transitions.default_next;

  if (next) {
    options.push({
      kind: 'advance',
      toStageId: next,
      label: evaluation.canAdvance ? 'Advance' : 'Override and advance',
      requiresNote: !evaluation.canAdvance,
    });
  } else {
    // Same rule as advancing: finishing past an unmet blocking criterion is
    // allowed, but it is a deviation, so it is named and asks why.
    const clear = evaluation.canAdvance && !opts.blockingElsewhere;
    options.push({
      kind: 'finish',
      toStageId: null,
      label: clear ? 'Finish' : 'Override and finish',
      requiresNote: !clear,
    });
  }

  if (stage.transitions.allow_skip && next) {
    options.push({ kind: 'skip', toStageId: next, label: 'Skip this stage', requiresNote: true });
  }

  const loop = stage.transitions.loop_to ? getStage(template, stage.transitions.loop_to) : undefined;
  if (loop) {
    options.push({ kind: 'return', toStageId: loop.id, label: nextRoundLabel(loop.short_label), requiresNote: false });
  }
  for (const id of stage.transitions.allow_return_to) {
    const target = getStage(template, id);
    if (target && id !== loop?.id) {
      options.push({
        kind: 'return',
        toStageId: id,
        label: `Return to ${target.short_label}`,
        requiresNote: false,
      });
    }
  }

  return options;
}

// --- projection -------------------------------------------------------------

/**
 * The events the project's current workflow is projected from: those after
 * the last `workflow_switched` (Sean, 26 Oct). A Quick answer project taken
 * into the full process keeps its earlier log as the record, but its stages
 * were the old workflow's; replaying them against the new one would put the
 * cursor on a stage that does not exist.
 */
export function liveEvents<E extends { type: string }>(events: E[]): E[] {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === 'workflow_switched') return events.slice(i + 1);
  }
  return events;
}

/**
 * The state a project starts from before any event is replayed.
 *
 * `resumeStageId` exists for a project whose event log is empty but which is
 * demonstrably not at the beginning — every project imported from /session is
 * exactly that: `projects.stage` records where the user got to, and no
 * `workflow_events` row was ever written for them. Without it, sixty-five
 * imported projects open on stage one with their finished output a click away
 * in the rail, which reads as data loss.
 *
 * It moves the cursor and nothing else. Earlier stages stay `not_started`
 * rather than being back-filled as `complete`: we know where the user was, and
 * inventing completions they never recorded would put fiction in the one place
 * the app treats as the record.
 */
export function initialState(
  template: WorkflowTemplate,
  resumeStageId?: string | null
): WorkflowState {
  const resume = resumeStageId ? getStage(template, resumeStageId) : undefined;
  const start = resume ?? template.stages[0];
  return {
    current_stage_id: start?.id ?? '',
    stages: start ? { [start.id]: { status: 'in_progress' } } : {},
  };
}

/**
 * Rebuild workflow state from the event log.
 *
 * Events are the record; state is a projection. Deriving it in exactly one
 * place is what makes that true by construction rather than by everyone
 * remembering to keep two things in sync.
 */
export function projectState(
  template: WorkflowTemplate,
  events: WorkflowEvent[],
  /**
   * Where to start when there is nothing to replay — `projects.stage`, the
   * denormalised cursor. Ignored the moment a single event exists, because
   * from then on the log is the record and a cursor that disagrees with it is
   * stale by definition.
   */
  resumeStageId?: string | null
): WorkflowState {
  events = liveEvents(events);
  const state = initialState(template, events.length === 0 ? resumeStageId : undefined);
  const order = template.stages.map((s) => s.id);

  const set = (id: string, patch: Partial<StageState>) => {
    state.stages[id] = { ...(state.stages[id] ?? { status: 'not_started' }), ...patch };
  };
  // Moving into a stage that is awaiting a recheck does not recheck it (19 Oct,
  // FIELDGUIDE copy): Realign, built on Output v5, became "in progress" when
  // Go moved on from Output v8, so its repair never ran and Go checked the
  // old version twice as if it were the new package.
  // When each stage last changed, and when each skipped stage was skipped: a
  // skipped stage keeps its old draft, and coming back to it after an earlier
  // stage changed is coming back to work built on something else.
  const changedAt: Record<string, string> = {};
  const skippedAt: Record<string, string> = {};
  const enter = (id: string, at: string) => {
    const status = state.stages[id]?.status;
    const skipped = skippedAt[id];
    const changed = status === 'skipped' && skipped
      ? order.slice(0, order.indexOf(id)).find((u) => (changedAt[u] ?? '') > skipped)
      : undefined;
    if (changed) {
      const label = template.stages[order.indexOf(changed)]?.label ?? changed;
      set(id, { status: 'stale', entered_at: at, skipped_reason: undefined, stale: { reason: `${label} changed after this stage was skipped.`, since: at, was: 'in_progress' } });
    } else {
      set(id, status === 'stale' ? { entered_at: at } : { status: 'in_progress', entered_at: at });
    }
    state.current_stage_id = id;
  };

  // A stage the user asked for, added while a stage before it was not finished, waits; it is entered once
  // every stage before it is finished, even when the cursor is already past it (7 Dec hand pass, a North Pier
  // rebuild: Press check was added while Job recap awaited its recheck, the cursor stayed on Release handoff,
  // and Go repaired the handoff and asked for its approval with Press check never written).
  const waitingAsked = new Set<string>();
  const enterWaitingAsked = (at: string) => {
    for (const id of [...waitingAsked]) {
      const i = order.indexOf(id);
      const status = state.stages[id]?.status;
      if (i < 0 || (status && status !== 'not_started')) {
        waitingAsked.delete(id);
        continue;
      }
      // The cursor before it reaches it in order.
      if (order.indexOf(state.current_stage_id ?? '') <= i) continue;
      if (!order.slice(0, i).every((u) => isDone(state.stages[u]?.status) || state.stages[u]?.status === 'skipped')) continue;
      waitingAsked.delete(id);
      enter(id, at);
    }
  };

  for (const event of events) {
    projectEvent(event);
    if (waitingAsked.size) enterWaitingAsked(event.created_at);
  }

  function projectEvent(event: WorkflowEvent) {
    switch (event.type) {
      case 'stage_entered':
        enter(event.stage_id, event.created_at);
        break;

      // Legacy: every log written before PM-13 projects exactly as it did.
      case 'stage_completed':
        set(event.stage_id, { status: 'complete', completed_at: event.created_at, left_open: false, stale: undefined });
        if (event.to_stage_id) {
          enter(event.to_stage_id, event.created_at);
        }
        break;

      case 'stage_marked_complete': {
        const evidence = event.payload?.evidence_version_id;
        // C5: closing a reopened stage on different evidence than before
        // means the work after it was built on something else. Mark that
        // work stale (the rail's "recheck"), never delete it — derived from
        // the events alone, no timestamps.
        // The same holds for a stage that was left open and is closed later
        // on a different version than it was left with: the stages after it
        // were written against the earlier one (1 Oct, item 1: "if an
        // upstream decision changes, anything downstream that may have been
        // affected should be flagged for recheck"). Closing it by ticking a
        // box, on the version it was left with, flags nothing.
        const prior = state.stages[event.stage_id];
        const before = prior?.evidence_version_id ?? prior?.left_version_id;
        if (typeof evidence === 'string' && evidence !== before) changedAt[event.stage_id] = event.created_at;
        if (!event.to_stage_id && typeof evidence === 'string' && before && before !== evidence) {
          const cutoff = order.indexOf(event.stage_id);
          // A stage already written from this version used nothing older (L-409).
          const readBy = Array.isArray(event.payload?.read_by) ? (event.payload.read_by as unknown[]).filter((x): x is string => typeof x === 'string') : [];
          // With its reason and time, like every other reopening (13 Oct): a
          // stale stage with no `since` was never counted as repaired, so Go
          // repaired it again and again.
          const label = template.stages[cutoff]?.label ?? event.stage_id;
          // And a draft still in progress written before this version (3 Dec second pass, Oak Hall: the
          // Final handoff awaiting approval was assembled from Draft labels v1 when v3 was completed).
          const draftsBefore = Array.isArray(event.payload?.written_before) ? (event.payload.written_before as unknown[]).filter((x): x is string => typeof x === 'string') : [];
          order.forEach((id, i) => {
            const was = state.stages[id]?.status;
            const draft = was === 'in_progress' && draftsBefore.includes(id);
            if (i > cutoff && (isDone(was) || draft) && !readBy.includes(id)) {
              set(id, { status: 'stale', stale: { reason: `${label} was completed again on a different version after this stage used it.`, since: event.created_at, was: was! } });
            }
          });
        }
        set(event.stage_id, {
          status: typeof evidence === 'string' ? 'completed_with_artifact' : 'complete',
          evidence_version_id: typeof evidence === 'string' ? evidence : undefined,
          completed_at: event.created_at,
          left_open: false,
          awaiting_approval: undefined,
          blocked: undefined,
          stale: undefined,
        });
        if (event.to_stage_id) {
          enter(event.to_stage_id, event.created_at);
        }
        break;
      }

      // Moving on is not finishing (PM-13): the stage stays in progress,
      // flagged as left open, and says so on the rail.
      case 'stage_advanced': {
        const left = event.payload?.left_version_id;
        set(event.stage_id, {
          status: 'in_progress', left_open: true,
          ...(typeof left === 'string' ? { left_version_id: left } : {}),
          ...(event.reason ? { left_reason: event.reason } : {}),
          // A repaired stage left for the user's approval is no longer waiting for its recheck (L-407).
          ...(event.payload?.awaiting_approval ? { stale: undefined, awaiting_approval: true } : { awaiting_approval: undefined }),
        });
        if (event.to_stage_id) {
          enter(event.to_stage_id, event.created_at);
        }
        break;
      }

      case 'stage_blocked': {
        const kind = event.payload?.block_kind;
        const primary: BlockKind = kind === 'tool_missing' || kind === 'data_missing' ? kind : 'needs_decision';
        // Several reasons may hold at once (31 Oct, Sean: "needs a tool" and
        // "needs a decision" on the same run); `block_kind` stays the first.
        const listed = Array.isArray(event.payload?.block_kinds) ? (event.payload.block_kinds as unknown[]).filter(isBlockKind) : [];
        const kinds = [primary, ...listed.filter((k) => k !== primary)];
        set(event.stage_id, {
          status: 'blocked',
          blocked: {
            kind: primary,
            ...(kinds.length > 1 ? { kinds } : {}),
            reason: event.reason ?? '',
            ...(event.payload?.inputs_at_block ? { inputs: event.payload.inputs_at_block } : {}),
          },
        });
        break;
      }

      case 'stage_unblocked': {
        const was = state.stages[event.stage_id]?.blocked;
        set(event.stage_id, {
          status: 'in_progress', blocked: undefined,
          ...(was ? { last_block: { kind: was.kind, ...(was.kinds ? { kinds: was.kinds } : {}), ...(was.inputs ? { inputs: was.inputs } : {}) } } : {}),
        });
        break;
      }

      // C5: back to in progress, cursor unmoved, earlier evidence remembered
      // so that closing it again on new evidence can flag the work after it.
      case 'stage_reopened':
        set(event.stage_id, { status: 'in_progress', left_open: false, blocked: undefined });
        break;

      case 'project_finalized':
        state.project_status = 'finalized';
        break;

      case 'project_reopened':
        state.project_status = 'active';
        break;

      case 'stage_skipped':
        set(event.stage_id, { status: 'skipped', skipped_reason: event.reason });
        skippedAt[event.stage_id] = event.created_at;
        if (event.to_stage_id) {
          enter(event.to_stage_id, event.created_at);
        }
        break;

      // 5 Oct (Sean): a change to an authoritative input reopens what relied
      // on it, and only that. Which stages relied on it was judged when the
      // change was saved (lib/workflow/brief-change.ts) and is on the event.
      case 'brief_changed':
      case 'version_predates_change': {
        const affected = Array.isArray(event.payload?.affected) ? (event.payload.affected as { stage_id?: unknown; reason?: unknown }[]) : [];
        // A stage whose decision the change took back (L-272) is no longer done: its
        // approval is the user's to give again. Reopened as a draft in progress, so the
        // version its repair saves answers the reopening and Go asks for the decision,
        // rather than repairing it again until it gives up (22 Nov, production pass).
        const aside = new Set(
          (Array.isArray(event.payload?.decisions_set_aside) ? (event.payload.decisions_set_aside as { stageId?: unknown }[]) : [])
            .map((d) => d.stageId)
            .filter((x): x is string => typeof x === 'string')
        );
        for (const a of affected) {
          const id = typeof a.stage_id === 'string' ? a.stage_id : '';
          const was = state.stages[id]?.status;
          // A draft in progress that used the old value is reopened too (8 Oct). A decision
          // stage already waiting for Go to record a choice is re-marked when that choice is
          // set aside (L-275): left as it was, its repair still said "record the decision"
          // after the approval had been taken back.
          const reason = typeof a.reason === 'string' ? a.reason : '';
          // Already waiting for its recheck: the newer change's reason replaces the older one, and
          // `since` stays the first change (28 Nov, Sean, Helix Birch; L-339: the warning said the
          // role was now remote after D5 had restored Milwaukee relocation).
          const st = state.stages[id];
          if (id && was === 'stale' && st?.stale && !aside.has(id) && reason) {
            set(id, { stale: { ...st.stale, reason } });
            continue;
          }
          if (!id || !(isDone(was) || was === 'in_progress' || (aside.has(id) && was === 'stale'))) continue;
          set(id, { status: 'stale', stale: { reason, since: event.created_at, was: aside.has(id) ? 'in_progress' : was! } });
        }
        break;
      }

      // 7 Oct (Sean, workshop test): Output was revised to v2, and the final
      // review went on presenting v1 as current and feasible, even after a
      // manual recheck. A save on an earlier stage reopens the work after it
      // that is done, saying which change did it — as a brief change does.
      case 'stage_version_saved': {
        const cutoff = order.indexOf(event.stage_id);
        if (cutoff < 0) break;
        changedAt[event.stage_id] = event.created_at;
        // A draft in progress that was reopened is answered by its next
        // version, made with the change known (13 Oct, Sean's PINE pack: the
        // objective check's "measured 150 words" stayed on Output through a
        // 99-word revision, and Go repeated it four times).
        const own = state.stages[event.stage_id];
        if (own?.status === 'stale' && own.stale?.was === 'in_progress' && own.stale.since <= event.created_at) {
          set(event.stage_id, { status: 'in_progress', stale: undefined });
        }
        const label = template.stages[cutoff]?.label ?? event.stage_id;
        const n = event.payload?.version_number;
        const reason = `${label} was changed${typeof n === 'number' ? ` (now v${n})` : ''} after this stage used it.`;
        // Named on the event when it was saved: done stages after it, and
        // drafts in progress after it (8 Oct). Older events: done stages.
        const named = Array.isArray(event.payload?.affected) ? (event.payload.affected as unknown[]).filter((x): x is string => typeof x === 'string') : null;
        order.forEach((id, i) => {
          const st = state.stages[id];
          const was = st?.status;
          if (i <= cutoff) return;
          if (named ? named.includes(id) && (isDone(was) || was === 'in_progress') : isDone(was)) {
            set(id, { status: 'stale', stale: { reason, since: event.created_at, was: was! } });
          } else if (was === 'stale' && st?.stale?.reason.startsWith(`${label} was changed`)) {
            // Already reopened by an earlier save of the same stage: the reason
            // names the version it is now (8 Nov, production: a screen said
            // "Core plan v6" beside a current v7). `since` stays the first change.
            set(id, { stale: { ...st.stale, reason } });
          }
        });
        break;
      }

      case 'brief_change_dismissed': {
        const at = event.payload?.change_at;
        // "Keep it as it is" on one stage (13 Oct): only the stages named.
        const only = Array.isArray(event.payload?.stage_ids) ? (event.payload.stage_ids as unknown[]).filter((x): x is string => typeof x === 'string') : null;
        for (const id of order) {
          const s = state.stages[id];
          if (only && !only.includes(id)) continue;
          if (s?.status === 'stale' && s.stale && s.stale.since === at) set(id, { status: s.stale.was, stale: undefined });
        }
        break;
      }

      // 25 Oct: a stage added while the project runs is the next work, so it
      // is entered. `effectiveTemplate` has already put it in the order.
      case 'stage_added': {
        if (event.payload?.activate !== false) enter(event.stage_id, event.created_at);
        else if ((event.payload?.stage as { asked?: unknown } | undefined)?.asked === true) waitingAsked.add(event.stage_id);
        // A stage the user asked for, put before finished work, is read by that work: it is rechecked
        // (L-401, the client's Maple Room and Oak Hall: the handoff went to its approval without the stage
        // the user had added before it).
        const asked = (event.payload?.stage as { asked?: unknown } | undefined)?.asked === true;
        const at = order.indexOf(event.stage_id);
        if (asked && at >= 0) {
          const label = template.stages[at]?.label ?? event.stage_id;
          order.forEach((id, i) => {
            const was = state.stages[id]?.status;
            if (i > at && isDone(was)) {
              set(id, { status: 'stale', stale: { reason: `"${label}" was added before this stage at your request; this stage now draws on it.`, since: event.created_at, was: was! } });
            }
          });
        }
        break;
      }

      case 'stage_returned': {
        const target = event.to_stage_id ?? event.stage_id;
        // Work after the point returned to is marked stale, never deleted —
        // the user may well keep it.
        const cutoff = order.indexOf(target);
        const label = template.stages[cutoff]?.label ?? target;
        order.forEach((id, i) => {
          const was = state.stages[id]?.status;
          if (i > cutoff && isDone(was)) {
            set(id, { status: 'stale', stale: { reason: `The work went back to ${label} after this stage used it.`, since: event.created_at, was: was! } });
          }
        });
        set(target, { status: 'in_progress', entered_at: event.created_at });
        state.current_stage_id = target;
        changedAt[target] = event.created_at;
        break;
      }

      default:
        // Content events (outline_approved, section_written, job_*) belong on
        // the timeline but do not move the cursor.
        break;
    }
  }

  return state;
}

/**
 * A left-open stage — moved past with requirements still open (PM-13) — is
 * neither done nor ahead. Counting it as "to go" made a finished Book read
 * "12 done · 1 to go" (Sean, 28 Sep, item 20: Positioning). It is reported on
 * its own so the caption can say what it is.
 */
export function progressSummary(
  template: WorkflowTemplate,
  state: WorkflowState,
  /**
   * Done stages whose approval was given on an earlier text (`reapprovalByStage`):
   * counted on their own, not as done (L-273, 21 Nov, Sean, warehouse: "5 done · 0
   * to go" with ticks beside Approve option and Final memo while the same screen
   * said "2 approvals to re-confirm" and "Needs your decision").
   */
  reapprove?: Readonly<Record<string, unknown>>,
  /**
   * Stages whose only required item left is the user's approval of the current version (L-406, a
   * client's Northline, Birch Studio and Cedar Span: "3 done · 0 to go · 1 still open" while the last
   * stage's v4 was being checked and its approval was pending). Counted on their own, never as done,
   * and their approval is not counted again as "still open".
   */
  awaiting?: ReadonlySet<string>
) {
  let complete = 0;
  let skipped = 0;
  let leftOpen = 0;
  const reapproveIds: string[] = [];
  const awaitingIds: string[] = [];
  for (const stage of template.stages) {
    const st = state.stages[stage.id];
    const status = st?.status;
    if (isDone(status) && reapprove?.[stage.id]) reapproveIds.push(stage.id);
    // A stage the user moved past stays "left open"; one Go left for the approval of a repair is awaiting it.
    else if (awaiting?.has(stage.id) && (isDone(status) || (status === 'in_progress' && (!st?.left_open || st.awaiting_approval)))) awaitingIds.push(stage.id);
    else if (isDone(status)) complete += 1;
    else if (status === 'skipped') skipped += 1;
    else if (status === 'in_progress' && st?.left_open) leftOpen += 1;
  }
  return {
    complete,
    skipped,
    leftOpen,
    reapprove: reapproveIds.length,
    reapproveIds,
    awaiting: awaitingIds.length,
    awaitingIds,
    remaining: template.stages.length - complete - skipped - leftOpen - reapproveIds.length - awaitingIds.length,
    total: template.stages.length,
  };
}

/**
 * Per stage: the approvals given on an earlier text than the stage holds now
 * (L-273). The rail draws such a done stage as "re-approve", not a tick, and the
 * count puts it apart from "done". Read from the same outstanding items as the
 * caption, so the two cannot disagree.
 */
export function reapprovalByStage(
  items: readonly OutstandingItem[]
): Record<string, { approvals: string[]; version: number; current: number; sections?: { changed: string[]; unchanged: string[] } }> {
  const out: Record<string, { approvals: string[]; version: number; current: number; sections?: { changed: string[]; unchanged: string[] } }> = {};
  for (const item of items) {
    if (item.kind !== 'approval_on_earlier_version') continue;
    const at = out[item.stageId];
    if (at) {
      at.approvals.push(item.approval);
      at.version = Math.min(at.version, item.version);
      // Two approvals on different versions: what changed is no longer one comparison.
      if (!item.sections || at.version !== item.version) delete at.sections;
    } else out[item.stageId] = { approvals: [item.approval], version: item.version, current: item.current, ...(item.sections ? { sections: item.sections } : {}) };
  }
  return out;
}

/**
 * The sidebar's line: stages by status, then what is still open beyond them —
 * the same outstanding work Go stops on (12 Oct; Sean: "4 done · 1 skipped ·
 * 0 to go" beside a Go waiting on corrections, three times in one day).
 */
export function progressCaptionText(
  progress: Omit<ReturnType<typeof progressSummary>, 'reapprove' | 'reapproveIds' | 'awaiting' | 'awaitingIds'> & { reapprove?: number; reapproveIds?: readonly string[]; awaiting?: number; awaitingIds?: readonly string[] },
  finished: boolean,
  outstanding: readonly OutstandingItem[] = [],
  /**
   * Go stopped on the objective check, which the outstanding list names as the objective's own item (L-479, the
   * client's Amber Compass: every stage done, Go waiting on the check, and the caption said nothing of it).
   */
  goOnObjective = false
): string {
  const waiting = outstanding.some((o) => o.kind === 'go_waiting');
  // A stale stage is already counted "to go"; the rest is open on top of the stages.
  // A re-approval is counted once, as one (L-362): it holds the finish but is not "still open" too.
  // A stage awaiting only its approval is counted once, as awaiting it (L-406).
  const awaitingIds = new Set(progress.awaitingIds ?? []);
  const open = outstanding.filter((o) => blocksCompletion(o) && o.kind !== 'stale_stage' && o.kind !== 'go_waiting' && o.kind !== 'objective_not_rechecked' && o.kind !== 'approval_on_earlier_version' && !(o.kind === 'unmet_blocking' && awaitingIds.has(o.stageId))).length;
  // A done stage to re-approve is counted as a stage (L-273); an approval on a stage not done is listed apart.
  const counted = new Set(progress.reapproveIds ?? []);
  const reconfirm = outstanding.filter((o) => o.kind === 'approval_on_earlier_version' && !counted.has(o.stageId)).length;
  // In the interface's language (client, 21 Oct): the rail's caption is read, not parsed.
  return [
    finished ? tr('progress.finished') : null,
    tr('progress.done', { count: progress.complete }),
    progress.skipped > 0 ? tr('progress.skipped', { count: progress.skipped }) : null,
    progress.leftOpen > 0 ? tr('progress.leftOpen', { count: progress.leftOpen }) : null,
    (progress.reapprove ?? 0) > 0 ? tr('progress.reapprove', { count: progress.reapprove ?? 0 }) : null,
    (progress.awaiting ?? 0) > 0 ? tr('progress.awaiting', { count: progress.awaiting ?? 0 }) : null,
    progress.remaining > 0 || !finished ? tr('progress.toGo', { count: progress.remaining }) : null,
    open > 0 ? tr('progress.stillOpen', { count: open }) : null,
    outstanding.some((o) => o.kind === 'objective_not_rechecked') ? tr('progress.objectiveNotRechecked') : null,
    reconfirm > 0 ? tr('progress.reconfirm', { count: reconfirm }) : null,
    waiting ? tr('progress.goWaiting') : goOnObjective ? tr('progress.goWaitingObjective') : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The stages not yet done, skipped or left open, by name: the required ones,
 * and the optional ones that can be skipped. What "the workflow is not
 * finished" means, from the same statuses the sidebar counts.
 */
export function remainingStages(template: WorkflowTemplate, state: WorkflowState): { required: string[]; optional: string[] } {
  const required: string[] = [];
  const optional: string[] = [];
  for (const s of template.stages) {
    const st = state.stages[s.id];
    if (isDone(st?.status) || st?.status === 'skipped' || (st?.status === 'in_progress' && st.left_open)) continue;
    (s.required === false ? optional : required).push(s.short_label ?? s.label);
  }
  return { required, optional };
}

/** Stages moved past with requirements still open, in workflow order. */
export function leftOpenStages(template: WorkflowTemplate, state: WorkflowState): StageDefinition[] {
  return template.stages.filter((s) => {
    const st = state.stages[s.id];
    return st?.status === 'in_progress' && Boolean(st.left_open);
  });
}

/**
 * Finished stages the user reopened to change (C5), in workflow order: in
 * progress again, not left open, and not the stage the project is on. Apply
 * and continue closes every one of them before Go carries on (21 Oct).
 */
export function reopenedStages(template: WorkflowTemplate, state: WorkflowState): StageDefinition[] {
  return template.stages.filter((s) => {
    const st = state.stages[s.id];
    return s.id !== state.current_stage_id && st?.status === 'in_progress' && !st.left_open;
  });
}

/**
 * Does ticking a box close a stage that was left open?
 *
 * A stage moved past with a required box unticked stayed open for good: the
 * only "Mark complete" lived on the current stage's menu, and ticking the box
 * later recorded the tick and nothing else. Once the last blocking requirement
 * of a left-open stage is met, the tick is the user declaring it done, and the
 * caller writes `stage_marked_complete` (actor 'user') without moving the
 * cursor. Pure: the caller passes the context as it will be after the tick.
 */
export function tickClosesStage(
  template: WorkflowTemplate,
  state: WorkflowState,
  stageId: string,
  ctxAfterTick: StageContext
): boolean {
  const st = state.stages[stageId];
  if (!st || st.status !== 'in_progress' || !st.left_open) return false;
  return evaluateStage(template, stageId, ctxAfterTick).canAdvance;
}

// --- project completion (PM-14) ------------------------------------------------

/**
 * The stage that holds what the project exists to produce.
 *
 * Sean: "Project completion should depend on the actual objective/artifact
 * being completed, not just every workflow stage being checked off." In a
 * workflow with long-form drafting the deliverable is the manuscript, which
 * lives on the first long-form stage (revision and editing work on it too);
 * otherwise it is the last required prose stage — Single output's Output, not
 * its optional Realign.
 */
export function deliverableStage(template: WorkflowTemplate): StageDefinition | undefined {
  const longForm = template.stages.find((s) => s.renderer === 'long_form');
  if (longForm) return longForm;
  // An outreach round delivers its emails (27 Nov pass: the Brief was judged as the deliverable,
  // and the objective check asked for drafts that existed).
  return [...template.stages].reverse().find((s) => s.required && (s.renderer === 'prose' || (s.renderer === 'outreach' && s.outreach?.part === 'drafts')));
}

/** Is the deliverable itself done? For a manuscript, every section; otherwise a non-empty draft. */
export function deliverableDone(
  stage: StageDefinition,
  ctx: Pick<StageContext, 'artifactNonEmpty' | 'sections'>
): boolean {
  if (stage.renderer === 'long_form') {
    const { total, complete } = ctx.sections[stage.id] ?? { total: 0, complete: 0 };
    return total > 0 && complete >= total;
  }
  return Boolean(ctx.artifactNonEmpty[stage.id]);
}

export interface CompletionSummary {
  deliverable: StageDefinition | undefined;
  deliverableDone: boolean;
  completed: number;
  withArtifact: number;
  skipped: number;
  leftOpen: number;
  /** The left-open stages by name, so Finish can say which, not just how many. */
  leftOpenStages: StageDefinition[];
  blocked: number;
  notStarted: number;
  /**
   * Everything still open in the project (`outstandingWork`). Finishing with
   * any of it asks for a reason, which is recorded (6 Oct).
   */
  outstanding: OutstandingItem[];
}

/**
 * What finishing the project would be finishing. `deliverableDone` is the
 * question that matters; the counts are context, not a gate.
 */
export function completionSummary(
  template: WorkflowTemplate,
  state: WorkflowState,
  ctx: Pick<StageContext, 'artifactNonEmpty' | 'sections'> & Partial<StageContext>,
  extras: OutstandingExtras = {}
): CompletionSummary {
  const stage = deliverableStage(template);
  const done = stage ? deliverableDone(stage, ctx) : false;

  const summary: CompletionSummary = {
    deliverable: stage,
    deliverableDone: done,
    completed: 0,
    withArtifact: 0,
    skipped: 0,
    leftOpen: 0,
    leftOpenStages: leftOpenStages(template, state),
    blocked: 0,
    notStarted: 0,
    outstanding: outstandingWork(template, state, ctx, extras),
  };
  for (const s of template.stages) {
    const st = state.stages[s.id];
    const status = st?.status ?? 'not_started';
    if (isDone(status)) summary.completed += 1;
    if (status === 'completed_with_artifact') summary.withArtifact += 1;
    if (status === 'skipped') summary.skipped += 1;
    if (status === 'blocked') summary.blocked += 1;
    if (status === 'not_started') summary.notStarted += 1;
    if (st?.left_open && status === 'in_progress') summary.leftOpen += 1;
  }
  return summary;
}

// --- outstanding work, project-wide (6 Oct) -------------------------------------

/**
 * One thing still open somewhere in the project.
 *
 * Sean, 6 Oct: "The UI simultaneously said nothing was outstanding while
 * Summary needed rechecking and Go was waiting for me", and "the interface
 * displayed 'Ready to move on' and allowed me to finish the project despite
 * the unresolved finding." Every readiness message read the current stage's
 * blocking criteria and nothing else. This list is what they read now — the
 * transition bar, the recommendations, the finish dialog, and Go's
 * "objective complete" — so they cannot disagree with one another.
 *
 * It counts open findings and unconfirmed proposals whatever the template's
 * `blocking` flag says: a check stage's findings default to non-blocking, and
 * a finding nobody has resolved is still unresolved work.
 */
export type OutstandingItem =
  | { kind: 'stale_stage'; stageId: string; label: string; reason: string }
  /** `rows`: the undecided rows themselves, so a stop can name them (1 Nov: "which finding is it?"). */
  | { kind: 'open_findings'; stageId: string; label: string; count: number; optional?: boolean; rows?: OpenFindingRow[] }
  | { kind: 'unconfirmed_proposals'; stageId: string; label: string; count: number; optional?: boolean }
  /**
   * Rows carried forward or deferred that say an objective requirement is
   * unmet (C2, 8 Oct): settled as rows, not as work. "Carrying an issue
   * forward should not turn an unmet requirement into 'Objective met'."
   */
  | { kind: 'carried_forward'; stageId: string; label: string; rows: string[]; items?: CarriedRow[] }
  | { kind: 'unmet_blocking'; stageId: string; label: string; criteria: string[] }
  | { kind: 'blocked_stage'; stageId: string; label: string; reason: string }
  /** Written sections the model stopped at its length limit (8 Nov): the text ends mid-sentence. */
  | { kind: 'cut_sections'; stageId: string; label: string; sections: string[] }
  /** Sources still to be read in full (17 Nov): listed, never holding up the finish. */
  | { kind: 'pending_research'; stageId: string; label: string; rows: OpenFindingRow[] }
  /**
   * The latest check of the stage's current draft says it is incomplete or
   * off the objective, and Go will not move on past it (18 Oct). A model's
   * judgment, so it is listed but holds nothing up (`blocksCompletion`).
   */
  | { kind: 'check_says'; stageId: string; label: string; says: string }
  | { kind: 'go_waiting'; label: string; need: string }
  | { kind: 'objective_unmet'; label: string; blockers: string[]; next?: string | null }
  /** The check said not met and the work has changed since: it has to be checked again (5 Nov). */
  | { kind: 'objective_not_rechecked'; label: string }
  /** The user approved an earlier text than the stage holds now (5 Nov). Listed; it holds nothing up. */
  | { kind: 'approval_on_earlier_version'; stageId: string; criterionId?: string; label: string; approval: string; version: number; current: number; sections?: { changed: string[]; unchanged: string[] } }
  /**
   * A folder's rule and something said lower down disagree, and the user has
   * not chosen (24 Nov, L-280). It holds the finish, and the stages named in `held`.
   */
  | { kind: 'inherited_mismatch'; label: string; conflictId: string; upper: MismatchLevel; rule: string; lower: MismatchLevel | null; note: string; held: string[] }
  /**
   * A correction a check accepted that the stage's text does not have yet (L-505, the client's Cedar Span). It holds
   * the finish: the record is not ready until the correction is in it, or the row is decided otherwise.
   */
  | { kind: 'correction_pending'; stageId: string; label: string; from: string; rows: string[] }
  /** A change the user recorded with its impact shown first, neither taken up nor left yet (L-505, Oak Hall copy). */
  | { kind: 'change_waiting'; label: string; stages: string[] };

/** Where one side of a mismatch was set: a folder by name and kind; null is the project itself. */
export interface MismatchLevel {
  name: string;
  kind: 'workspace' | 'client' | 'search' | 'folder' | null;
}

export interface OutstandingExtras {
  /** Go stopped and is waiting on the user: what it needs, in one line. */
  goWaiting?: string | null;
  /** The latest objective assessment said the objective is not met. */
  /** `next`: a next task that can be done now (25 Oct): the objective is open, not stuck. */
  objectiveUnmet?: { blockers: string[]; next?: string | null } | null;
  /** What the latest check of the current stage's draft holds against it (`checkVerdict`). */
  checkSays?: { stageId: string; says: string } | null;
  /** The latest assessment said not met and the work has changed since (`objectiveNotRechecked`). */
  objectiveNotRechecked?: boolean;
  /** Approvals given on an earlier text than the stage holds now (`approvalsOnEarlierVersion`). */
  approvalsOnEarlier?: readonly { stageId: string; criterionId?: string; label: string; approval: string; version: number; current: number }[];
  /** Mismatches between a folder's rule and something said lower down, not chosen yet (`mismatchOutstanding`). */
  inheritedMismatches?: readonly { conflictId: string; upper: MismatchLevel; rule: string; lower: MismatchLevel | null; note: string; held: string[] }[];
}

export function outstandingWork(
  template: WorkflowTemplate,
  state: WorkflowState,
  ctx: Partial<Pick<StageContext, 'findings' | 'itemsProposed'>> & Partial<StageContext>,
  extras: OutstandingExtras = {}
): OutstandingItem[] {
  const out: OutstandingItem[] = [];
  for (const stage of template.stages) {
    const st = state.stages[stage.id];
    const status = st?.status ?? 'not_started';
    if (status === 'not_started' || status === 'skipped') continue;
    const label = stage.short_label || stage.label;

    if (status === 'stale') {
      out.push({ kind: 'stale_stage', stageId: stage.id, label, reason: st?.stale?.reason ?? 'something before it changed' });
    }
    if (status === 'blocked') {
      out.push({ kind: 'blocked_stage', stageId: stage.id, label, reason: st?.blocked?.reason ?? 'marked stuck' });
    }
    const cut = stage.renderer === 'long_form' ? (ctx.sections?.[stage.id]?.cut ?? []) : [];
    if (cut.length) out.push({ kind: 'cut_sections', stageId: stage.id, label, sections: cut });

    const proposed = ctx.itemsProposed?.[stage.id] ?? 0;
    const findings = ctx.findings?.[stage.id];
    // A table that says it does not block finishing is listed, as optional,
    // and does not hold anything up (`blocksCompletion`).
    // Rows that say a requirement is unmet hold it up wherever they are (C2).
    const optionalTable = !rowsRequired(stage);
    const unmetRows = optionalTable ? Math.min(ctx.openUnmet?.[stage.id] ?? 0, (findings ? findings.total - findings.triaged : 0) + proposed) : 0;
    const rowsHere = ctx.openRows?.[stage.id];
    const named = rowsHere?.length ? { rows: rowsHere } : {};
    let rowsUsed = false;
    if (unmetRows > 0) {
      out.push({ kind: 'open_findings', stageId: stage.id, label, count: unmetRows, ...named });
      rowsUsed = true;
    }
    let rest = unmetRows;
    const optional = optionalTable ? { optional: true } : {};
    if (findings) {
      // Proposed rows are not triaged either; they are counted once, as proposals.
      const all = Math.max(0, findings.total - findings.triaged - proposed);
      const open = Math.max(0, all - rest);
      rest = Math.max(0, rest - all);
      if (open > 0) out.push({ kind: 'open_findings', stageId: stage.id, label, count: open, ...optional, ...(rowsUsed ? {} : named) });
    }
    const proposals = Math.max(0, proposed - rest);
    if (proposals > 0) out.push({ kind: 'unconfirmed_proposals', stageId: stage.id, label, count: proposals, ...optional });
    const research = ctx.pendingResearch?.[stage.id] ?? [];
    if (research.length) out.push({ kind: 'pending_research', stageId: stage.id, label, rows: research });
    const carried = ctx.carriedForward?.[stage.id] ?? [];
    if (carried.length) {
      const items = ctx.carriedRows?.[stage.id];
      out.push({ kind: 'carried_forward', stageId: stage.id, label, rows: carried, ...(items?.length ? { items } : {}) });
    }
    // An accepted correction still not in the text it corrects (L-505).
    const corrections = ctx.pendingCorrections?.[stage.id] ?? [];
    if (corrections.length) {
      out.push({
        kind: 'correction_pending', stageId: stage.id, label,
        from: [...new Set(corrections.map((c) => `${c.fromLabel} v${c.fromVersion}`))].join(', '),
        rows: corrections.map((c) => (c.replacement !== null ? `"${c.old}" → "${c.replacement}"` : `take out "${c.old}"`)),
      });
    }

    // Required work still unticked: on the stage the project is on, on any
    // stage moved past with something left open, and on an earlier stage the
    // user reopened (7 Dec, L-467: an Alder Park copy with Draft release packet
    // reopened and its approval unticked read "3 completed" in Finish, and
    // Finish asked no reason). An in-progress stage behind the cursor is one of
    // those two.
    const onIt = stage.id === state.current_stage_id && status !== 'stale';
    if ((onIt || status === 'in_progress') && ctx.artifactNonEmpty && ctx.manualChecks) {
      // An approval given on an earlier text is listed once, with its versions, below (L-362).
      const again = new Set((extras.approvalsOnEarlier ?? []).filter((a) => a.stageId === stage.id && a.criterionId).map((a) => a.criterionId as string));
      const unmet = evaluateStage(template, stage.id, ctx as StageContext).unmet.filter((c) => c.blocking && !again.has(c.id));
      if (unmet.length) out.push({ kind: 'unmet_blocking', stageId: stage.id, label, criteria: unmet.map((c) => c.label) });
    } else if (isDone(status)) {
      // A finished stage whose saved text fails a measured requirement is not
      // finished work: the sidebar said "0 to go" while Go waited on it
      // (12 Oct; Sean, Diligence and Cedar).
      const failing = (ctx.measured?.[stage.id] ?? []).filter((m) => !m.satisfied);
      if (failing.length) {
        out.push({ kind: 'unmet_blocking', stageId: stage.id, label, criteria: failing.map((m) => `${m.label} — measured ${m.detail ?? 'not met'}`) });
      }
    }
  }
  // A change still offered names the stages it would update, by label, skipped ones left out (L-505).
  const waiting = (ctx.changeWaiting?.stageIds ?? [])
    .filter((id) => state.stages[id]?.status !== 'skipped')
    .map((id) => template.stages.find((st) => st.id === id))
    .filter((st): st is StageDefinition => Boolean(st))
    .map((st) => st.short_label || st.label);
  if (waiting.length) out.push({ kind: 'change_waiting', label: 'Your change', stages: waiting });
  if (extras.checkSays) {
    const stage = template.stages.find((s) => s.id === extras.checkSays!.stageId);
    if (stage) out.push({ kind: 'check_says', stageId: stage.id, label: stage.short_label || stage.label, says: extras.checkSays.says });
  }
  if (extras.objectiveUnmet) {
    out.push({ kind: 'objective_unmet', label: 'Objective', blockers: extras.objectiveUnmet.blockers, ...(extras.objectiveUnmet.next ? { next: extras.objectiveUnmet.next } : {}) });
  }
  if (extras.objectiveNotRechecked) out.push({ kind: 'objective_not_rechecked', label: 'Objective' });
  for (const a of extras.approvalsOnEarlier ?? []) out.push({ kind: 'approval_on_earlier_version', ...a });
  for (const m of extras.inheritedMismatches ?? []) out.push({ kind: 'inherited_mismatch', label: m.upper.name, ...m });
  if (extras.goWaiting) out.push({ kind: 'go_waiting', label: 'Go', need: extras.goWaiting });
  return out;
}

/**
 * Per stage: the findings still open on it — undecided rows that are not
 * optional, rows carried forward as unmet, and measured requirements a
 * finished stage fails. The rail draws a finished stage with any of these as
 * "done · N open", not a plain tick (18 Oct, Sean, Summit: "completed-stage
 * checkmarks alongside unresolved findings").
 */
export function openFindingsByStage(items: readonly OutstandingItem[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const n =
      item.kind === 'open_findings' && !item.optional ? item.count
      : item.kind === 'carried_forward' ? item.rows.length
      : item.kind === 'unmet_blocking' ? item.criteria.length
      : item.kind === 'cut_sections' ? item.sections.length
      : item.kind === 'correction_pending' ? item.rows.length
      : 0;
    if (n && 'stageId' in item) out[item.stageId] = (out[item.stageId] ?? 0) + n;
  }
  return out;
}

/** One line per item, in the words every surface uses. */
/**
 * One outstanding item in words. English is the default and what tests and
 * other code read; the Finish dialog asks for the interface's language
 * (client, 21 Oct: "pick your language").
 */
export function describeOutstanding(item: OutstandingItem): string {
  return shownOutstanding(item, 'en');
}

/**
 * How a surface shows the names inside an item: a stage by its id, and what
 * Go is waiting for. Without one, the English the item was built with shows.
 */
export interface OutstandingShow {
  stage?: (stageId: string, english: string) => string;
  waiting?: (english: string) => string;
  /** What Go's repairs of a reopened stage came to, when it has tried (`unsettledRepairs`). */
  repair?: (stageId: string) => { tries: number; last: string } | undefined;
}

/**
 * The undecided rows, named: "i11 (major): "i2 rests on two premises…" —
 * suggested: "Do not carry i2's reserve…"". Row text is the table's own, so it
 * is not translated. Empty when the item carries no rows.
 */
export function namedRows(rows: readonly OpenFindingRow[] | undefined, max = 3): string {
  if (!rows?.length) return '';
  const shown = rows.slice(0, max).map((r) => {
    const head = `${r.id}${r.severity ? ` (${r.severity})` : ''}: "${r.text}"`;
    return r.suggested_change ? `${head} → suggested: "${r.suggested_change}"` : head;
  });
  return ` — ${shown.join('; ')}${rows.length > max ? ` (+${rows.length - max})` : ''}`;
}

/** As `describeOutstanding`, in `locale`. */
export function shownOutstanding(raw: OutstandingItem, locale: Locale, show: OutstandingShow = {}): string {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, key, vars);
  const item = 'stageId' in raw && show.stage ? { ...raw, label: show.stage(raw.stageId, raw.label) } : raw;
  switch (item.kind) {
    case 'stale_stage': {
      const stale = t('out.stale', { label: item.label, reason: shownCheckText(locale, item.reason) });
      const repair = show.repair?.(item.stageId);
      if (!repair) return stale;
      const last = repair.last.replace(/\s+/g, ' ').trim();
      return `${stale} ${t('out.repairTried', { count: repair.tries, last: last.length > 240 ? `${last.slice(0, 240)}…` : last })}`;
    }
    case 'open_findings':
      return t(item.optional ? 'out.optFindings' : 'out.findings', { label: item.label, count: item.count }) + namedRows(item.rows);
    case 'unconfirmed_proposals':
      return t(item.optional ? 'out.optProposals' : 'out.proposals', { label: item.label, count: item.count });
    case 'carried_forward':
      return t('out.carried', {
        label: item.label,
        rows: `${item.rows.slice(0, 3).map((r) => `"${r}"`).join('; ')}${item.rows.length > 3 ? t('out.andMore', { n: item.rows.length - 3 }) : ''}`,
      });
    case 'unmet_blocking':
      return t('out.unmet', { label: item.label, criteria: item.criteria.map((c) => templateWord(locale, c)).join('; ') });
    case 'blocked_stage':
      return t('out.stuck', { label: item.label, reason: item.reason });
    case 'cut_sections':
      return t('out.cutSections', { label: item.label, names: item.sections.join('; ') });
    case 'pending_research':
      return t('out.pendingResearch', { label: item.label, count: item.rows.length }) + namedRows(item.rows);
    case 'check_says':
      return t('out.checkSays', { label: item.label, says: shownCheckText(locale, item.says) });
    case 'go_waiting':
      return t('out.goWaiting', { need: show.waiting ? show.waiting(item.need) : item.need });
    case 'objective_unmet':
      // Four different things, said apart (25 Oct, Sean): a stage done, a task
      // that can be done now, a dependency, and the objective itself.
      if (item.next) {
        return item.blockers.length
          ? t('out.objOpenNextWaiting', { next: item.next, list: item.blockers.join('; ') })
          : t('out.objOpenNext', { next: item.next });
      }
      return item.blockers.length ? t('out.objWaiting', { list: item.blockers.join('; ') }) : t('out.objNotMet');
    case 'objective_not_rechecked':
      return t('out.objNotRechecked');
    case 'approval_on_earlier_version':
      return t('out.approvalEarlier', { label: item.label, approval: item.approval, version: item.version, current: item.current });
    case 'correction_pending':
      return t('out.correctionPending', { label: item.label, from: item.from, rows: `${item.rows.slice(0, 3).join('; ')}${item.rows.length > 3 ? t('out.andMore', { n: item.rows.length - 3 }) : ''}` });
    case 'change_waiting':
      return t('out.changeWaiting', { stages: item.stages.join(', ') });
    case 'inherited_mismatch': {
      const level = (l: MismatchLevel | null) => (l ? t(`frules.lvl.${l.kind ?? 'folder'}`, { name: l.name }) : t('frules.thisProject'));
      const bare = (x: string) => x.replace(/[.\s]+$/, '');
      const said = t('frules.outMismatch', { upper: level(item.upper), rule: bare(item.rule), lower: level(item.lower), note: bare(item.note) });
      return item.held.length ? `${said} ${t('frules.outHolds', { stages: item.held.join(', ') })}` : said;
    }
  }
}

/** Whether an outstanding item holds up "Objective met" and plain "Finish project". Optional rows do not. */
export function blocksCompletion(item: OutstandingItem): boolean {
  // An approval stands for the version it was given on (L-362, 29 Nov, Sean's Copper Fern: "keep the
  // stage awaiting approval until the current version is approved"): finishing past one asks why.
  if (item.kind === 'check_says' || item.kind === 'pending_research') return false;
  return !('optional' in item && item.optional);
}

/** A finding rated major or worse (8 Nov: a screen offered approval with major finding i14 open). */
export function isMajorRow(row: Pick<OpenFindingRow, 'severity'>): boolean {
  return /\b(?:major|critical|blocker)\b/i.test(row.severity ?? '');
}

/** Undecided findings rated major or worse, wherever they are. Approving or finishing past one asks why. */
export function openMajorFindings(items: readonly OutstandingItem[]): OpenFindingRow[] {
  return items.flatMap((i) => (i.kind === 'open_findings' ? (i.rows ?? []) : [])).filter(isMajorRow);
}

/**
 * What "Ready to move on" must also mention: everything open except the given
 * stage's own unmet criteria, which its checklist and `canAdvance` already
 * speak for. A finding left open on the stage itself is included — it is not
 * one of the stage's criteria unless the template made it one.
 */
export function outstandingBeyondCriteria(items: readonly OutstandingItem[], stageId: string): OutstandingItem[] {
  // The check's verdict on this stage is the bar's own status line, not "elsewhere".
  // So is an approval given on its earlier text (L-362): it is one of its unmet criteria now.
  return items.filter((i) => !((i.kind === 'unmet_blocking' || i.kind === 'check_says' || i.kind === 'approval_on_earlier_version') && i.stageId === stageId));
}

/** Items that are not on the given stage at all. */
export function outstandingElsewhere(items: readonly OutstandingItem[], stageId: string): OutstandingItem[] {
  return items.filter((i) => !('stageId' in i) || i.stageId !== stageId);
}

/** Whichever of the two stages comes later in the workflow; `a` when `b` is absent or earlier. */
export function laterOf(template: WorkflowTemplate, a: string, b?: string): string {
  if (!b) return a;
  const ids = template.stages.map((s) => s.id);
  return ids.indexOf(b) > ids.indexOf(a) ? b : a;
}

/**
 * The stages after `stageId` that are done, and so were built on its earlier
 * version. A save on `stageId` reopens them (`stage_version_saved`); when
 * there are none the event is not worth writing.
 */
export function laterDoneStages(
  template: WorkflowTemplate,
  state: WorkflowState,
  stageId: string,
  /** Stages holding a saved draft: one in progress after this stage was built on it too. */
  drafted: ReadonlySet<string> = new Set()
): string[] {
  const index = template.stages.findIndex((s) => s.id === stageId);
  if (index < 0) return [];
  return template.stages
    .slice(index + 1)
    .filter((s) => {
      const status = state.stages[s.id]?.status;
      return isDone(status) || (status === 'in_progress' && drafted.has(s.id));
    })
    .map((s) => s.id);
}
