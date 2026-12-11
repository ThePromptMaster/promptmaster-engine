/**
 * The approvals the user has given, as every prompt reads them (25 Oct, Sean:
 * "a previous test retained approved dates and financial constraints in one
 * section, but the final blocker still claimed they were unresolved").
 *
 * A tick was stored on the project (`manual_checks`, with the version it was
 * given on in `manual_check_versions`) and shown in the checklist, but no
 * prompt was told: the final review and the objective check judged the work
 * as if nothing had been approved. Pure.
 */
import { approvalStandsOn } from './approval-stands';
import { coversOf } from './approval-covers';
import type { ArtifactVersion, Project, ProjectFact } from '@/types/project';
import type { StageArtifactBundle } from './digest';
import { decisionsPending } from './pending-decisions';
import { declinedNow } from './declines';
import { choosesAnOption } from './decision-options';
import { DECISION_LINE } from './facts';
import { concernsItem, itemLabels } from './item-labels';
import { sectionsSinceApproval } from '@/lib/agent/approved-sections';
import type { WorkflowEvent, WorkflowTemplate } from './types';

export interface GivenApproval {
  stage: string;
  approval: string;
  /** The version it was given on, and the stage's current one; 0 when unknown. */
  version: number;
  current: number;
  /** The option the user chose when giving it (12 Nov); absent for a plain sign-off. */
  choice?: string;
  /**
   * Given by Go under the routine-decision policy, not ticked by the user (16 Nov,
   * hand pass: Go committed "I approve this brief and the shared assumptions",
   * and every later writer and check read its own refreshments plan as approved
   * by the user, so the invitation promised drinks and snacks).
   */
  by_policy?: boolean;
  /** When it was given (L-480): a later approval outranks an earlier answer or fact about the record it approves. */
  given_at?: string;
  /** The earlier records it approves, as "Draft notice v3" (L-480). */
  covers?: string[];
  /** Their text at that version, in the same order, cut to 600 characters. */
  covers_text?: string[];
  /** Given on an earlier version: the sections changed since, and those still word for word as approved (L-342). */
  changed_sections?: string[];
  unchanged_sections?: string[];
}

/** From this day every approval the user gives is recorded as `approval_given` (the database refuses a tick without). */
const APPROVAL_RECORDS_FROM = '2026-12-07';

/**
 * The approvals Go committed itself, by criterion: the versions it committed
 * them on. One Go only re-confirmed on a newer version (`reconfirmed`) counts
 * as Go's only when Go also gave it in the first place.
 */
export function goCommitted(events: readonly (Pick<WorkflowEvent, 'type' | 'payload'> & { created_at?: string })[] | null | undefined): Map<string, Set<string>> {
  const versions = new Map<string, Set<string>>();
  const original = new Set<string>();
  // Since 7 Dec every approval the user gives is an `approval_given` (L-461): a re-confirmation made since then of an
  // approval nobody gave on record is Go's own (L-505, a client's Copper Lantern Replay: Fact-check v3's routine
  // approval, re-confirmed by Go with no earlier approval, was read by every check as "approved by the user").
  const userGave = new Set<string>();
  for (const e of events ?? []) if (e.type === 'approval_given' && typeof e.payload?.criterion_id === 'string') userGave.add(e.payload.criterion_id as string);
  for (const e of events ?? []) {
    if (e.type !== 'criterion_committed') continue;
    const p = (e.payload ?? {}) as { criterion_id?: unknown; evidence_version_id?: unknown; reconfirmed?: unknown; policy?: unknown };
    if (typeof p.criterion_id !== 'string' || p.policy !== 'routine_decisions') continue;
    if (!p.reconfirmed || (!userGave.has(p.criterion_id) && (e.created_at ?? '') >= APPROVAL_RECORDS_FROM)) original.add(p.criterion_id);
    if (typeof p.evidence_version_id === 'string') {
      if (!versions.has(p.criterion_id)) versions.set(p.criterion_id, new Set());
      versions.get(p.criterion_id)!.add(p.evidence_version_id);
    }
  }
  for (const id of [...versions.keys()]) if (!original.has(id)) versions.delete(id);
  return versions;
}

/**
 * The option chosen with each approval, by criterion (12 Nov): read from the
 * fact the choice recorded. A later choice for the same approval replaces an
 * earlier one; a retired fact says nothing.
 */
