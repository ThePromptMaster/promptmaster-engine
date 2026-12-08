/**
 * What a change to the brief reopens (Sean, 5 Oct). Pure.
 *
 * "The user corrects punctuation or formatting without changing meaning.
 * PromptMaster should update the artifact without reopening unrelated
 * analysis." A wording-only edit is caught here, with no model call. Anything
 * else is judged by one call (POST /api/assess-change) against what each
 * finished stage concluded, and recorded as a `brief_changed` event that marks
 * only the stages it names for a recheck (projectState in engine.ts).
 */

import { isDone, type StageDefinition, type WorkflowEvent, type WorkflowState, type WorkflowTemplate } from './types';
import { summariseStageContent, type StageArtifactBundle } from './digest';
import { manuscriptArtifactFor } from './context';
import { currentFacts, factLine } from './facts';
import type { ProjectFact } from '@/types/project';
import type { ImpactEntry } from './change-impact';
import type { SetAsideDecision } from './approvals';

export const BRIEF_FIELDS = ['objective', 'audience', 'constraints', 'output_format', 'context'] as const;
export type BriefField = (typeof BRIEF_FIELDS)[number];
/**
 * What a change check watches: the brief's fields, and the accepted facts as
 * one list (F3, 7 Oct) — a fact added, changed or retired reopens what relied
 * on it exactly as an edit of the context does.
 */
export type WatchedField = BriefField | 'facts';

export const BRIEF_FIELD_LABEL: Record<WatchedField, string> = {
  objective: 'objective',
  audience: 'audience',
  constraints: 'constraints',
  output_format: 'output format',
  context: 'project context',
  facts: 'accepted facts',
};

