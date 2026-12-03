/**
 * Stages added to a project while it runs (25 Oct, Sean: Go named the next
 * calculation, "Two-interval Rényi-2 calculation (P1)", wrote it into the
 * report as a new stage, and could not make it one — "document revision cannot
 * add a workflow stage or change which stage is active"). Pure.
 *
 * A pinned template version stays immutable. What the project adds is a
 * `stage_added` event carrying the stage's design, and `effectiveTemplate`
 * is the pinned template with those stages put in place — the one template
 * every reader (rail, projection, outstanding work, digest, Go) is given, so
 * no renderer or rule learns that a stage was added.
 */

import { ADDED_STAGE_PREFIX } from './digest';
import type { ExitCriterion, StageDefinition, WorkflowEvent, WorkflowTemplate } from './types';
import { withRestatedApprovalsAsChecks } from './triage-approval';
import { missingStatedStage } from './stated-stages';

export type AddedStageKind = 'write' | 'list' | 'check';

/** What `stage_added` carries in its payload, as `payload.stage`. */
export interface AddedStage {
  id: string;
  label: string;
  short_label: string;
  kind: AddedStageKind;
  /** Why the stage exists: what it is to settle. */
  purpose: string;
  /** What to produce, as the generator is told. */
  instruction: string;
  /** The stage it comes after. */
  after: string;
  /** The user asked for it by name (L-401): a record in every assembled document. */
  asked?: boolean;
}

/** At most this many stages Go adds in one run (the user chose a cap, 25 Oct). */
export const MAX_ADDED_PER_RUN = 3;

const RENDERER = { write: 'prose', list: 'list', check: 'review' } as const;

function criteria(stage: AddedStage): ExitCriterion[] {
  const id = stage.id;
  if (stage.kind === 'list') return [{ id: `${id}.items`, label: 'At least one item', check: 'auto', rule: { type: 'min_items', n: 1 }, blocking: true }];
  if (stage.kind === 'check') return [{ id: `${id}.triaged`, label: 'Every finding accepted or rejected', check: 'auto', rule: { type: 'all_findings_triaged' }, blocking: false }];
  return [{ id: `${id}.written`, label: `${stage.label} is written`, check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true }];
}

export function addedStageDefinition(stage: AddedStage): StageDefinition {
  return {
    id: stage.id,
    label: stage.label,
    short_label: stage.short_label || stage.label.slice(0, 20),
    group: stage.kind === 'check' ? 'evaluation' : 'drafting',
    required: false,
    renderer: RENDERER[stage.kind],
    entry_guidance: stage.purpose,
    entry_prompt_hint: stage.instruction.trim() || `Produce the ${stage.label.trim().toLowerCase()}.`,
    exit_criteria: criteria(stage),
    expected_artifacts: [{
      kind: stage.kind === 'list' ? 'research_notes' : stage.kind === 'check' ? 'critique_report' : `${stage.id}_text`,
      cardinality: 'one',
      primary: true,
    }],
    recommended_modes: [],
    skip_reasons: ['Not needed any more'],
    transitions: { default_next: null, allow_skip: true, allow_return_to: [] },
    added: true,
    ...(stage.asked ? { asked: true } : {}),
  };
}

/** The stage design on a `stage_added` event, or null for one this code cannot read. */
export function addedStageOf(event: Pick<WorkflowEvent, 'type' | 'payload'>): AddedStage | null {
  if (event.type !== 'stage_added') return null;
  const s = event.payload?.stage as Partial<AddedStage> | undefined;
  if (!s || typeof s.id !== 'string' || typeof s.label !== 'string' || typeof s.after !== 'string') return null;
  const kind = s.kind === 'list' || s.kind === 'check' ? s.kind : 'write';
  return {
    id: s.id, label: s.label, short_label: typeof s.short_label === 'string' ? s.short_label : '',
    kind, purpose: typeof s.purpose === 'string' ? s.purpose : '', instruction: typeof s.instruction === 'string' ? s.instruction : '',
    after: s.after,
    ...(s.asked === true ? { asked: true } : {}),
  };
}

/**
 * The pinned template with the project's added stages in place. The same
 * object comes back when nothing was added, so callers can memoise on it.
 */
export function effectiveTemplate(pinned: WorkflowTemplate, events: readonly Pick<WorkflowEvent, 'type' | 'payload'>[] | null | undefined): WorkflowTemplate {
  // An old design's approval box that only restates "every finding decided" is that check (4 Nov).
  const template = withRestatedApprovalsAsChecks(pinned);
  const added = (events ?? []).map(addedStageOf).filter((s): s is AddedStage => s !== null);
  if (!added.length) return template;
  const stages = template.stages.map((s) => ({ ...s, transitions: { ...s.transitions } }));
  for (const a of added) {
    if (stages.some((s) => s.id === a.id)) continue;
    const at = stages.findIndex((s) => s.id === a.after);
    if (at < 0) continue;
    const def = addedStageDefinition(a);
    const prev = stages[at];
    def.transitions = {
      ...def.transitions,
      default_next: prev.transitions.default_next ?? stages[at + 1]?.id ?? null,
      allow_return_to: stages.slice(0, at + 1).map((s) => s.id),
    };
    prev.transitions.default_next = def.id;
    stages.splice(at + 1, 0, def);
  }
  return { ...template, stages };
}

