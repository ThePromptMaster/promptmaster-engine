/**
 * The exit-criteria context, built once for every stage. Pure.
 *
 * Until 2026-09-28 the workspace built this for the stage the user was
 * *viewing*: `sectionsTotal` came from the viewed stage's artifact and the
 * findings counts were filled in only for that one stage. Go mode then
 * evaluated the *current* stage with the same object, so browsing Positioning
 * while Go sat on Drafting made "every section written" read as "no sections
 * yet", and Go left a finished Drafting stage open. Sean's 28 Sep feedback,
 * item 1: "workflow state, actual artifacts, Go state and recommendation state
 * are not always reading from the same authoritative project state."
 *
 * Every per-stage fact is now keyed by stage id, so `evaluateStage(template,
 * anyStageId, context)` is right for any stage, whoever asks.
 */

import { keptOriginal } from '@/lib/workflow/reviewer-hold';
import { declinedNow } from './declines';
import { effectiveManualChecks } from './approvals';
import { cutSections } from '@/lib/jobs/continuation';
import { countNamedSections, parseOutlineDocument } from '@/lib/outline/model';
import { approvedOutlineVersionId } from '@/lib/supabase/outline';
import type { Artifact, ArtifactVersion, Project } from '@/types/project';
import type { MeasuredLine } from '@/types';
import { draftingStageId } from './derived-outline';
import type { StageArtifactBundle } from './digest';
import { carriedForwardUnmet, carriedRows, carriedText, deferredNotBlocking, confirmableProposals, openFindingRows, openUnmet, isPendingResearch, effectiveRenderer, isTriaged, itemSchemaFor, parseItems, rendererHoldsItems } from './stage-artifact';
import { keptOpen, type CarriedRow } from './settled-rows';
import { pendingCorrections, type PendingCorrection } from './pending-corrections';
import { proposedChange } from './offered-change';
import type { OpenFindingRow, StageContext, StageDefinition, WorkflowEvent, WorkflowTemplate } from './types';
import { deliverableStage, rowsRequired } from './engine';
import { answerOf, currentFacts } from './facts';
import { describeUnsupported, unsupportedClaims } from './evidence-claims';
import { listedAmongParts, measure, parseRequirements, requirementLabel, requirementsForStage, type MeasurableRequirement, type Measurement } from './measurable';

export interface BuildContextInput {
  template: WorkflowTemplate;
  project: Pick<Project, 'objective' | 'audience' | 'constraints' | 'manual_checks'> & Partial<Pick<Project, 'output_format' | 'facts' | 'code_runs' | 'manual_check_versions' | 'routine_decisions'>>;
  /** Per stage id: that stage's artifact and its versions. */
  bundles: Record<string, StageArtifactBundle>;
  /**
   * The project-level artifact's versions, for a single-output project whose
   * one artifact has no stage row. Ignored for any stage that has a bundle.
   */
  projectVersions?: readonly ArtifactVersion[];
  events: WorkflowEvent[];
  /**
   * Live section counts reported by a mounted outline panel, per stage id.
   * They override the saved outline's count while the panel is showing an
   * unsaved draft.
   */
  outlineCounts?: Record<string, number>;
}

/**
 * The artifact a long-form stage works on.
 *
 * Revision and Editing are long-form stages with no manuscript of their own:
 * they work on the one Drafting wrote. Reading their own (empty) artifact made
 * `all_sections_complete` say "no sections yet" to someone who had just
 * finished drafting a whole book.
 */
export function manuscriptArtifactFor(
  template: WorkflowTemplate,
  stage: StageDefinition,
  bundles: Record<string, StageArtifactBundle>
): Artifact | null {
  const own = bundles[stage.id]?.artifact ?? null;
  if (stage.renderer !== 'long_form' || own?.long_form) return own;
  const drafting = draftingStageId(template);
  if (!drafting || drafting === stage.id) return own;
  return bundles[drafting]?.artifact ?? own;
}

/**
 * The stage whose chapters a later stage reads.
 *
 * The manuscript lives on the first long-form stage's artifact (Revision and
 * Editing rewrite it in place). A stage after it that is not itself long-form
 * — Continuity, Critique, Fact-check, Final review — exists to read those
 * chapters. One definition, used by the stage digest that generates the
 * review and by Go's planner state: until 2026-10-03 only the first knew, so
 * Go marked every review stage stuck for "no draft text" while the draft sat
 * two stages back (the client's 2 Oct screenshots).
 */
