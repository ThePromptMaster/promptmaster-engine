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
import type { ProjectFact } from '@/types/project';
import { currentFacts } from './facts';
import type { ExitCriterion, StageDefinition, WorkflowEvent, WorkflowTemplate } from './types';
import { withRestatedApprovalsAsChecks } from './triage-approval';
import { missingStatedStage, shortLabel } from './stated-stages';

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
    short_label: stage.short_label || shortLabel(stage.label),
    group: stage.kind === 'check' ? 'evaluation' : 'drafting',
    // A stage Go adds on its own may be left out; one the user asked for by name is their requirement, never
    // marked optional (L-443, 6 Dec hand pass: Photo record, added from the rail, read "Optional").
    required: Boolean(stage.asked),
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
  const cut = /\s+(?:as\s+(?:a|an|its|the|their)\b|(?:immediately|directly|right|just)\s+(?:after|before|between)\b|between\b|after\b|before\b|so\b|that\b|which\b|where\b|to\s+(?:the|record|check|verify|confirm)\b|in\s+which\b)|\s*[,;:(—–]/i.exec(title);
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

/** Words a request puts before "stage": "an actual separate project", "exactly one new", "a real workflow" (L-441). */
const STAGE_ADJ = String.raw`(?:(?:separate|new|real|actual|project|workflow|clickable|saved|own|distinct|additional|extra|dedicated|standalone|actionable|proper),?\s+){0,5}`;
const STAGE_ART = String.raw`(?:(?:[Ee]xactly\s+)?[Oo]ne\s+|[Aa]\s+single\s+|[Aa]n?\s+|[Tt]he\s+|[Aa]nother\s+)?`;
/**
 * "Insert a separate Lender clearance stage after Draft labels", "add a stage for lender clearance", and (a client's
 * Sable Pier and Alder, 6 Dec) "insert exactly one new stage titled Condition check", "Add an actual separate project
 * stage titled exactly Condition check", "Insert a real workflow stage with the exact title Label check", "add the
 * Condition check stage".
 */
const ASKS_FOR_STAGE = new RegExp(
  String.raw`\b(?:[Ii]nsert|[Aa]dd|[Cc]reate|[Pp]ut in)\s+${STAGE_ART}${STAGE_ADJ}(?:stage\s+(?:for|called|named|titled|with\s+the\s+(?:exact\s+)?(?:title|name))\s+(?:exactly\s+)?["“'‘]?([^"”'’.\n]{3,60})|["“'‘]?([A-Z][\w'’ -]{2,60}?)["”'’]?\s+stage)\b`
);
/**
 * "The workflow includes a separate stage named Lender clearance between Draft labels and Final handoff." (a client's
 * Oak Hall, 6 Dec: "Change it" recorded the request in these words, which no verb above reads). Only with a stage
 * named, called or titled, so a sentence about what a stage holds is never read as asking for one.
 */
const INCLUDES_STAGE = new RegExp(
  String.raw`\b(?:[Ii]ncludes?|[Hh]as|[Hh]ave|[Cc]ontains?|[Gg]ains?)\s+${STAGE_ART}${STAGE_ADJ}stage\s+(?:called|named|titled|with\s+the\s+(?:exact\s+)?(?:title|name))\s+(?:exactly\s+)?["“'‘]?([^"”'’.\n]{3,60})`
);
/** "Insert Readiness check after Setup plan", "add Lender clearance between Draft labels and Final handoff". */
const ASKS_FOR_NAMED = /\b(?:[Ii]nsert|[Aa]dd|[Pp]ut in)\s+(?:a\s+|an\s+)?(?:separate\s+|new\s+)?["“']?([A-Z][\w'’ -]{2,40}?)["”']?\s+(?:(?:immediately|directly|right|just)\s+)?(?:after|before|between)\s+/;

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
 * The index of the stage a new one goes after, from "between A and B", "after A" or "before B" ("immediately"
 * and the like allowed), among stages the workflow has; null when the text names none of them.
 */
function placementIn(text: string, named: (phrase: string | undefined) => number): number | null {
  // "between Draft labels and Final handoff" is after Draft labels (L-401, the client's Oak Hall: it was
  // read as no place at all, and the stage was put after the stage in hand).
  const betweenAt = named(/\bbetween\s+(?:the\s+)?([^,.;:\n]{2,80}?)\s+and\s+/i.exec(text)?.[1]);
  if (betweenAt >= 0) return betweenAt;
  const afterAt = named(/\bafter\s+(?:the\s+)?([^,.;:\n]{2,80})/i.exec(text)?.[1]);
  if (afterAt >= 0) return afterAt;
  const beforeAt = named(/\bbefore\s+(?:the\s+)?([^,.;:\n]{2,80})/i.exec(text)?.[1]);
  return beforeAt > 0 ? beforeAt - 1 : null;
}

/** Where another of the texts that names the same stage puts it. */
function placeElsewhere(texts: readonly string[], title: string, named: (phrase: string | undefined) => number): number | null {
  const want = title.toLowerCase();
  for (const text of [...texts].reverse()) {
    const at = text.toLowerCase().indexOf(want);
    if (at < 0) continue;
    const place = placementIn(text.slice(at + want.length), named);
    if (place !== null) return place;
  }
  return null;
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
    const m = ASKS_FOR_STAGE.exec(text) ?? INCLUDES_STAGE.exec(text);
    const n = m ? null : ASKS_FOR_NAMED.exec(text);
    const title = cleanStageTitle(m?.[1] ?? m?.[2] ?? n?.[1] ?? '');
    if (!title || have.has(title.toLowerCase()) || /^(?:the|a|an|this|that|new|separate)$/i.test(title)) continue;
    // Where it goes, read from the words after the ask, else anywhere in the text: a decline note says
    // "The user declined Final handoff v2 …: Add … Condition check, after Draft labels …" (L-441).
    const from = (m ?? n)?.index ?? 0;
    const place = placementIn(text.slice(from), named) ?? placementIn(text, named);
    // A bare name with no stage word asks only when it says where, among stages the workflow has.
    if (n && !place) continue;
    // "Yes, try again to add the Condition check stage" says no place: the earlier words that asked for the
    // same stage do (the client's Sable Pier, 6 Dec).
    const at = place ?? placeElsewhere(texts, title, named);
    return { title, after: at !== null ? template.stages[at].id : null, text };
  }
  return null;
}

type BriefField = 'objective' | 'constraints' | 'output_format';
const isBriefField = (f: unknown): f is BriefField => f === 'objective' || f === 'constraints' || f === 'output_format';

/**
 * The user's words a stage may be asked for in after the project was set up, oldest first (L-441): a fact or
 * requirement they recorded (from the Facts panel, a decline note or an answer to Go), and the brief as they
 * edited it. Not the facts the start conversation recorded with the project, which the workflow was designed
 * from: a stage named there and missing is the designer's, and opening an older project never adds one.
 */
export function stageRequestTexts(
  facts: readonly ProjectFact[] | undefined,
  events: readonly Pick<WorkflowEvent, 'type' | 'payload' | 'created_at'>[] | null | undefined,
  /** The brief as it stands. Given, an edit counts only while the field still says what the edit made it say. */
  brief?: Partial<Record<BriefField, string | null | undefined>>
): string[] {
  const dated: { at: string; text: string }[] = [];
  // Each field's latest edit, and only while it stands (7 Dec hand pass: a constraints edit asking for "a separate
  // Press check stage", put back a minute later, still asked for it, and Go would not finish without the stage).
  const latest = new Map<BriefField, { at: string; text: string }>();
  for (const e of events ?? []) {
    const field = e.payload?.field;
    const after = e.payload?.after;
    if (e.type === 'brief_changed' && isBriefField(field) && typeof after === 'string') {
      const at = e.created_at ?? '';
      const prev = latest.get(field);
      if (!prev || at >= prev.at) latest.set(field, { at, text: after });
    }
  }
  for (const [field, edit] of latest) {
    if (!edit.text.trim()) continue;
    if (brief && (brief[field] ?? '').trim() !== edit.text.trim()) continue;
    dated.push(edit);
  }
  // The instruction a revision's facts were recorded from is the user's own words, typed in "Change it" (a client's
  // Oak Hall, 6 Dec: "Insert a real separate stage named Lender clearance between Draft labels and Final handoff"
  // was kept only as the facts a model wrote from it, and no stage was added until a decline said it again).
  const instructions = new Set<string>();
  for (const f of currentFacts(facts as ProjectFact[] | undefined)) {
    if (f.origin === 'model_assumed') continue;
    const ref = f.source_ref as { via?: unknown; instruction?: unknown } | null;
    if (ref?.via === 'front door') continue;
    dated.push({ at: f.created_at, text: f.statement });
    const said = ref?.via === 'revision' && typeof ref.instruction === 'string' ? ref.instruction.trim() : '';
    if (said && !instructions.has(said)) {
      instructions.add(said);
      dated.push({ at: f.created_at, text: said });
    }
  }
  return dated.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((d) => d.text);
}

/** The words a stage added at the user's request says it was added with: where it went, and that they asked. */
export function askedStageReason(template: Pick<WorkflowTemplate, 'stages'>, design: Pick<AddedStage, 'label' | 'after'>): string {
  const at = template.stages.findIndex((s) => s.id === design.after);
  const after = template.stages[at]?.label;
  const before = at >= 0 ? template.stages[at + 1]?.label : undefined;
  const where = after && before ? ` between ${after} and ${before}` : after ? ` after ${after}` : '';
  return `Added ${design.label}${where}, as your requirement asked.`;
}

/**
 * What a stage the user asked for is told to produce: its own record, with their words as the brief for it. Their
 * words often say what later records do with it too ("In the final handoff include all four stages"), which is
 * those records' work, not this stage's (L-441).
 */
export function askedStageWork(title: string, asked: string): string {
  return `Write the ${title} stage's own record, as the user asked for it. Their words: "${asked.trim()}" What these words ask of other stages is done in those stages.`.slice(0, 1_500);
}

/** Words that may ask for a stage the code does not read: a stage, step or phase, and a verb that adds one. */
const MAY_ASK = /\b(?:insert|add|create|slot|put|introduce|include)\w*\s+(?:(?:a|an|one|another|the|new|separate|extra)\s+)?[^.\n]{0,80}\b(?:stage|step|phase)\b/i;

/** The newest of the texts that may ask for a stage the code did not find, for the model's reading; null when none. */
export function mayAskForStage(texts: readonly string[]): string | null {
  for (const text of [...texts].reverse()) if (MAY_ASK.test(text)) return text;
  return null;
}

/**
 * The stage a request names, placed, from the model's reading (`/api/agent/stage-request`): kept only when it
 * names a place among the workflow's stages, never a stage the workflow has. Null otherwise.
 */
export function placedFromReading(
  template: Pick<WorkflowTemplate, 'stages'>,
  read: { title: string; after: string; before: string; quote: string } | null | undefined
): { title: string; after: string; text: string } | null {
  if (!read?.title?.trim()) return null;
  const title = cleanStageTitle(read.title);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!title || template.stages.some((s) => same(s.label, title))) return null;
  const after = template.stages.findIndex((s) => same(s.label, read.after ?? ''));
  const before = template.stages.findIndex((s) => same(s.label, read.before ?? ''));
  const at = after >= 0 ? after : before > 0 ? before - 1 : -1;
  return at >= 0 ? { title, after: template.stages[at].id, text: read.quote } : null;
}