export function chosenFor(facts: readonly Pick<ProjectFact, 'source_ref' | 'retired_at'>[] | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of facts ?? []) {
    if (f.retired_at) continue;
    const ref = f.source_ref as { criterion_id?: unknown; choice?: unknown } | null | undefined;
    if (typeof ref?.criterion_id === 'string' && typeof ref.choice === 'string' && ref.choice.trim()) out.set(ref.criterion_id, ref.choice.trim());
  }
  return out;
}

/**
 * The fact that records the decision already made on an approval, if one is
 * current. A decision made again replaces it: two current facts saying "Option
 * B" and "Option A" for the same approval would both reach every prompt.
 */
export function earlierDecision<F extends Pick<ProjectFact, 'source_ref' | 'retired_at'> & Partial<Pick<ProjectFact, 'id' | 'supersedes'>>>(
  facts: readonly F[] | null | undefined,
  criterionId: string
): F | null {
  const all = facts ?? [];
  const decides = (f: F) => (f.source_ref as { criterion_id?: unknown } | null | undefined)?.criterion_id === criterionId;
  let found: F | null = null;
  for (const f of all) if (!f.retired_at && decides(f)) found = f;
  if (found) return found;
  // What stands where the decision stood. Restoring the text from before a decision offers to
  // update the fact to match, and "Not yet decided…" then replaces "Option A". Deciding again
  // left that fact current beside "Option B" (12 Nov, production pass): it is the one to replace.
  const byId = new Map(all.filter((f) => f.id).map((f) => [f.id as string, f]));
  for (const f of all) {
    if (f.retired_at) continue;
    let earlier = f.supersedes ? byId.get(f.supersedes) : undefined;
    for (let hops = 0; earlier && hops < 20; hops += 1) {
      if (decides(earlier)) {
        found = f;
        break;
      }
      earlier = earlier.supersedes ? byId.get(earlier.supersedes) : undefined;
    }
  }
  return found;
}

/** The answer part of an answer fact: "…, answered: Approve Option B at $49,000" is "Approve Option B at $49,000". */
export function answeredText(statement: string): string {
  const at = statement.lastIndexOf('answered:');
  if (at >= 0) return statement.slice(at + 'answered:'.length).trim();
  // What Go chose when the question was left to it: "Chosen by Go … — asked "…": Option A, …".
  const chosen = /^Chosen by Go\b[\s\S]*?asked "[\s\S]*":\s*([\s\S]+)$/.exec(statement);
  if (chosen) return chosen[1].trim();
  return statement.replace(/^Decided by the user:\s*/, '').trim();
}

/**
 * Answers to Go's own questions that chose an option of the kind a decision
 * now chooses, still current (22 Nov, L-275). Sean typed "Approve Option B at
 * $49,000 all-in" to Go's question; it was kept as a note, not as the decision.
 * Ten minutes later he pressed Option A on the approval, and both stood as "Decided
 * by the user": the final memo kept B and Go asked which. A decision made on
 * the approval replaces them. Only an answer that chooses ("approve", "go
 * with", "pick") and names an item of the same kind ("Option …"); one that only
 * mentions an option stays.
 */
export function answersReplacedBy<F extends Pick<ProjectFact, 'statement' | 'source_ref' | 'retired_at'>>(
  facts: readonly F[] | null | undefined,
  choice: string
): F[] {
  const kinds = new Set(itemLabels(choice).keys());
  if (!kinds.size) return [];
  return (facts ?? []).filter((f) => {
    if (f.retired_at) return false;
    const ref = f.source_ref as { via?: unknown; criterion_id?: unknown; delegated?: unknown } | null | undefined;
    if (ref?.via !== 'go answer' || typeof ref?.criterion_id === 'string') return false;
    const answer = answeredText(f.statement);
    // What Go chose when the question was left to it is a choice by its nature.
    const chose = ref.delegated === true || choosesAnOption(answer);
    return chose && [...itemLabels(answer).keys()].some((k) => kinds.has(k));
  });
}

/** The reason a replaced answer is retired with. */
export function replacedReason(approval: string, choice: string): string {
  return `Replaced by your decision on "${approval}": ${choice}`.slice(0, 500);
}

