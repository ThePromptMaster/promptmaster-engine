import { checkRecord } from './check-record';
import { holdsTheWork } from './deliverable';
import { factsForRequest } from './facts';
import { referencePayload } from './references';
import { sourcesForRequest, withoutSourcesList } from './sources';
import { contextForRequest } from '@/lib/data/context-for-request';
import { materialWithInherited } from '@/lib/folders/inheritance';
/**
 * The requests a stage's draft and evaluation send, and what is stored from
 * their responses. Pure.
 *
 * Extracted from the drafting and evaluation hooks so Go mode (B4) performs
 * `draft_stage` and `evaluate_stage` with exactly the calls the buttons make:
 * a stage the agent drafts must be indistinguishable from one the user drafted,
 * or the version history would record two kinds of "AI draft".
 */

import { modeForStage } from './stage-mode';
import { hintWithImages } from '@/lib/data/images';
import { buildStageDigest, type StageArtifactBundle } from '@/lib/workflow/digest';
import {
  itemSchemaFor,
  rendererHoldsItems,
  serializeItems,
  type StageItem,
} from '@/lib/workflow/stage-artifact';
import { webAccessOf } from '@/lib/workflow/web-found';
import { measuredLines, type MeasuredLine } from '@/lib/workflow/context';
import { countWords } from '@/lib/workflow/measurable';
import type { AuditFinding } from '@/types';
import type { StageDefinition, WorkflowEvent, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import type { NewEvaluation } from '@/lib/supabase/versions';
import { runsForRequest, type RunRecord } from '@/lib/data/runs-for-request';
import { ADD_IMAGES_LABEL, ATTACH_DATA_LABEL } from '@/lib/workflow/stage-controls';
import { withoutRunRemovals } from '@/lib/workflow/run-denials';
import { attachCitedRuns } from '@/lib/workflow/run-result';
import type { Project } from '@/types/project';
import type {
  EvaluateStageArtifactRequest,
  EvaluateStageArtifactResponse,
  GenerateStageArtifactRequest,
  GenerateStageArtifactResponse,
  OutlineSection,
  PMInput,
} from '@/types';

/**
 * The project's setup fields as the PMInput every backend call expects.
 *
 * One assembly for every call: applying a recommendation and evaluating an
 * artifact must present the model with the same objective, audience and
 * constraints, or the correction is written against a different brief than
 * the one it was judged against.
 *
 * `citing` is the text being worked on: past 40 sources, the ones it cites are
 * sent first, so a revision keeps its citations (31 Oct).
 *
 * `focus` is what this call is about — a stage's name and instruction. A project's
 * material longer than one request carries is sent as its opening and the
 * passages that match the focus, the objective and the text being worked on
 * (15 Nov: a 417,000-character manuscript; `context-for-request.ts`).
 */
/**
 * Buttons every stage page offers, by their English labels (L-510). The client's Aster Queue: a check flagged "Attach a
 * data file" as an instruction to a step that does not exist, and the writer then refused to name the button the user
 * needed, round after round.
 */
export const PAGE_CONTROLS = [`${ATTACH_DATA_LABEL} (in the Data panel: gives the code a file to read)`, `${ADD_IMAGES_LABEL} (in the Data panel)`] as const;

export function inputsFrom(project: Project, citing = '', focus: { user?: string; step?: string } = {}): PMInput {
  return {
    objective: project.objective,
    audience: project.audience,
    constraints: project.constraints,
    output_format: project.output_format,
    // The documents of the project's folders follow its own material, under the same budget (Sean, 23 Nov).
    context: contextForRequest(materialWithInherited(project.context ?? '', project.inherited), {
      primary: [project.objective, project.title, focus.user ?? ''].join('\n'),
      secondary: [focus.step ?? '', citing.slice(0, 6_000)].join('\n'),
    }).context,
    ...(project.sample_output?.trim() ? { sample_output: project.sample_output } : {}),
    ...(project.third_party?.length ? { third_party: project.third_party } : {}),
    facts: factsForRequest(project.facts, project.inherited),
    ...(project.sources?.some((s) => !s.retired_at) ? { sources: sourcesForRequest(project.sources, citing) } : {}),
    ...(project.applied_instructions?.length
      ? { user_instructions: project.applied_instructions.map(({ stage, version, instruction }) => ({ stage, version, instruction })) }
      : {}),
    ...(project.removed_text?.length
      ? { removed_text: project.removed_text.map(({ stage, sentence, version }) => ({ stage: version ? `${stage} v${version}` : stage, sentence })) }
      : {}),
    ...(project.approvals?.length ? { approvals: project.approvals } : {}),
    ...(project.decisions_pending?.length ? { decisions_pending: project.decisions_pending } : {}),
    ...(project.left_as_is?.length ? { left_as_is: project.left_as_is } : {}),
    // The user's other projects this one draws on (client, 21 Oct, email 5).
    ...(project.references?.some((r) => !r.deleted) ? { references: referencePayload(project.references) } : {}),
    // What code Go ran, so no writer or check says nothing ran (L-508).
    ...(project.runs?.length ? { runs: runsForRequest(project.runs) } : {}),
    // The page's own buttons, so "Attach a data file" is never read as an invented step (L-510).
    page_controls: [...PAGE_CONTROLS],
    mode: project.mode,
    custom_name: project.custom_name,
    custom_preamble: project.custom_preamble,
    custom_tone: project.custom_tone,
    session_facts: project.session_facts,
    critique_intensity: project.critique_intensity ?? 'standard',
    critique_tone: project.critique_tone ?? 'neutral',
    language: project.language ?? 'en',
  };
}

/**
 * What a request about one stage is given: the project's inputs, worked in the
 * mode that stage is worked in (26 Nov). The chat, the stage tools and Go's
 * moves on a stage all think the way its draft was written; a request about
 * the whole project keeps `inputsFrom`.
 */
export function inputsForStage(
  project: Project,
  stage: Pick<StageDefinition, 'recommended_modes'> | null | undefined,
  citing = '',
  focus: { user?: string; step?: string } = {}
): PMInput {
  return { ...inputsFrom(project, citing, focus), mode: modeForStage(project, stage) };
}

export function generationRequest(
  project: Project,
  template: WorkflowTemplate,
  state: WorkflowState,
  bundles: Record<string, StageArtifactBundle>,
  target: StageDefinition,
  existingContent: string,
  instruction = ''
): GenerateStageArtifactRequest {
  const schema = itemSchemaFor(target);
  return {
    // Only the stage that holds an approval says it is pending (6 Dec, L-451).
    inputs: { ...inputsForStage(project, target, existingContent, { user: instruction, step: [target.label, target.entry_prompt_hint ?? ''].join('\n') }), writing_stage: target.label },
    // Every stage may search the web first, while the switch is on (22 Oct).
    web_access: webAccessOf(project),
    stage: {
      id: target.id,
      label: target.label,
      renderer: target.renderer,
      // A prose stage can place the project's images; a table cannot.
      entry_prompt_hint: target.renderer === 'prose'
        ? hintWithImages(target.entry_prompt_hint, project.data_files)
        : (target.entry_prompt_hint ?? ''),
      artifact_kind: target.expected_artifacts[0]?.kind ?? '',
    },
    digest: {
      ...buildStageDigest(template, state, project, bundles, target.id),
      ...(holdsTheWork(template, bundles, target.id) ? { manuscript_is_earlier: true } : {}),
    },
    item_schema: rendererHoldsItems(target.renderer)
      ? {
          item_label: schema.itemLabel,
          fields: schema.fields.filter((f) => !f.userOnly).map((f) => ({ key: f.key, label: f.label, hint: f.hint, max_chars: f.max ?? null })),
          min_items: schema.minItems,
          max_items: schema.maxItems,
          // Who may set which status (1 Oct, items 3, 12, 18): the server
          // keeps a model's status only where this says it may.
          statuses: (schema.statuses ?? []).filter((s) => !s.legacy).map((s) => ({
            value: s.value, label: s.label, requires_reason: Boolean(s.requiresReason),
            model_may_set: Boolean(s.modelMaySet), model_may_propose: Boolean(s.modelMayPropose), model_default: Boolean(s.modelDefault),
            // What each status certifies, so the draft describes what was done in the same terms.
            ...(s.explain && !s.legacy ? { explain: s.explain } : {}),
          })),
        }
      : null,
    existing_content: existingContent,
    ...(instruction.trim() ? { instruction: instruction.trim() } : {}),
    // A check table is told what code counted on the written work it checks (4 Nov).
    ...(target.renderer === 'review' ? withMeasured(checkedCounts(project, template, bundles, target)) : {}),
    model: project.model,
  };
}

const withMeasured = (lines: MeasuredLine[]) => (lines.length ? { measured: lines } : {});

/** "about 470–490 words", "No word count was run", "a hand estimate by section": a count by eye. */
const HAND_COUNT = /\b(?:about|roughly|approximately|around|an? estimated?|estimated?|~)\s*[\d,]+(?:\s*[–-]\s*[\d,]+)?\s*words\b|\bno word count was run\b|\bhand (?:count|estimate)\b|\bby (?:hand|my count)\b/i;

/**
 * A check's findings, less any that only estimate a length code has counted
 * (4 Nov, Sean: "The manual check estimated roughly 480 words and declared the
 * memo under 500 without counting"). The count is on the checklist, measured;
 * an estimate beside it can only disagree with it.
 */
export function withoutHandCounts(response: EvaluateStageArtifactResponse, lines: readonly MeasuredLine[]): EvaluateStageArtifactResponse {
  const counted = lines.some((l) => (l.met !== null || l.info) && /\bwords\b/.test(`${l.label} ${l.value}`));
  const findings = response.evaluation.findings;
  if (!counted || !findings?.length) return response;
  const kept = findings.filter((f) => !HAND_COUNT.test(`${f.summary ?? ''} ${f.suggested_change ?? ''}`));
  return kept.length === findings.length ? response : { ...response, evaluation: { ...response.evaluation, findings: kept } };
}

/**
 * What code counted on the written stages before a check stage, by stage (4
 * Nov, Sean: the check row said "Estimated length is about 470–490 words… No
 * word count was run", beside a memo code had measured).
 */
export function checkedCounts(
  project: Project,
  template: WorkflowTemplate,
  bundles: Record<string, StageArtifactBundle>,
  check: StageDefinition
): MeasuredLine[] {
  const at = template.stages.findIndex((s) => s.id === check.id);
  return template.stages
    .slice(0, Math.max(0, at))
    .filter((s) => s.renderer === 'prose')
    .flatMap((s) => {
      const content = bundles[s.id]?.versions.at(-1)?.content ?? '';
      const lines = measuredLines(project, template, s, content, s.label);
      // 12 Nov: a limit is attached to the stage that names its subject, or to
      // the deliverable, and a check often reads a draft that is neither. With
      // no count to go on it estimated one "by hand reading only", and asked
      // the memo to state its word count. Every text a check reads is counted.
      if (!content.trim() || lines.some((l) => l.met !== null && /\bwords\b/.test(`${l.label} ${l.value}`))) return lines;
      return [...lines, { label: `${s.label} — length`, value: `${countWords(content).toLocaleString('en-US')} words`, met: null, info: true }];
    })
    .slice(0, 24);
}

/**
 * What a draft response stores as version content; '' when it came back
 * unusable. A table that may be empty (Final review's open items: nothing
 * open is the good outcome) stores an empty table rather than reading as
 * "the draft came back empty" (end-to-end pass, 2026-09-29).
 */
/**
 * A row field cut to the schema's limit, at a word where one is near.
 *
 * The model is told each limit but does not always keep to it, and a table
 * with any field over its limit cannot be saved at all (5 Oct, production: a
 * work 242 of 240 characters kept the whole Literature table unsaveable).
 */
export function withinLimits(items: readonly StageItem[], target: StageDefinition): StageItem[] {
  const fields = itemSchemaFor(target).fields.filter((f) => f.max);
  return items.map((item) => {
    const row = { ...item };
    for (const f of fields) {
      const value = row[f.key];
      if (typeof value !== 'string' || value.length <= f.max!) continue;
      const cut = value.slice(0, f.max! - 1);
      const space = cut.lastIndexOf(' ');
      row[f.key] = `${space > f.max! * 0.8 ? cut.slice(0, space) : cut}…`;
    }
    return row;
  });
}

export function generationContent(
  target: StageDefinition,
  response: GenerateStageArtifactResponse,
  /** The runs on record: a row citing one takes it as its execution (L-508). */
  runs?: readonly RunRecord[]
): string {
  // The model's own Sources list is dropped: PromptMaster lists what a text
  // cites beneath it (31 Oct, Sean: a 40-row table, more than once).
  if (!rendererHoldsItems(target.renderer)) return response.content.trim() ? withoutSourcesList(response.content) : '';
  if (response.items.length === 0) return itemSchemaFor(target).minItems === 0 ? serializeItems([]) : '';
  const content = serializeItems(attachCitedRuns(withinLimits(response.items as unknown as StageItem[], target), itemSchemaFor(target), runs));
  return content.trim() ? content : '';
}

export function evaluationRequest(
  project: Project,
  template: WorkflowTemplate,
  state: WorkflowState,
  bundles: Record<string, StageArtifactBundle>,
  stage: StageDefinition,
  content: string,
  approvedOutline: OutlineSection[],
  /** The event log, for the record the check is sent (L-505); none, and the check reads the text alone. */
  events?: readonly WorkflowEvent[]
): EvaluateStageArtifactRequest {
  const history = events ? checkRecord(template, bundles, events, stage.id, content) : [];
  return {
    inputs: inputsFrom(project, content, { step: [stage.label, stage.entry_prompt_hint ?? ''].join('\n') }),
    stage: {
      id: stage.id,
      label: stage.label,
      renderer: stage.renderer,
      entry_prompt_hint: stage.entry_prompt_hint ?? '',
      artifact_kind: stage.expected_artifacts[0]?.kind ?? '',
      // The bar the artifact was written to. The engine still opens gates with
      // pure predicates; this only tells the judge what acceptable was
      // supposed to mean.
      exit_criteria: stage.exit_criteria.map((c) => ({ id: c.id, label: c.label, blocking: Boolean(c.blocking), manual: c.check === 'manual' })),
    },
    content,
    digest: buildStageDigest(template, state, project, bundles, stage.id),
    approved_outline: approvedOutline,
    // What code counted on this text: a check never estimates it (4 Nov).
    ...withMeasured(stage.renderer === 'review' ? checkedCounts(project, template, bundles, stage) : measuredLines(project, template, stage, content)),
    ...(history.length ? { history } : {}),
    model: project.model,
  };
}

export function evaluationRecord(
  response: EvaluateStageArtifactResponse,
  fallbackModel: string,
  source: NewEvaluation['source'] = 'manual',
  /** Findings code found (figures with no source, 4 Oct), recorded beside the model's. */
  checked: AuditFinding[] = [],
  /** The runs on record: a model finding that would delete or doubt one is not kept (L-508). */
  runs?: readonly RunRecord[]
): NewEvaluation {
  const { evaluation } = response;
  return {
    alignment_score: evaluation.alignment.score,
    alignment_explanation: evaluation.alignment.explanation,
    drift_score: evaluation.drift.score,
    drift_explanation: evaluation.drift.explanation,
    clarity_score: evaluation.clarity.score,
    clarity_explanation: evaluation.clarity.explanation,
    completeness_status: evaluation.completeness?.status ?? null,
    completeness_reason: evaluation.completeness?.reason ?? null,
    interpretation: evaluation.interpretation ?? null,
    findings: [...withoutRunRemovals(evaluation.findings ?? [], runs), ...checked],
    further_pass_needed: evaluation.further_pass_needed ?? null,
    further_pass_reason: evaluation.further_pass_reason || null,
    evaluator_model: response.model_used || fallbackModel,
    source,
  };
}