/** The stage one sentence asks for by name ("Add a separate Bindery check stage to the workflow."), read alone; null when none. */
export function stageNamedInRequest(sentence: string): string | null {
  const m = ASKS_FOR_STAGE.exec(sentence);
  const n = m ? null : ASKS_FOR_NAMED.exec(sentence);
  const title = cleanStageTitle(m?.[1] ?? m?.[2] ?? n?.[1] ?? '');
  return title && !/^(?:the|a|an|this|that|new|separate)$/i.test(title) ? title : null;
}

const sentencesOf = (text: string) =>
  text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((x) => x.replace(/^\s*[-*•]\s+/, '').trim())
    .filter(Boolean);

/**
 * The stages an edit took back the request for, when that is all it did and the workflow never gained them (7 Dec
 * hand pass, L-457: taking "Add a separate Bindery check stage to the workflow." back out of North Pier's constraints
 * was judged to reopen Press check, "which exists only because of the removed instruction", and Go could not repair
 * a stage for existing). Nothing was built on a stage that was never added. Null when the edit added or changed
 * anything else, or took back a stage the workflow has.
 */
export function onlyWithdrawsUnaddedStages(before: string, after: string, template: Pick<WorkflowTemplate, 'stages'>): string[] | null {
  const was = sentencesOf(before);
  const is = sentencesOf(after);
  if (is.some((x) => !was.includes(x))) return null;
  const removed = was.filter((x) => !is.includes(x));
  if (!removed.length) return null;
  const labels = template.stages.map((s) => s.label.trim().toLowerCase());
  const titles: string[] = [];
  for (const sentence of removed) {
    const title = stageNamedInRequest(sentence);
    if (!title) return null;
    const t = title.toLowerCase();
    if (labels.some((l) => l === t || l.startsWith(`${t} `))) return null;
    titles.push(title);
  }
  return titles;
}

/**
 * Each stage the user asked for, with their words that still ask for it (L-457): the change check is told so a
 * change to some other sentence about the workflow's stages is never read as removing it. A stage whose words no
 * longer stand gets none and is judged like any other.
 */
export function withAskedWords<C extends { stage_id: string }>(
  conclusions: readonly C[],
  template: Pick<WorkflowTemplate, 'stages'>,
  requests: readonly string[]
): (C & { asked?: string })[] {
  return conclusions.map((c) => {
    const stage = template.stages.find((s) => s.id === c.stage_id);
    if (!stage?.asked) return c;
    const label = stage.label.trim().toLowerCase();
    const words = [...requests].reverse().find((r) => r.toLowerCase().includes(label));
    return words ? { ...c, asked: askedStagePurpose(stage.label, words) } : c;
  });
}

/** The sentence of the user's words that names the stage: what the stage page shows as its purpose. */
export function askedStagePurpose(title: string, asked: string): string {
  const sentences = asked.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
  const own = sentences.find((x) => x.toLowerCase().includes(title.toLowerCase()));
  return (own ?? sentences[0] ?? asked).slice(0, 400);
}