export function manuscriptSourceFor(template: WorkflowTemplate, stage: StageDefinition): StageDefinition | null {
  const draftingIndex = template.stages.findIndex((s) => s.renderer === 'long_form');
  if (draftingIndex < 0 || stage.renderer === 'long_form') return null;
  const index = template.stages.findIndex((s) => s.id === stage.id);
  return index > draftingIndex ? template.stages[draftingIndex] : null;
}

/**
 * The stage a review reads and judges (L-374): the chapters' stage when there are chapters, else the
 * nearest earlier stage that writes text. Regge S2's Referee-style check reviews Revised manuscript.
 */
export function reviewedStage(template: WorkflowTemplate, stage: StageDefinition): StageDefinition | null {
  const chapters = manuscriptSourceFor(template, stage);
  if (chapters) return chapters;
  const at = template.stages.findIndex((s) => s.id === stage.id);
  for (let i = at - 1; i >= 0; i -= 1) {
    const s = template.stages[i];
    if (s.renderer === 'prose' || s.renderer === 'long_form') return s;
  }
  return null;
}

/**
 * The sign-offs recorded as not applying to their stage's current version (18
 * Nov, Sean, Executive Search). The latest record for a criterion decides, and
 * only while its version is still the stage's newest: a new version needs a
 * new check, so a commitment it adds is never waved through.
 */
export function notApplicableNow(
  events: readonly WorkflowEvent[],
  bundles: Record<string, StageArtifactBundle>
): Record<string, { versionId: string; quote: string }> {
  const latest = new Map<string, { stageId: string; versionId: string; quote: string; applies: boolean }>();
  for (const e of events) {
    if (e.type !== 'criterion_not_applicable' || !e.stage_id) continue;
    const p = (e.payload ?? {}) as { criterion_id?: unknown; version_id?: unknown; quote?: unknown; applies?: unknown };
    if (typeof p.criterion_id !== 'string' || typeof p.version_id !== 'string') continue;
    latest.set(p.criterion_id, { stageId: e.stage_id, versionId: p.version_id, quote: typeof p.quote === 'string' ? p.quote : '', applies: p.applies === true });
  }
  const out: Record<string, { versionId: string; quote: string }> = {};
  for (const [id, r] of latest) {
    if (r.applies || !r.quote.trim()) continue;
    if (bundles[r.stageId]?.versions.at(-1)?.id !== r.versionId) continue;
    out[id] = { versionId: r.versionId, quote: r.quote };
  }
  return out;
}