/** The words, without case, punctuation, Markdown markup or spacing. */
export function meaningOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[*_#`>~[\](){}|]/g, ' ')
    .replace(/[.,;:!?'"“”‘’…–—-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

/** True when only presentation changed: punctuation, case, spacing or formatting. */
export function presentationOnly(before: string, after: string): boolean {
  return before !== after && meaningOf(before) === meaningOf(after);
}

export interface StageConclusion {
  stage_id: string;
  label: string;
  summary: string;
  figures: string[];
  computed: boolean;
}

/**
 * What each finished stage concluded: its stored summary and the figures it
 * recorded. Only stages finished before `changedAt`: one finished after the
 * edit was finished with the new text, and has nothing to recheck.
 */
export function finishedConclusions(
  template: WorkflowTemplate,
  state: WorkflowState,
  bundles: Record<string, StageArtifactBundle>,
  changedAt?: string,
  /**
   * Include drafts in progress. A draft in progress was written against the
   * old value too (8 Oct, production: Summary, not yet finished, kept "Use
   * $18" after the price became $15, and Go confirmed the row). Used where the
   * match is made in code — a changed fact's value found in the text — not for
   * the model's judgment of which finished work relied on a change.
   */
  drafts = false,
  /**
   * Include stages already waiting for a recheck (28 Nov, Sean, Helix Birch; L-339): a later
   * change judged against them gives them its reason, so the warning and Go's repair follow the
   * latest decision, not the first change that reopened them.
   */
  waiting = false
): StageConclusion[] {
  return template.stages
    .filter((s: StageDefinition) => {
      const st = state.stages[s.id];
      if (drafts && st?.status === 'in_progress' && bundles[s.id]?.versions.at(-1)?.content?.trim()) return true;
      if (waiting && st?.status === 'stale' && bundles[s.id]?.versions.at(-1)?.content?.trim()) return true;
      // A record moved past with its approval held is written work, judged like a finished one (30 Nov
      // production pass, Alder Dock: a delivery-time correction reopened only the objective, and the
      // Loading Schedule and Crew Roster Go had left open for their approvals kept 09:00 and 08:00).
      if (st?.status === 'in_progress' && st.left_open && bundles[s.id]?.versions.at(-1)?.content?.trim()) return true;
      return isDone(st?.status) && (!changedAt || !st?.completed_at || st.completed_at <= changedAt);
    })
    .map((s) => {
      const bundle = bundles[s.id];
      const figures = bundle?.artifact?.key_figures?.figures ?? [];
      // The stored summary is written when a stage finishes; a version saved
      // since (a side-chat revision) is judged on its own text (18 Nov, East
      // Dock: the announcement already said 9 a.m. to noon and was reopened
      // for "the old Monday, November 30 start" its v1 summary still held).
      const head = bundle?.versions.at(-1);
      const completed = state.stages[s.id]?.completed_at;
      // A stage waiting for its recheck is judged on its own text, never a summary of an earlier finish.
      const newer = state.stages[s.id]?.status === 'stale' || Boolean(head?.created_at && completed && head.created_at > completed);
      return {
        stage_id: s.id,
        label: s.label,
        summary: ((!newer && bundle?.artifact?.summary?.trim()) || summariseStageContent(s, head?.content)).slice(0, 2_000),
        figures: figures.slice(0, 60).map((f) => `${f.name}: ${f.value}`),
        computed: figures.some((f) => f.source === 'sandbox'),
      };
    })
    .slice(0, 40);
}

export interface OpenChange {
  event: WorkflowEvent;
  stageIds: string[];
  /** Why each was reopened, where the event itself does not say (a stage completed again, a return). */
  reasons?: Record<string, string>;
  /** Stages awaiting a recheck for some other change: "Update affected work" repairs them too. */
  alsoWaiting?: string[];
}

/**
 * The latest change that reopened stages, while any of them is still waiting
 * for a recheck — and not kept as it was. Every way a stage is reopened has
 * one (Sean, 14 Oct: "the new go button for revisions doesn't show up
 * sometimes"): a stage completed again on another version, or a return to an
 * earlier stage, reopened work with no notice and no button.
 */
export function openBriefChange(events: readonly WorkflowEvent[], state: WorkflowState): OpenChange | null {
  const found = latestChange(events, state);
  if (!found) return null;
  const alsoWaiting = Object.entries(state.stages)
    .filter(([id, st]) => st.status === 'stale' && !found.stageIds.includes(id))
    .map(([id]) => id);
  return alsoWaiting.length ? { ...found, alsoWaiting } : found;
}

function latestChange(events: readonly WorkflowEvent[], state: WorkflowState): OpenChange | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    // A saved revision of an earlier stage reopens what came after it the
    // same way (H1b); the stages it reopened are the ones stale since it.
    if (e.type === 'stage_version_saved') {
      const stageIds = Object.entries(state.stages)
        .filter(([, st]) => st.status === 'stale' && st.stale?.since === e.created_at)
        .map(([id]) => id);
      if (stageIds.length) return { event: e, stageIds };
      continue;
    }
    if (e.type !== 'brief_changed') continue;
    const affected = Array.isArray(e.payload?.affected) ? (e.payload!.affected as { stage_id?: string }[]) : [];
    const stageIds = affected
      .map((a) => a.stage_id ?? '')
      .filter((id) => state.stages[id]?.status === 'stale' && state.stages[id]?.stale?.since === e.created_at);
    // A later change that reopened nothing new (its stages were already
    // waiting) must not hide the earlier one that did: on production a fact
    // changed then another taken out left no notice, and no "Update affected
    // work and resume" (8 Oct).
    if (stageIds.length) return { event: e, stageIds };
  }
  // Reopened some other way: by the event that made them stale, with its reason.
  const stale = Object.entries(state.stages).filter(([, st]) => st.status === 'stale' && st.stale);
  if (!stale.length) return null;
  const since = stale.map(([, st]) => st.stale!.since).sort().at(-1)!;
  const stageIds = stale.filter(([, st]) => st.stale!.since === since).map(([id]) => id);
  const event =
    [...events].reverse().find((e) => e.created_at === since) ??
    ({ type: 'stage_returned', stage_id: stageIds[0], actor: 'system', created_at: since } as WorkflowEvent);
  return { event, stageIds, reasons: Object.fromEntries(stageIds.map((id) => [id, state.stages[id]!.stale!.reason])) };
}

/** How long "Updated and checked" stays on the page after the last stage it reopened is done. */
export const SETTLED_SHOWN_MS = 12 * 60 * 60 * 1000;

/**
 * The last step of "facts recorded → affected work awaiting update → updated
 * and checked" (Sean, 14 Oct, SUMMIT: "Could we make the sequence clearer?").
 * The latest change of the brief or facts that reopened stages, once every one
 * of them has been finished again after it. Null while any is still waiting,
 * or once it is old.
 */
export function settledChange(
  events: readonly WorkflowEvent[],
  state: WorkflowState,
  now: number
): { event: WorkflowEvent; stageIds: string[] } | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    // A revision the user saved on an earlier stage reopens the finished work after it too: its
    // outcome is shown the same way (L-277; it was shown only while waiting).
    const revision = e.type === 'stage_version_saved' && e.actor === 'user';
    if (!revision && (e.type !== 'brief_changed' || e.payload?.presentation_only)) continue;
    const affected = !Array.isArray(e.payload?.affected)
      ? []
      : (e.payload!.affected as (string | { stage_id?: string })[]).map((a) => (typeof a === 'string' ? { stage_id: a } : a));
    const stageIds = [...new Set(affected.map((a) => a.stage_id ?? '').filter((id) => state.stages[id]))];
    if (!stageIds.length) continue;
    if (now - Date.parse(e.created_at) > SETTLED_SHOWN_MS) return null;
    const settled = stageIds.every((id) => {
      const st = state.stages[id]!;
      return isDone(st.status) && !!st.completed_at && st.completed_at > e.created_at;
    });
    return settled ? { event: e, stageIds } : null;
  }
  return null;
}