export function approvalsGiven(
  project: Pick<Project, 'manual_checks' | 'manual_check_versions' | 'facts'>,
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle> | null | undefined,
  events?: readonly (Pick<WorkflowEvent, 'type' | 'payload'> & { created_at?: string })[] | null
): GivenApproval[] {
  const ticked = project.manual_checks ?? {};
  const given = project.manual_check_versions ?? {};
  const chosen = chosenFor(project.facts);
  const byGo = goCommitted(events);
  // When each approval was given, and the earlier records it approves (L-480).
  const recorded = (criterionId: string, versionId: string | undefined) =>
    [...(events ?? [])].reverse().find((e) => e.type === 'approval_given' && e.payload?.criterion_id === criterionId && (!versionId || e.payload?.version_id === versionId));
  const out: GivenApproval[] = [];
  for (const stage of template.stages) {
    const versions = bundles?.[stage.id]?.versions ?? [];
    const current = versions.at(-1)?.version_number ?? 0;
    for (const c of stage.exit_criteria) {
      if (c.check !== 'manual' || !ticked[c.id]) continue;
      const on = versions.find((v) => v.id === given[c.id])?.version_number ?? 0;
      const choice = chosen.get(c.id);
      const goGave = Boolean(given[c.id] && byGo.get(c.id)?.has(given[c.id]!));
      const sections = on && on !== current && given[c.id] ? sectionsSinceApproval(versions, [given[c.id]!]) : undefined;
      const event = recorded(c.id, given[c.id]);
      const covered = event ? coversOf(event.payload) : [];
      const covers = covered.map((x) => `${template.stages.find((s) => s.id === x.stage_id)?.label ?? x.stage_id} v${x.version_number}`);
      const coversText = covered.map((x) => (bundles?.[x.stage_id]?.versions.find((v) => v.id === x.version_id)?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 600));
      out.push({
        stage: stage.label, approval: c.label, version: on, current,
        ...(event?.created_at ? { given_at: event.created_at } : {}),
        ...(covers.length ? { covers, covers_text: coversText } : {}),
        ...(choice ? { choice: choice.slice(0, 400) } : {}), ...(goGave ? { by_policy: true } : {}),
        ...(sections ? { changed_sections: sections.changed.slice(0, 20), unchanged_sections: sections.unchanged.slice(0, 20) } : {}),
      });
    }
  }
  return out.slice(0, 60);
}

export interface ApprovalOnEarlierVersion {
  stageId: string;
  /** The approval's criterion: what the gate leaves unmet until it is given again (L-362). */
  criterionId: string;
  /** The stage's short name. */
  label: string;
  approval: string;
  version: number;
  current: number;
  /** What changed since it was given, one line per version (8 Nov). */
  since?: string[];
  /** The sections changed since, and those still as approved, when only some changed (L-342). */
  sections?: { changed: string[]; unchanged: string[] };
}

/** How Go writes a version under the routine-decision policy. */
const GO_ROUTINE_OPERATIONS: ReadonlySet<string> = new Set(['agent_revise', 'agent_apply', 'continuation']);

/**
 * Approvals the user gave on an earlier text than the stage holds now (5 Nov:
 * "5 done · 0 to go" while the repair log said the approval was for an earlier
 * version). Compared by text: a long-form stage saves a snapshot of the same
 * chapters as a newer version, and that changes nothing the user approved. An
 * approval Go may re-confirm under "handle them for me" is Go's to deal with,
 * not the user's. An older tick with no version on record is not guessed at.
 */