export function buildStageContext(input: BuildContextInput): StageContext {
  const { template, project, bundles, projectVersions = [], events, outlineCounts = {} } = input;

  const itemCounts: Record<string, number> = {};
  const itemsMissingStatus: Record<string, number> = {};
  const itemsProposed: Record<string, number> = {};
  const itemFieldGaps: Record<string, Record<string, number>> = {};
  const itemStatusCounts: Record<string, Record<string, number>> = {};
  const artifactNonEmpty: Record<string, boolean> = {};
  const sections: StageContext['sections'] = {};
  const findings: StageContext['findings'] = {};
  const carriedForward: Record<string, string[]> = {};
  const carriedDetail: Record<string, CarriedRow[]> = {};
  const deferred: Record<string, { row: string; reason: string }[]> = {};
  const openUnmetRows: Record<string, number> = {};
  const openRows: Record<string, OpenFindingRow[]> = {};
  const pendingResearch: Record<string, OpenFindingRow[]> = {};

  for (const s of template.stages) {
    const bundle = bundles[s.id];
    const content = bundle
      ? (bundle.versions.at(-1)?.content ?? '')
      : // The single-output project keeps its one artifact, which has no stage row.
        (projectVersions.at(-1)?.content ?? '');
    artifactNonEmpty[s.id] = content.trim().length > 0;

    if (s.renderer === 'long_form') {
      const outline = manuscriptArtifactFor(template, s, bundles)?.long_form?.outline ?? [];
      const cut = cutSections(outline, events).map((section) => section.title);
      sections[s.id] = {
        total: outline.length,
        complete: outline.filter((section) => section.status === 'complete').length,
        ...(cut.length ? { cut } : {}),
      };
      // The chapters are this stage's work even though no version row holds
      // them: a written manuscript is not an empty stage (1 Oct, item 1).
      if (outline.some((section) => (section.content ?? '').trim())) artifactNonEmpty[s.id] = true;
      continue;
    }

    if (s.renderer === 'outline') {
      // The saved outline, for a stage the panel is not currently showing.
      // The live count overrides it while the panel is mounted.
      itemCounts[s.id] = outlineCounts[s.id] ?? countNamedSections(parseOutlineDocument(content));
      continue;
    }

    if (!rendererHoldsItems(s.renderer)) continue;
    const items = parseItems(content);
    if (!items) continue;

    const schema = itemSchemaFor(s);
    itemCounts[s.id] = items.length;
    itemsMissingStatus[s.id] = items.filter((i) => !isTriaged(i, schema)).length;
    itemsProposed[s.id] = confirmableProposals(items, schema).length;
    itemStatusCounts[s.id] = {};
    for (const i of items) {
      if (!i.status) continue;
      // A stronger status counts as the weaker ones it includes (5 Oct):
      // "AI verified" is also "Retrieved" for "at least three works retrieved".
      const implied = schema.statuses?.find((o) => o.value === i.status)?.implies ?? [];
      for (const s2 of new Set([i.status, ...implied])) itemStatusCounts[s.id][s2] = (itemStatusCounts[s.id][s2] ?? 0) + 1;
    }
    itemFieldGaps[s.id] = Object.fromEntries(
      schema.fields.map((f) => [f.key, items.filter((i) => !(i[f.key] ?? '').trim()).length])
    );

    // Findings criteria are about one stage, not the whole project: "3
    // untriaged" on Critique must not count Continuity's. Keyed by stage so
    // every review stage's count is available at once.
    if (effectiveRenderer(s) === 'review') {
      findings[s.id] = { total: items.length, triaged: items.length - itemsMissingStatus[s.id] };
      const optional = !rowsRequired(s);
      const carried = carriedForwardUnmet(items, schema, optional);
      if (carried.length) {
        carriedForward[s.id] = carried;
        // The same rows, each with the note recorded on it: a stop shows it, a check reads it (12 Nov).
        carriedDetail[s.id] = carriedRows(items, schema, optional).map((i) => ({
          id: i.id, text: carriedText(i).slice(0, 600), note: (i.reason ?? '').trim().slice(0, 600),
          ...(i.severity ? { severity: i.severity } : {}), ...(i.status_source ? { source: i.status_source } : {}),
          ...(keptOpen(i) ? { keptOpen: true } : {}),
        }));
      }
      const later = deferredNotBlocking(items, schema, optional);
      if (later.length) deferred[s.id] = later;
      // 17 Nov: a source that still has to be read in full is research to do, not a
      // fault in the work. Listed as pending research; it holds nothing up.
      const research = items.filter((i) => isPendingResearch(i));
      const researchIds = new Set(research.map((i) => i.id));
      const decidable = research.length ? items.filter((i) => !researchIds.has(i.id)) : items;
      if (research.length) {
        pendingResearch[s.id] = openFindingRows(research, schema, 12);
        findings[s.id] = { total: decidable.length, triaged: findings[s.id].triaged };
      }
      const unmet = openUnmet(decidable, schema);
      if (unmet) openUnmetRows[s.id] = unmet;
      const rows = openFindingRows(decidable, schema);
      if (rows.length) openRows[s.id] = rows;
    }
  }

  // C1 (8 Oct): word ranges, limits and question counts the user asked for,
  // measured on the stages that produce what they describe.
  const measured: Record<string, Measurement[]> = {};
  const unverified: Record<string, Measurement[]> = {};
  for (const s of template.stages) {
    const content = bundles[s.id]?.versions.at(-1)?.content ?? '';
    const results = measureStageContent(project, template, s, content);
    if (results.length) measured[s.id] = results;
    const notCounted = unverifiedLimits(project, template, s, content);
    if (notCounted.length) unverified[s.id] = notCounted;
  }

  // Accepted corrections still not in the text they correct, and a change still offered (L-505).
  const corrections: Record<string, PendingCorrection[]> = {};
  const kept = keptOriginal({ brief: [project.objective, project.constraints], template, versions: (id) => bundles[id]?.versions ?? [], facts: project.facts ?? [] });
  for (const c of pendingCorrections(template, bundles, new Set(), kept)) (corrections[c.stageId] ??= []).push(c);
  const offered = proposedChange(events);
  const changeWaiting = offered
    ? { at: offered.at, stageIds: offered.affected.map((a) => a.stage_id).filter((id) => template.stages.some((s) => s.id === id)), now: offered.now ?? [] }
    : null;

  return {
    measured,
    ...(Object.keys(unverified).length ? { unverified } : {}),
    ...(Object.keys(corrections).length ? { pendingCorrections: corrections } : {}),
    ...(changeWaiting?.stageIds.length ? { changeWaiting } : {}),
    carriedForward,
    carriedRows: carriedDetail,
    deferred,
    openUnmet: openUnmetRows,
    openRows,
    ...(Object.keys(pendingResearch).length ? { pendingResearch } : {}),
    fields: {
      objective: project.objective,
      audience: project.audience,
      constraints: project.constraints,
    },
    itemCounts,
    itemsMissingStatus,
    itemsProposed,
    itemFieldGaps,
    itemStatusCounts,
    artifactNonEmpty,
    // Approval is an event, not a mode the long-form machine happens to be in.
    outlineApproved: approvedOutlineVersionId(events) !== null,
    notApplicable: notApplicableNow(events, bundles),
    declined: declinedNow(events, bundles, project),
    sections,
    findings,
    // An approval counts for the version it was given on (L-362): given on an earlier text, it is
    // left unmet until it is given again, so the stage reads Awaiting approval and Go asks for it.
    manualChecks: effectiveManualChecks(
      { manual_checks: project.manual_checks, manual_check_versions: project.manual_check_versions ?? {}, routine_decisions: project.routine_decisions ?? 'ask', facts: project.facts ?? [] } as Parameters<typeof effectiveManualChecks>[0],
      template,
      bundles
    ),
  };
}