/**
 * Where a new stage goes: after the stage the work is on, but never after the
 * last stage — that stage writes the deliverable, which the new work feeds,
 * so the new stage goes just before it and the deliverable is rechecked
 * from its results.
 */
export function placementFor(template: WorkflowTemplate, currentStageId: string): string {
  const ids = template.stages.map((s) => s.id);
  const at = ids.indexOf(currentStageId);
  const last = ids.length - 1;
  if (at < 0 || at >= last) return ids[Math.max(0, last - 1)];
  return currentStageId;
}

/** A stage id not yet used in the template, from the stage's name. */
export function newStageId(template: WorkflowTemplate, label: string): string {
  const base = `${ADDED_STAGE_PREFIX}${label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'stage'}`;
  let id = base;
  for (let n = 2; template.stages.some((s) => s.id === id); n += 1) id = `${base}_${n}`;
  return id;
}

/** The stage to add, from what the work named, placed for the template as it is now. */
export function designAddedStage(
  template: WorkflowTemplate,
  currentStageId: string,
  wanted: { title: string; kind?: string; work?: string; purpose?: string },
  /** The stage the user asked it to follow ("after Draft labels"), when they named one. */
  after?: string | null,
  /** The user asked for this stage by name (L-401). */
  asked = false
): AddedStage {
  const label = cleanStageTitle(wanted.title).slice(0, 80) || 'Next task';
  return {
    id: newStageId(template, label),
    label,
    short_label: label.length > 24 ? `${label.slice(0, 23).trimEnd()}…` : label,
    kind: wanted.kind === 'list' || wanted.kind === 'check' ? wanted.kind : 'write',
    purpose: (wanted.purpose ?? wanted.work ?? '').trim().slice(0, 600),
    instruction: (wanted.work ?? '').trim().slice(0, 1_500),
    after: after && template.stages.some((st) => st.id === after) ? after : placementFor(template, currentStageId),
    ...(asked ? { asked: true } : {}),
  };
}

/**
 * Whether an added stage is started at once: only when every stage before it is finished (L-401,
 * the client's Oak Hall: "Lender clearance between Draft labels and Final handoff" was started while
 * Inventory was the stage in hand, and ran before Draft labels). Otherwise the work reaches it in
 * order, through the transitions `effectiveTemplate` gives it.
 */
export function startsNow(template: Pick<WorkflowTemplate, 'stages'>, after: string, done: (stageId: string) => boolean): boolean {
  const at = template.stages.findIndex((s) => s.id === after);
  if (at < 0) return true;
  return template.stages.slice(0, at + 1).every((s) => done(s.id));
}

/**
 * The stage's name as asked, without the words around it: "Lender clearance as a separate clickable
 * project" (the client's Oak Hall, 1 Dec) is "Lender clearance".
 */
