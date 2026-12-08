/**
 * What a change to the facts affects, shown before anything is reopened (L-483; the client's 6 Dec email: "show me
 * what this affects, let me choose what to update, and say what I left as it is"). Pure.
 *
 * A fact changed in the Facts panel with "Show what this affects first" is recorded and judged, and nothing reopens
 * (`brief_changed` with `proposed`). Each stage it may affect is listed: one that states the old value, with the
 * sentence and how it would read with the new value, read in code; one a model judged relies on it, marked inferred.
 * Beside them, the finished work it leaves usable, each approval that would be reopened, and who already received
 * an affected version. The user ticks what to update: the stages left are recorded as left as they are, by them,
 * still stating what they stated, and a stage that changed after the panel was built is said so before it counts.
 */
import type { SharedRecord } from './shared-versions';
import type { StageArtifactBundle } from './digest';
import type { StageDefinition, WorkflowEvent, WorkflowState, WorkflowTemplate } from './types';
import type { Project } from '@/types/project';

/** One stage a change may affect, as recorded when the change was offered. */
export interface ImpactEntry {
  stage_id: string;
  reason: string;
  /** `quotes`: it states the old value, found in code. `inferred`: a model judged it relies on the change. */
  how?: 'quotes' | 'inferred';
  /** The sentence that states the old value. */
  quote?: string;
  /** The version the entry was judged on. */
  version_id?: string;
  version_number?: number;
  /** A decision on this stage that rested on the old value: updating sets it aside and asks again (L-272). */
  decision?: string;
}

export interface ImpactStage extends ImpactEntry {
  label: string;
  /** The sentence with the new value in place of the old, not saved: null when it cannot be said in code. */
  wouldRead: string | null;
  /** Approvals on this stage's current version that updating it would reopen. */
  approvals: { label: string; version_number: number }[];
  /** Who already received a version of this stage, newest first. */
  shared: Pick<SharedRecord, 'to' | 'on' | 'versionNumber'>[];
  /** The stage has a newer version than the one judged: "changed since you looked". */
  movedTo: number | null;
}

export interface ChangeImpact {
  affected: ImpactStage[];
  /** Finished work the change leaves as it is, still usable. */
  usable: { stage_id: string; label: string; version_number: number }[];
}

const SENTENCE_QUOTE = /:\s*"([^"]+)"\s*$/;

/** The sentence a "states … which changed" reason quotes. */
export function quotedSentence(reason: string): string | null {
  return reason.match(SENTENCE_QUOTE)?.[1] ?? null;
}

const ABBREVIATION = /\b(?:a\.m|p\.m|e\.g|i\.e|etc|approx|no|mr|mrs|ms|dr|st|vs)\.$/i;

/**
 * The quoted sentence as the stage writes it: the match is cut at a full stop, and "9:00 a.m." is not the end of a
 * sentence ("Notice: the Willow Room opens at 9:00 a.m." for "… 9:00 a.m. this Saturday.").
 */
export function fullSentence(text: string, quote: string): string {
  const at = text.indexOf(quote);
  if (at < 0) return quote;
  let end = at + quote.length;
  for (let i = 0; i < 3 && ABBREVIATION.test(text.slice(at, end)); i += 1) {
    const next = text.slice(end).search(/[.!?](?=\s|$)/);
    if (next < 0 || text.slice(end, end + next).includes('\n')) break;
    end += next + 1;
  }
  return text.slice(at, end).trim();
}

/** Values as written, most specific first: times, amounts, dates, then other numbers. */
const SURFACE = [
  /\b\d{1,2}(?::\d{2})?\s*(?:a\.m\.|p\.m\.|am\b|pm\b)/gi,
  /\$\s?\d[\d,]*(?:\.\d+)?/g,
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,\s*\d{4})?/gi,
  /\b\d[\d,]*(?:\.\d+)?\b/g,
];

const found = (re: RegExp, text: string) => [...new Set((text.match(re) ?? []).map((v) => v.trim()))];

/**
 * The sentence as it would read with the new fact's value: the one value of a kind the old fact states and the new
 * one changes, replaced where the sentence states it as written. Null when the values are not one for one.
 */
export function wouldRead(sentence: string, oldFact: string, newFact: string): string | null {
  for (const re of SURFACE) {
    const was = found(re, oldFact);
    const now = found(re, newFact);
    const gone = was.filter((v) => !now.some((n) => n.toLowerCase() === v.toLowerCase()));
    const came = now.filter((v) => !was.some((w) => w.toLowerCase() === v.toLowerCase()));
    if (!gone.length && !came.length) continue;
    if (gone.length !== 1 || came.length !== 1) return null;
    const at = sentence.toLowerCase().indexOf(gone[0].toLowerCase());
    if (at < 0) return null;
    return sentence.slice(0, at) + came[0] + sentence.slice(at + gone[0].length);
  }
  return null;
}