/**
 * The requirements that govern: an accepted requirement fact replaces the
 * brief's figure of the same kind (11 Oct, production: the lunch invitation's
 * fact said "under 70 words", the objective still said "under 120", and the
 * 120 was what was measured). It replaces one about the same thing, or one
 * about the whole deliverable when the objective names the fact's subject as
 * what it asks for ("a lunch invitation … under 120 words"); then it measures
 * the whole deliverable, as the figure it replaces did. Facts are in the order
 * they were accepted, so a later one governs.
 *
 * A fact that says a limit does not apply ("there is no 500-word limit on the
 * complete package") removes it rather than adding one (17 Oct, Sean,
 * FIELDGUIDE: that clarification was read back as a 500-word limit and kept
 * the package blocked).
 */
export function governingRequirements(
  objective: string,
  brief: readonly MeasurableRequirement[],
  facts: readonly (readonly MeasurableRequirement[])[]
): MeasurableRequirement[] {
  let out = brief.filter((r) => !r.retires);
  for (const fromFact of facts) {
    for (const f of fromFact) {
      if (f.retires) {
        out = out.filter((r) => !(r.kind === f.kind && r.subject === f.subject && (f.max === undefined || r.max === undefined || r.max === f.max)));
        continue;
      }
      // A part the objective lists among several is that part, never the whole (L-319).
      const names = (subject: string) => Boolean(subject) && new RegExp(`\\b${subject}s?\\b`, 'i').test(objective) && !listedAmongParts(subject.split(/\s+/)[0], objective);
      // "newsletter" and "newsletter blurb" are one part.
      const sameSubject = (a: string, b: string) => a === b || (Boolean(a) && Boolean(b) && (a.includes(b) || b.includes(a)));
      const same = out.findIndex((r) => r.kind === f.kind && sameSubject(r.subject, f.subject) && Boolean(r.per) === Boolean(f.per));
      const whole = out.findIndex((r) => r.kind === f.kind && r.subject === '' && names(f.subject));
      if (same >= 0) out[same] = f;
      else if (whole >= 0) out[whole] = { ...f, id: out[whole].id, subject: '' };
      else out = [...out, f];
      // The user said whose limit it is: the same figure read as the whole deliverable's was this part's
      // (Sean, Cedar Street: "the 70-word limit applies only to the newsletter blurb").
      if (f.kind === 'words' && f.subject && f.max !== undefined && listedAmongParts(f.subject.split(/\s+/)[0], objective)) {
        out = out.filter((r) => !(r.kind === 'words' && r.subject === '' && !r.per && r.max === f.max));
      }
      // "…applies only to the SMS reminder": the same figure said before, in the brief or a requirement, wherever
      // it was read to belong, was this part's (28 Nov, production pass: "Keep it under 60 words" stayed whole).
      if (f.only && f.max !== undefined) {
        out = out.filter((r) => r === f || !(r.kind === f.kind && !r.per && r.max === f.max && !sameSubject(r.subject, f.subject)));
      }
    }
  }
  return out;
}