export function approvalsOnEarlierVersion(
  project: Pick<Project, 'manual_checks' | 'manual_check_versions' | 'routine_decisions' | 'facts'>,
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle> | null | undefined
): ApprovalOnEarlierVersion[] {
  const ticked = project.manual_checks ?? {};
  const given = project.manual_check_versions ?? {};
  const chosen = chosenFor(project.facts);
  const out: ApprovalOnEarlierVersion[] = [];
  for (const stage of template.stages) {
    const versions = bundles?.[stage.id]?.versions ?? [];
    const head = versions.at(-1);
    if (!head) continue;
    for (const c of stage.exit_criteria) {
      if (c.check !== 'manual' || !ticked[c.id]) continue;
      if (project.routine_decisions === 'handle' && c.authority === 'delegable') continue;
      const on = versions.find((v) => v.id === given[c.id]);
      if (!on || approvalStandsOn(versions, on.id, head)) continue;
      // An approval given by choosing an option is the decision itself; Go
      // writing that decision into the stage is not a change to re-confirm
      // (12 Nov: "I choose option A or option B" was given on v3, Go recorded
      // the choice, and the finish asked for it again on v5).
      if (chosen.has(c.id) && versions.filter((v) => v.version_number > on.version_number).every((v) => GO_ROUTINE_OPERATIONS.has(v.source_operation))) continue;
      const since = versions.filter((v) => v.version_number > on.version_number).map((v) => (v.change_summary ?? '').split('\n')[0].slice(0, 160)).filter(Boolean);
      const sections = sectionsSinceApproval(versions, [on.id]);
      out.push({
        stageId: stage.id, criterionId: c.id, label: stage.short_label || stage.label, approval: c.label, version: on.version_number, current: head.version_number,
        ...(since.length ? { since } : {}), ...(sections ? { sections: { changed: sections.changed, unchanged: sections.unchanged } } : {}),
      });
    }
  }
  return out;
}

/**
 * The approvals that stand for the text each stage holds now (L-362, 29 Nov, Sean's Oak Lantern,
 * Maple Clock and Copper Fern: v1 approved, v3 current, and the stage still said Complete). A tick
 * counts for the version it was given on: the head, or a version with the head's exact text.
 * An approval given on an earlier text is left unmet until it is given again, so the gate, Go and
 * the checklist ask for it. The exceptions are `approvalsOnEarlierVersion`'s own: an approval Go
 * may re-confirm under "handle them for me", and a decision made by choosing an option that only
 * Go's routine repairs have written in since. A tick with no version on record is not guessed at.
 */
export function effectiveManualChecks(
  project: Pick<Project, 'manual_checks' | 'manual_check_versions' | 'routine_decisions' | 'facts'>,
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle> | null | undefined
): Record<string, boolean> {
  const ticks = project.manual_checks ?? {};
  const earlier = approvalsOnEarlierVersion(project, template, bundles);
  const routine = routineOnEarlierText(project, template, bundles);
  if (!earlier.length && !routine.length) return ticks;
  const out = { ...ticks };
  for (const a of earlier) delete out[a.criterionId];
  for (const id of routine) delete out[id];
  return out;
}

/**
 * Routine approvals Go gave on an earlier text than the stage holds now (4 Dec, L-426; a client's Alder
 * Park: Go approved draft packet v2, revised it after a downstream check, checked v3 with no findings
 * and marked the stage complete; the page said "approved v2 · current v3" beside "2 of 2 done"). Under
 * "handle them for me" such an approval is Go's to give again, not the user's to re-give, so it is left
 * out of the user's lists (`approvalsOnEarlierVersion`); but it does not stand for the new text either.
 * Left unmet, Go's own commit re-checks it on the current version and records it there. A decision made
 * by choosing, which only Go's routine repairs have written in since, still stands.
 */
export function routineOnEarlierText(
  project: Pick<Project, 'manual_checks' | 'manual_check_versions' | 'routine_decisions' | 'facts'>,
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle> | null | undefined
): string[] {
  if (project.routine_decisions !== 'handle') return [];
  const ticked = project.manual_checks ?? {};
  const given = project.manual_check_versions ?? {};
  const out: string[] = [];
  for (const stage of template.stages) {
    const versions = bundles?.[stage.id]?.versions ?? [];
    const head = versions.at(-1);
    if (!head) continue;
    for (const c of stage.exit_criteria) {
      if (c.check !== 'manual' || c.authority !== 'delegable' || !ticked[c.id]) continue;
      const on = versions.find((v) => v.id === given[c.id]);
      if (!on || approvalStandsOn(versions, on.id, head)) continue;
      out.push(c.id);
    }
  }
  return out;
}

/**
 * The stage's approvals that no longer stand once `version` is saved: what a step that has just
 * saved a version reads, its context having been built before the save (L-362: Go's repair of
 * Copper Fern's memo marked it complete on the v1 approval).
 */