export function cleanStageTitle(raw: string): string {
  let title = raw.replace(/\s+/g, ' ').trim().replace(/^["“'‘]+|["”'’]+$/g, '');
  const cut = /\s+(?:as\s+(?:a|an|its|the|their)\b|between\b|after\b|before\b|so\b|that\b|which\b|where\b|to\s+(?:the|record|check|verify|confirm)\b|in\s+which\b)|\s*[,;:(—–]/i.exec(title);
  if (cut && cut.index > 0) title = title.slice(0, cut.index);
  title = title.replace(/(?:\s+(?:separate|clickable|project|saved|new|own))+$/i, '').trim();
  return title;
}

/** How many stages this run has added. */
export function addedByRun(events: readonly Pick<WorkflowEvent, 'type' | 'agent_run_id'>[], runId: string): number {
  return events.filter((e) => e.type === 'stage_added' && e.agent_run_id === runId).length;
}

/** A key that changes only when a stage is added: what `effectiveTemplate` depends on. */
export function addedSignature(events: readonly Pick<WorkflowEvent, 'type' | 'payload'>[] | null | undefined): string {
  return (events ?? []).map(addedStageOf).filter((s): s is AddedStage => s !== null).map((s) => `${s.id}@${s.after}`).join('|');
}

/**
 * Whether Go may add a stage to this workflow for the next task the work names.
 *
 * An investigation may (25 Oct). A curated example may not: on production (6 Nov) a
 * fix to the memo became a stage called "Reconcile debt-service wording", the memo still
 * said the old thing, the next review flagged the difference, and so on, round after round.
 */
export function mayAddStages(template: Pick<WorkflowTemplate, 'key' | 'inquiry' | 'fixed_stages'>): boolean {
  return (template.key === 'research' || Boolean(template.inquiry)) && !template.fixed_stages;
}

/** "Insert a separate Lender clearance stage after Draft labels", "add a stage for lender clearance". */
const ASKS_FOR_STAGE = /\b(?:[Ii]nsert|[Aa]dd|[Cc]reate|[Pp]ut in)\s+(?:a\s+|an\s+)?(?:separate\s+|new\s+)?(?:stage\s+(?:for|called|named)\s+["“']?([^"”'.\n]{3,60})|["“']?([A-Z][\w'’ -]{2,60}?)["”']?\s+stage)\b/;
/** "Insert Readiness check after Setup plan", "add Lender clearance between Draft labels and Final handoff". */
const ASKS_FOR_NAMED = /\b(?:[Ii]nsert|[Aa]dd|[Pp]ut in)\s+(?:a\s+|an\s+)?(?:separate\s+|new\s+)?["“']?([A-Z][\w'’ -]{2,40}?)["”']?\s+(?:after|before|between)\s+/;

/**
 * The stage the user asked, in their own words, to be added to the running project, when the workflow has
 * no stage of that name yet (L-385, 29 Nov, Sean's Oak Hall: "Insert a separate Lender clearance stage
 * after Draft labels and before Final handoff" — Go offered a document section instead, because only an
 * investigation could gain a stage). Null when none is asked for.
 */
export function stageAskedFor(texts: readonly string[], template: Pick<WorkflowTemplate, 'stages'>): string | null {
  return stagePlacementAskedFor(texts, template)?.title ?? null;
}

/**
 * The stage asked for, where it goes and the words that asked: "after Draft labels" or "before Final handoff"
 * names the stage it follows (1 Dec production pass: Go never added the asked-for stage, because only the
 * planner could choose to, and an approval stop came first).
 */
export function stagePlacementAskedFor(
  texts: readonly string[],
  template: Pick<WorkflowTemplate, 'stages'>
): { title: string; after: string | null; text: string } | null {
  // A stage already there under the name asked, or under a longer name that starts with it (an Oak Hall
  // added before L-401 is "Lender clearance as a separate clickable project"): never added twice.
  const labels = template.stages.map((s) => s.label.trim().toLowerCase());
  const have = { has: (title: string) => labels.some((l) => l === title || l.startsWith(`${title} `)) };
  const named = (phrase: string | undefined) => {
    const p = (phrase ?? '').trim().toLowerCase();
    if (!p) return -1;
    return template.stages.findIndex((st) => [st.label, (st as { short_label?: string }).short_label ?? '', st.id].some((n) => n && p.startsWith(n.trim().toLowerCase())));
  };
  // The newest ask first: a later requirement replaces an earlier one.
  for (const text of [...texts].reverse()) {
    // "Use exactly four … stages …: Room facts, Setup plan, Readiness check, Final handoff" on a workflow of
    // three (L-401, the client's Maple Room: the check was never created, and Go asked for the final approval).
    const listed = missingStatedStage(text, template);
    if (listed && !have.has(listed.title.toLowerCase())) return { title: listed.title, after: listed.after, text };
    const m = ASKS_FOR_STAGE.exec(text);
    const n = m ? null : ASKS_FOR_NAMED.exec(text);
    const title = cleanStageTitle(m?.[1] ?? m?.[2] ?? n?.[1] ?? '');
    if (!title || have.has(title.toLowerCase()) || /^(?:the|a|an|this|that|new|separate)$/i.test(title)) continue;
    // "between Draft labels and Final handoff" is after Draft labels (L-401, the client's Oak Hall: it was
    // read as no place at all, and the stage was put after the stage in hand).
    const betweenAt = named(/\bbetween\s+(?:the\s+)?([^,.;:\n]{2,80}?)\s+and\s+/i.exec(text)?.[1]);
    const afterAt = named(/\bafter\s+(?:the\s+)?([^,.;:\n]{2,80})/i.exec(text)?.[1]);
    const beforeAt = named(/\bbefore\s+(?:the\s+)?([^,.;:\n]{2,80})/i.exec(text)?.[1]);
    // A bare name with no stage word asks only when it says where, among stages the workflow has.
    if (n && betweenAt < 0 && afterAt < 0 && beforeAt < 0) continue;
    const at = betweenAt >= 0 ? betweenAt : afterAt >= 0 ? afterAt : beforeAt > 0 ? beforeAt - 1 : -1;
    return { title, after: at >= 0 ? template.stages[at].id : null, text };
  }
  return null;
}