/**
 * The measurable requirements a stage answers for, measured on `content`
 * (C1). Used for the saved head, and by a repair before it saves (L-63).
 */
export function measureStageContent(
  project: Pick<Project, 'objective' | 'constraints'> & Partial<Pick<Project, 'output_format' | 'facts' | 'code_runs'>>,
  template: WorkflowTemplate,
  stage: StageDefinition,
  content: string
): Measurement[] {
  if (!content.trim()) return [];
  const evidence = measureEvidence(project, template, stage, content);
  return [
    ...stageRequirements(project, template, stage)
      .map(({ requirement, whole }) => measure(requirement, content, whole))
      .filter((m): m is Measurement => m !== null),
    ...(evidence ? [evidence] : []),
  ];
}

/** What it says when a limit could not be counted. */
export const NOT_COUNTED = 'not verified: PromptMaster could not find that part in the saved text, so it was not counted';

/**
 * The limits a stage answers for that code could not count on `content` (4
 * Nov): a named part with no heading of its own. Said as not verified, so a
 * model's estimate is never taken for a count.
 */
export function unverifiedLimits(
  project: Pick<Project, 'objective' | 'constraints'> & Partial<Pick<Project, 'output_format' | 'facts'>>,
  template: WorkflowTemplate,
  stage: StageDefinition,
  content: string
): Measurement[] {
  // A finishing stage may be a short note on the chapters: a part it doesn't hold isn't "not verified".
  if (!content.trim() || finishingStage(template)?.id === stage.id) return [];
  return stageRequirements(project, template, stage)
    .filter(({ requirement, whole }) => measure(requirement, content, whole) === null)
    .map(({ requirement }) => ({ id: `unverified.${requirement.id}`, label: `${requirementLabel(requirement)} — not verified`, satisfied: false, value: NOT_COUNTED }));
}

export type { MeasuredLine };

/** What code counted on `content` for `stage`, and what it could not (4 Nov): handed to every check of it. */
export function measuredLines(
  project: Pick<Project, 'objective' | 'constraints'> & Partial<Pick<Project, 'output_format' | 'facts' | 'code_runs'>>,
  template: WorkflowTemplate,
  stage: StageDefinition,
  content: string,
  prefix = ''
): MeasuredLine[] {
  const name = (label: string) => (prefix ? `${prefix} — ${label}` : label);
  return [
    ...measureStageContent(project, template, stage, content)
      .filter((m) => m.id !== 'measured.evidence')
      .map((m) => ({ label: name(m.label), value: m.value ?? '', met: m.satisfied })),
    ...unverifiedLimits(project, template, stage, content).map((m) => ({ label: name(m.label.replace(/ — not verified$/, '')), value: NOT_COUNTED, met: null })),
  ];
}

/**
 * Results called calculated or verified have something behind them (L-118,
 * 26 Oct): measured in code on a research project's written stages, so a
 * finished stage that fails it is open work and Go repairs it like a word
 * limit. Only research and inquiry work: elsewhere "verified" is as often the
 * story's word as a claim about the work.
 */
export function measureEvidence(
  project: Partial<Pick<Project, 'code_runs'>>,
  template: Pick<WorkflowTemplate, 'key' | 'inquiry'>,
  stage: Pick<StageDefinition, 'renderer'>,
  content: string
): Measurement | null {
  if ((template.key !== 'research' && !template.inquiry) || stage.renderer !== 'prose') return null;
  const claims = unsupportedClaims(content, { codeRuns: project.code_runs?.length ?? 0 });
  const label = 'Results called calculated or verified have the evidence';
  if (!claims.length) return { id: 'measured.evidence', label, satisfied: true, value: 'every such result backed' };
  const detail = describeUnsupported(claims);
  return { id: 'measured.evidence', label, satisfied: false, value: detail, detail };
}