export function approvalsLeftBehind(
  project: Pick<Project, 'manual_checks' | 'manual_check_versions' | 'routine_decisions' | 'facts'>,
  stage: Pick<WorkflowTemplate['stages'][number], 'exit_criteria'>,
  versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'content' | 'source_operation'>[],
  version: Pick<ArtifactVersion, 'id' | 'content'>
): string[] {
  const chosen = chosenFor(project.facts);
  const out: string[] = [];
  for (const c of stage.exit_criteria) {
    if (c.check !== 'manual' || !project.manual_checks?.[c.id]) continue;
    if (project.routine_decisions === 'handle' && c.authority === 'delegable') continue;
    const on = versions.find((v) => v.id === project.manual_check_versions?.[c.id]);
    if (!on || approvalStandsOn([...versions.filter((v) => v.id !== version.id), version], on.id, version)) continue;
    const since = versions.filter((v) => v.version_number > on.version_number);
    if (chosen.has(c.id) && since.every((v) => GO_ROUTINE_OPERATIONS.has(v.source_operation))) continue;
    out.push(c.id);
  }
  return out;
}

/** The project with its approvals on it, for `inputsFrom`. The same object when there are none. */
export function withApprovals<P extends Project>(
  project: P,
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle> | null | undefined,
  events?: readonly Pick<WorkflowEvent, 'type' | 'payload'>[] | null
): P {
  const approvals = approvalsGiven(project, template, bundles, events);
  // And the decisions still to be made, so no writer states one as made (L-346).
  const pending = decisionsPending(project, template, bundles, declinedNow((events ?? []) as never, bundles, project));
  if (!approvals.length && !pending.length) return project;
  return { ...project, ...(approvals.length ? { approvals } : {}), ...(pending.length ? { decisions_pending: pending } : {}) };
}

/** A decision the user made by choosing an option, set aside because a fact about that option changed (L-272). */
export interface SetAsideDecision {
  /** The fact that recorded the decision: retired, so no prompt reads it as current (it stays in the history). */
  factId: string;
  criterionId: string;
  stageId: string;
  /** The option chosen, as it was recorded. */
  choice: string;
  /** The fact the choice rested on, as it read before the change. */
  because: string;
}

/**
 * The decisions a change to the facts sets aside (L-272, 21 Nov, Sean: Option B
 * was approved at $60,000, its training charge then rose to $7,500, and the
 * approval stage was repaired and closed again with the $60,000 choice still
 * standing; the warehouse run did the same for Option A). A decision made by
 * choosing an option, still ticked, whose option a changed or removed fact
 * names, no longer stands: it is unticked, its fact is retired (kept in the
 * history: a review that still read it as current asked about a decision the
 * user had already replaced, 22 Nov production pass), and its stage reopens,
 * so Go asks again with the options. A fact replaced by a new decision never
 * counts.
 * `removed`: the statements the change took out of the facts (`statementsOf`).
 */
export function decisionsSetAside(
  project: Pick<Project, 'facts' | 'manual_checks'>,
  removed: readonly string[]
): SetAsideDecision[] {
  const changed = removed.filter((r) => !DECISION_LINE.test(r.trim()));
  if (!changed.length) return [];
  const out: SetAsideDecision[] = [];
  for (const f of project.facts ?? []) {
    if (f.retired_at) continue;
    const ref = (f.source_ref ?? {}) as { criterion_id?: unknown; choice?: unknown; stage_id?: unknown };
    if (typeof ref.criterion_id !== 'string' || typeof ref.choice !== 'string' || typeof ref.stage_id !== 'string') continue;
    if (!project.manual_checks?.[ref.criterion_id]) continue;
    if (out.some((d) => d.criterionId === ref.criterion_id)) continue;
    const because = changed.find((r) => concernsItem(r, ref.choice as string));
    if (because) out.push({ factId: f.id, criterionId: ref.criterion_id, stageId: ref.stage_id, choice: ref.choice, because });
  }
  return out;
}

/** What the reopened decision stage is told, and what the record says. */
export function setAsideReason(d: Pick<SetAsideDecision, 'choice' | 'because'>): string {
  return `the user's decision "${d.choice}" was made when the record said "${d.because}", which has changed. That decision is set aside until the user decides again: keep it only as an earlier decision, say the decision is awaited, and change nothing else.`;
}

/** What a stage after the decision is told: the choice is no longer the decision of record. */
export function setAsideLater(d: Pick<SetAsideDecision, 'choice'>): string {
  return `Also: the user's decision "${d.choice}" is set aside by this change until the user decides again. Do not present it as the decision of record or as approved; say the decision is awaited.`;
}