/**
 * The stages a facts change was answered on in Go, when every fact it added is
 * an answer given to Go there (`source_ref.via === 'go answer'`); otherwise
 * null, and the change is judged everywhere as before.
 *
 * Go's run acts on an answer on the stage it asked from: it reads the answer as
 * its latest step and revises there. Judged as a brief change too, the answer
 * reopened that stage a second time — 4 Nov, production (Lakeside copy):
 * "Make it shorter to leave room under 650 words" was revised into v6, then the
 * change check marked Final proposal for a recheck for the same answer, and Go
 * revised it again into v7 ($0.17). The answer is still judged against every
 * finished stage, and only the stage it was given on is then left to Go
 * (`leftToGo`). Leaving that stage out of the judgment instead (#483) made the
 * judge name the stages before it: "make Section 7 a single sentence" reopened
 * Draft proposal and Check, whose repairs reopened Final proposal anyway
 * (16:36, $0.64).
 *
 * A decision made on an approval (its fact names the approval, 12 Nov) also
 * leaves the stages before it alone: they are what the decision was made from.
 * On production, choosing the $195,000 cap reopened the shortlists written
 * under the $180,000 cap, the brief comparing the two and the check of both —
 * each written to inform that decision — and Go set about revising all three.
 * What the decision changes is written by the stage it was made on and the
 * stages after it. `order` is the workflow's stages, first to last.
 *
 * An answer that settled findings (`source_ref.row_ids`, the list of what is waiting) was given on each of
 * their stages too: it settled them there, in their own versions (8 Dec hand pass, a test story: one answer
 * settled Continuity check i3 and Critique i3, and the judge then reopened Critique for the row the same
 * answer had just settled). And when a later stage writes the text (`writers`, Revision there), the stages
 * before those reviews are what the decision was made from, as for an approval: the same judge reopened My
 * draft, the user's own text kept word for word, and Go rewrote My draft, Continuity check and Critique for
 * a decision Revision then carried out. With no later stage that writes, they are judged as before.
 *
 * A stage the brief names as one of its records is left too. #978 judged those as before, in case a record was
 * left stating what the decision changed; a brief that lists every stage as a section ("Sections in the user's
 * order: My draft (kept exactly as I wrote it), Continuity check, …") makes every stage a record, and the next
 * test story reopened My draft and Continuity check again (L-485). An earlier record a review's answer
 * contradicts is not rewritten: the stage that writes carries the decision.
 *
 * The same holds for an answer given to a finding it does not settle (`about_row_ids`). A finding that says the
 * text is wrong is settled only by changing the text, so a decision on how to change it settles nothing, yet it is
 * still a decision made on that review for the stage that writes. 8 Dec, the next hand pass: "Rewrite it, don't
 * cut it: keep …" given to Critique c1 (the theme sentence) reopened My draft and Continuity check.
 */