/** The impact of an offered change, read against the project as it is now. */
export function changeImpact(input: {
  template: Pick<WorkflowTemplate, 'stages'>;
  state: WorkflowState;
  bundles: Readonly<Record<string, Pick<StageArtifactBundle, 'versions'> | undefined>>;
  project: Pick<Project, 'manual_checks' | 'manual_check_versions'>;
  shared: Readonly<Record<string, SharedRecord[]>>;
  entries: readonly ImpactEntry[];
  was?: readonly string[];
  now?: readonly string[];
}): ChangeImpact {
  const { template, bundles, project } = input;
  const labelOf = (s: StageDefinition) => s.label;
  const affected: ImpactStage[] = [];
  for (const e of input.entries) {
    const stage = template.stages.find((s) => s.id === e.stage_id);
    if (!stage) continue;
    const head = bundles[stage.id]?.versions.at(-1);
    const found = e.quote ?? quotedSentence(e.reason) ?? undefined;
    const quote = found && head?.content ? fullSentence(head.content, found) : found;
    // Each old fact against each new one: a changed fact is one of each, and the pair that changes a value the sentence states says how it would read.
    const read = quote ? (input.was ?? []).flatMap((w) => (input.now ?? []).map((n) => wouldRead(quote, w, n))).find(Boolean) ?? null : null;
    const approvals = stage.exit_criteria
      .filter((c) => c.check === 'manual' && project.manual_checks?.[c.id] && head && project.manual_check_versions?.[c.id] === head.id)
      .map((c) => ({ label: c.label, version_number: head!.version_number }));
    const shared = [...(input.shared[stage.id] ?? [])].reverse().map((r) => ({ to: r.to, on: r.on, versionNumber: r.versionNumber }));
    const movedTo = e.version_id && head && head.id !== e.version_id ? head.version_number : null;
    affected.push({ ...e, ...(quote ? { quote } : {}), label: labelOf(stage), wouldRead: read, approvals, shared, movedTo });
  }
  const named = new Set(affected.map((a) => a.stage_id));
  const usable = template.stages.flatMap((s) => {
    const head = bundles[s.id]?.versions.at(-1);
    // Every record with a saved version the change leaves alone, finished or still awaiting its approval: a
    // drafted record the change does not touch is as usable after it as before (Phase 7 hand pass, L-483).
    return !named.has(s.id) && head && input.state.stages[s.id]?.status !== 'skipped' ? [{ stage_id: s.id, label: labelOf(s), version_number: head.version_number }] : [];
  });
  return { affected, usable };
}

/** A stage the user left as it was when they took up a change (L-483). */
export interface LeftAsIs {
  stage_id: string;
  /** When the user chose it. */
  at: string;
  version_id?: string;
  version_number?: number;
  /** The sentence it still states. */
  quote?: string;
  /** The change it was left out of. */
  change: string;
}

/**
 * The stages the user left as they were, still standing: a later change that names the stage again, or a newer
 * version of it, ends the choice.
 */
export function leftAsTheyAre(
  events: readonly Pick<WorkflowEvent, 'type' | 'payload' | 'created_at'>[],
  bundles: Readonly<Record<string, Pick<StageArtifactBundle, 'versions'> | undefined>>
): LeftAsIs[] {
  const out = new Map<string, LeftAsIs>();
  for (const e of events) {
    if (e.type !== 'brief_changed' && e.type !== 'brief_change_dismissed') continue;
    const affected = Array.isArray(e.payload?.affected) ? (e.payload!.affected as { stage_id?: unknown }[]) : [];
    for (const a of affected) if (typeof a.stage_id === 'string') out.delete(a.stage_id);
    const kept = Array.isArray(e.payload?.not_updated) ? (e.payload!.not_updated as ImpactEntry[]) : [];
    const change = Array.isArray(e.payload?.now_facts) ? (e.payload!.now_facts as unknown[]).filter((x): x is string => typeof x === 'string').join(' · ') : '';
    for (const k of kept) {
      if (typeof k?.stage_id !== 'string') continue;
      out.set(k.stage_id, {
        stage_id: k.stage_id, at: e.created_at ?? '', change,
        ...(k.version_id ? { version_id: k.version_id } : {}),
        ...(k.version_number ? { version_number: k.version_number } : {}),
        ...(k.quote ? { quote: k.quote } : {}),
      });
    }
  }
  return [...out.values()].filter((l) => !l.version_id || bundles[l.stage_id]?.versions.at(-1)?.id === l.version_id);
}

/** What every request is told about them (`PMInput.left_as_is`), by stage label. */
export function leftAsIsForRequest(left: readonly LeftAsIs[], template: Pick<WorkflowTemplate, 'stages'>): { stage: string; version: number; still_says: string; change: string; on: string }[] {
  return left.flatMap((l) => {
    const stage = template.stages.find((s) => s.id === l.stage_id);
    return stage ? [{ stage: stage.label, version: l.version_number ?? 0, still_says: (l.quote ?? '').slice(0, 400), change: l.change.slice(0, 400), on: l.at.slice(0, 10) }] : [];
  }).slice(0, 20);
}

/** The project with the stages the user left as they are on it, for `inputsFrom`; the same object when there are none. */
export function withLeftAsIs<P extends Project>(
  project: P,
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Readonly<Record<string, Pick<StageArtifactBundle, 'versions'> | undefined>> | null | undefined,
  events: readonly Pick<WorkflowEvent, 'type' | 'payload' | 'created_at'>[] | null | undefined
): P {
  if (!events?.length || !bundles) return project;
  const left = leftAsIsForRequest(leftAsTheyAre(events, bundles), template);
  return left.length ? { ...project, left_as_is: left } : project;
}

/**
 * A sentence from a record as the page quotes it (Phase 7 hand pass, L-483): the record's markdown marks
 * ("**9:00 a.m.**", a heading's "#") are taken off, so the quote reads as the document does.
 */
export function shownQuote(text: string): string {
  return text
    .replace(/\*\*|__/g, '')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*]\s+)/, '')
    .replace(/\s+/g, ' ')
    .trim();
}