/**
 * Limits on each chapter or section, counted on the text the project delivers. A stage's
 * own checks cover prose stages, and never chapters or a hedged figure, so without this
 * the objective check had nothing but its own reading (6 Nov, a book test: "Roughly
 * 600–800 words per chapter" came back not checked, at 690–787).
 */
/** The measurable requirements the brief and the recorded requirements set, wherever each applies. */
/** A statement that says which part a limit is for: "the 60-word limit applies only to the SMS reminder". */
const LIMIT_NAMES_PART = /\b\d[\d,]*[-\s](?:word|character|page|line|minute|slide)s?\b[^.;]*?\b(?:appl(?:y|ies)|is|are)\s+(?:only\s+)?(?:to|for)\b/i;

export function projectRequirements(
  project: Pick<Project, 'objective' | 'constraints'> & Partial<Pick<Project, 'output_format' | 'facts'>>
): MeasurableRequirement[] {
  const brief = [project.objective ?? '', project.constraints ?? '', project.output_format ?? ''];
  return governingRequirements(
    project.objective ?? '',
    parseRequirements(brief),
    currentFacts(project.facts)
      // A requirement the user recorded, or their answer to a question (L-319: Sean told Go which
      // draft the 70-word limit belonged to, as an answer, and the measuring code never read it), or a
      // fact that says which part a limit is for ("The 60-word limit applies only to the SMS reminder.",
      // typed as a fact: 28 Nov, production pass).
      .filter((f) => f.kind === 'requirement' || answerOf(f.statement) !== f.statement || LIMIT_NAMES_PART.test(f.statement))
      .map((f) => {
        const said = f.kind === 'requirement' ? f.statement : answerOf(f.statement);
        const only = /\bonly\b/i.test(said) && LIMIT_NAMES_PART.test(said);
        return parseRequirements([said], brief.join('\n')).map((r) => (only && r.subject ? { ...r, only: true } : r));
      })
  );
}

export function eachPartMeasurements(
  project: Pick<Project, 'objective' | 'constraints'> & Partial<Pick<Project, 'output_format' | 'facts'>>,
  content: string
): Measurement[] {
  if (!content.trim()) return [];
  return projectRequirements(project)
    .filter((r) => r.per)
    .map((r) => measure(r, content))
    .filter((m): m is Measurement => m !== null);
}

/** The measurable requirements a stage answers for, unmeasured. */
export function stageRequirements(
  project: Pick<Project, 'objective' | 'constraints'> & Partial<Pick<Project, 'output_format' | 'facts'>>,
  template: WorkflowTemplate,
  stage: StageDefinition
): { requirement: MeasurableRequirement; whole: boolean }[] {
  const requirements = projectRequirements(project);
  if (!requirements.length) return [];
  const brief = [project.objective ?? '', project.constraints ?? '', project.output_format ?? ''].join('\n');
  const parts = {
    listed: (subject: string) => listedAmongParts(subject.split(/\s+/)[0], brief) || listedAmongParts(subject, brief),
    writtenElsewhere: (subject: string) =>
      template.stages.some((s) => s.id !== stage.id && s.renderer === 'prose' && `${s.label} ${s.entry_prompt_hint ?? ''}`.toLowerCase().includes(subject)),
  };
  if (finishingStage(template)?.id === stage.id) return requirementsForStage(stage, stage.id, requirements, true, parts);
  return requirementsForStage(stage, deliverableStage(template)?.id, requirements, false, parts);
}

/**
 * The required prose stage after the chapters, where they are finished into one
 * text (9 Nov, production: "Sponsor update email (no more than 200 words)" was
 * counted on no stage of a package whose last stage held the email, and the
 * check's model counted it by hand). Undefined when chapters are not the deliverable.
 */
function finishingStage(template: WorkflowTemplate): StageDefinition | undefined {
  if (deliverableStage(template)?.renderer !== 'long_form') return undefined;
  const lastLongForm = template.stages.map((s) => s.renderer).lastIndexOf('long_form');
  return template.stages.slice(lastLongForm + 1).reverse().find((s) => s.required && s.renderer === 'prose');
}