export function answeredOnStages(
  before: string,
  facts: readonly ProjectFact[] | undefined,
  order: readonly string[] = [],
  writers: ReadonlySet<string> = new Set()
): Set<string> | null {
  const had = new Set(before.split('\n'));
  const added = currentFacts(facts).filter((f) => !had.has(factLine(f)));
  if (!added.length) return null;
  const stages = new Set<string>();
  for (const f of added) {
    const ref = f.source_ref ?? {};
    if (ref.via !== 'go answer' || typeof ref.stage_id !== 'string' || !ref.stage_id) return null;
    stages.add(ref.stage_id);
    const at = typeof ref.criterion_id === 'string' && ref.criterion_id ? order.indexOf(ref.stage_id) : -1;
    for (const earlier of order.slice(0, Math.max(0, at))) stages.add(earlier);
    const rowStages = [...new Set([
      ...(Array.isArray(ref.row_ids) ? ref.row_ids : []),
      ...(Array.isArray(ref.about_row_ids) ? ref.about_row_ids : []),
    ]
      .map((r) => (typeof r === 'string' ? r.split('::')[0] : ''))
      .filter((id) => order.includes(id)))];
    for (const id of rowStages) stages.add(id);
    if (rowStages.length) {
      const first = Math.min(...rowStages.map((id) => order.indexOf(id)));
      const last = Math.max(...rowStages.map((id) => order.indexOf(id)));
      if (order.slice(last + 1).some((id) => writers.has(id))) {
        for (const earlier of order.slice(0, first)) stages.add(earlier);
      }
    }
  }
  return stages;
}

/**
 * Whether every fact just added was recorded from a side-chat reply (5 Nov, a
 * rollout pack). Asking about something is not asking to change the work: a pasted
 * report, recorded with a click, reopened the approved pack, and one more click
 * called "Apply and continue" wrote it in. Such a change is judged and offered, and
 * nothing is reopened until the user says so. A fact typed into the facts panel, or
 * given with "Change it", reopens at once, as does one that replaces another.
 */
export function onlyFromTheChat(before: string, facts: readonly ProjectFact[] | undefined): boolean {
  const had = new Set(before.split('\n'));
  const added = currentFacts(facts).filter((f) => !had.has(factLine(f)));
  return added.length > 0 && added.every((f) => f.source_kind === 'chat' && f.source_ref?.via !== 'front door');
}

/**
 * A fact the user changed with "Show what this affects first" (L-483; the client, 6 Dec: "show me what this
 * affects, and let me choose"): offered like a fact from the chat, so nothing reopens until they choose.
 */
export function previewFirst(before: string, facts: readonly ProjectFact[] | undefined): boolean {
  const had = new Set(before.split('\n'));
  const added = currentFacts(facts).filter((f) => !had.has(factLine(f)));
  return added.length > 0 && added.every((f) => (f.source_ref as { preview_impact?: unknown } | null | undefined)?.preview_impact === true);
}

/** What a recorded fact may affect, offered and not yet decided. */
export interface ProposedChange {
  /** When the change was recorded: what deciding it refers to. */
  at: string;
  stageId: string;
  affected: ImpactEntry[];
  /** The facts as they were, and as they are (L-483). */
  was?: string[];
  now?: string[];
  /** Decisions that rested on the old value, set aside only for the stages the user chooses to update. */
  setAside?: SetAsideDecision[];
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The latest change offered and not yet decided. Null once it is taken, kept on record, or overtaken by a stage it names going stale. */
export function proposedChange(events: readonly WorkflowEvent[]): ProposedChange | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.type !== 'brief_changed' || !Array.isArray(e.payload?.proposed) || !(e.payload.proposed as unknown[]).length) continue;
    const at = e.created_at ?? '';
    const decided = events.slice(i + 1).some((later) =>
      (later.type === 'brief_changed' && later.payload?.takes_up === at) ||
      (later.type === 'brief_change_dismissed' && later.payload?.change_at === at));
    if (decided) return null;
    const was = strings(e.payload.changed_facts);
    const now = strings(e.payload.now_facts);
    const setAside = Array.isArray(e.payload.pending_set_aside) ? (e.payload.pending_set_aside as SetAsideDecision[]) : [];
    return {
      at, stageId: e.stage_id, affected: e.payload.proposed as ProposedChange['affected'],
      ...(was.length ? { was } : {}), ...(now.length ? { now } : {}), ...(setAside.length ? { setAside } : {}),
    };
  }
  return null;
}

/** The judged stages without those an answer was given on (`answeredOnStages`), and which those were. */
export function leftToGo<A extends { stage_id: string }>(affected: readonly A[], answeredOn: ReadonlySet<string> | null): { affected: A[]; left: string[] } {
  if (!answeredOn?.size) return { affected: [...affected], left: [] };
  return {
    affected: affected.filter((a) => !answeredOn.has(a.stage_id)),
    left: affected.filter((a) => answeredOn.has(a.stage_id)).map((a) => a.stage_id),
  };
}

/**
 * The facts as they stood before the user's change, with what Go recorded meanwhile (L-359).
 *
 * Sean, 28 Nov (Northline): "I added only 'Legal counsel has verified the entity names …'.
 * I gave no approval for the $62M bid. Go recorded a decision saying Committee v3 was
 * approved." Go had recorded its "Chosen by Go" fact four minutes earlier, while running; the
 * page saw it only with his, judged the two as one change, and the task his fact closed read
 * "(after: Decision: Chosen by Go …)". The facts Go or the policy recorded (`origin`
 * model_assumed or policy) are their own change, recorded first: this is the text between
 * the two, in the order the facts stand now, with any fact the user took out still in it.
 */
export function withGoFacts(was: string, is: string, facts: readonly ProjectFact[] | undefined): string {
  const goLines = new Set(currentFacts(facts).filter((f) => f.origin === 'model_assumed' || f.origin === 'policy').map(factLine));
  if (!goLines.size) return was;
  const before = was.split('\n').filter(Boolean);
  const held = new Set(before);
  const out = is.split('\n').filter((line) => line && (held.has(line) || goLines.has(line)));
  if (out.length === before.filter((l) => out.includes(l)).length) return was;
  for (const line of before) if (!out.includes(line)) out.push(line);
  return out.join('\n');
}

/**
 * A change to the chapters is made once, in the latest long-form stage that holds them (8 Dec,
 * production pass on a two-scene book). Drafting, Revision and Editing write one manuscript
 * (`manuscriptArtifactFor`). The user's answer "Go back to Editing and make the cut" reopened Revision
 * too, judged on its own older version: Editing made the cut, Revision made it again, and Revision's
 * repair sent Critique, Fact-check and Editing back once more. An affected long-form stage that shares
 * its manuscript with a later finished one is folded into the latest, with its reason, so the live
 * chapters are repaired once and nothing between them is redone for it.
 */
export function oneManuscriptRepair(
  affected: readonly { stage_id: string; reason: string }[],
  template: WorkflowTemplate,
  bundles: Record<string, StageArtifactBundle>,
  state: WorkflowState
): { stage_id: string; reason: string }[] {
  const order = template.stages.map((s) => s.id);
  const keyOf = (stage: StageDefinition): string | null =>
    stage.renderer === 'long_form' ? manuscriptArtifactFor(template, stage, bundles)?.id ?? 'manuscript' : null;
  const affectedIds = new Set(affected.map((a) => a.stage_id));
  const target = new Map<string, string>();
  for (const stage of template.stages) {
    const key = keyOf(stage);
    if (!key) continue;
    if (!affectedIds.has(stage.id) && !(isDone(state.stages[stage.id]?.status) && bundles[stage.id]?.versions.length)) continue;
    target.set(key, stage.id); // stages are in order: the last one kept is the latest
  }
  const folded = new Map<string, string[]>();
  const out: { stage_id: string; reason: string }[] = [];
  for (const a of affected) {
    const stage = template.stages.find((s) => s.id === a.stage_id);
    const key = stage ? keyOf(stage) : null;
    const to = key ? target.get(key) : undefined;
    if (!key || !to || !affectedIds.has(a.stage_id)) {
      out.push({ stage_id: a.stage_id, reason: a.reason });
      continue;
    }
    folded.set(to, [...(folded.get(to) ?? []), a.reason]);
  }
  for (const [to, reasons] of folded) {
    const own = affected.find((a) => a.stage_id === to)?.reason;
    const all = [own, ...reasons].filter((r, i, list): r is string => !!r && list.indexOf(r) === i);
    out.push({ stage_id: to, reason: all.join(' ').slice(0, 1600) });
  }
  return out.sort((x, y) => order.indexOf(x.stage_id) - order.indexOf(y.stage_id));
}
