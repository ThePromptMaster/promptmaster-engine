/**
 * Carrying out one move (B4). The only impure module in lib/agent.
 *
 * One performer per registry entry (actions.ts), each returning what actually
 * happened — the label is derived from that (labels.ts), never read off a
 * model response. Every write goes through the same modules the buttons use,
 * so a Go-mode draft is a version like any other, and a Go-mode stage move is
 * a workflow event the database checks like any other.
 */

import { runDenialFindings, runDenials } from '@/lib/workflow/run-denials';
import { reproducedClaimFindings } from '@/lib/workflow/reproduced-claims';
import type { RunRecord } from '@/lib/data/runs-for-request';
import { attributedRationale } from './step-reason';
import { mismatchOutstanding } from '@/lib/folders/holds';
import { assessPaste } from '@/lib/workflow/assess-run';
import { withRecordedDecision } from '@/lib/workflow/decision-status';
import { assessKey, claimAssess, releaseAssess, reportAssess, whenAssessFree } from '@/lib/workflow/assess-lock';
import { GO_DOES_UNDER_HANDLE, onlyGoWorkLeft } from './other-work';
import { keepFound, webAccessOf, webLine, withWebLine, type WebUse } from '@/lib/workflow/web-found';
import { api } from '@/lib/api/client';
import { saveSources } from '@/lib/supabase/sources';
import { awaitSectionJobs, type WaitResult } from '@/lib/jobs/await';
import { cutSections } from '@/lib/jobs/continuation';
import { enqueueContinueJobs, enqueueDraftJobs, enqueueRevisionJobs, pendingJobs, writtenSections, type SectionTarget } from '@/lib/jobs/sections';
import { changeTerms, repairWaitMs, sectionExcerpt, sectionsWithOldValues } from './repair-targets';
import { applyCorrections } from '@/lib/workflow/pending-corrections';
import { citesEarlierVersion, findingsQuoteChange, stageNames, reopenedByBriefChange, upstreamChanges } from './recheck-first';
import { copiesTheManuscript, loneManuscript } from './manuscript-fixes';
import { ownerOfAll, redoesStage, unmetElsewhere } from './unmet-owner';
import { changeWindow } from '@/lib/data/context-for-request';
import { listProjectJobs } from '@/lib/supabase/jobs';
import { jobsSpent } from '@/lib/supabase/project-cost';
import { addStepCost } from '@/lib/supabase/model-usage';
import { MAX_OBJECTIVE_FIXES, objectiveFixes } from './objective-fixes';
import { generateOutlineDraft } from '@/lib/outline/actions';
import { countNamedSections, parseOutlineDocument, coerceOutlineDocument, mergeRegeneratedOutline } from '@/lib/outline/model';
import { approvedOutlineVersionId, carryOutlineApproval, commitOutlineVersion } from '@/lib/supabase/outline';
import { materialiseOutlineInto } from '@/lib/outline/actions';
import { appendWorkflowEvent, listWorkflowEvents } from '@/lib/supabase/workflow';
import { getArtifact, listEvaluations } from '@/lib/supabase/versions';
import { listRecentRunOutputs } from '@/lib/supabase/agent';
import { eachPartMeasurements, manuscriptArtifactFor, manuscriptSourceFor, measureStageContent, measuredLines, projectRequirements, stageRequirements, reviewedStage } from '@/lib/workflow/context';
import { COUNTING_RULE, countWords, isPart, measure, replaceSection, sectionFor, type MeasurableRequirement, describeLengthTarget, wholeLengthTarget } from '@/lib/workflow/measurable';
import { askedOfStage, describeLines, instructionSetsValue, isChangeNote, keepUnasked, structureDropped } from '@/lib/workflow/preservation';
import { notRemovedByUser } from '@/lib/workflow/removed-text';
import { addedClaims, noInventedDetails, suppliedText } from '@/lib/workflow/fact-boundary';
import { isDone } from '@/lib/workflow/types';
import { approvalsLeftBehind, approvalsOnEarlierVersion, type ApprovalOnEarlierVersion } from '@/lib/workflow/approvals';
import { applyEdits, integrityLoss, PATCH_FROM_CHARS } from '@/lib/workflow/integrity';
import { reservedApprovalAsked } from '@/lib/workflow/left-to-go-approvals';
import { decisionClaimFindings, pendingOn } from '@/lib/workflow/decision-claims';
import { approvalClaimFindings } from '@/lib/workflow/approval-claims';
import { deliverableDocument, manuscriptNaming, reviewCurrency, versionsHolding, type DeliverableDocument, type ReviewCurrency } from '@/lib/workflow/deliverable';
import { appliedFindingsVersion, carryUserFields, findingsInstruction, reviseWithFindings } from '@/lib/workflow/apply-findings';
import { findInstructionConflicts, recordConflictChoice } from '@/lib/workflow/conflict-trail';
import { approverOf, choiceLabels, gist, isUnconfirmedApproval, type InstructionConflict } from '@/lib/workflow/instruction-conflicts';
import { keepWithoutAsking, routinePrecedenceNote, type KeptConflicts } from '@/lib/workflow/routine-conflicts';
import { defaultOutlineForm, deriveOutlineItems, sectionRecords } from '@/lib/workflow/derived-outline';
import { carriedText, confirmableProposals, effectiveRenderer, itemSchemaFor, parseItems, proposableStatuses, rendererHoldsItems, serializeItems, type StageItem, type StageItemSchema } from '@/lib/workflow/stage-artifact';
import { markSettled } from '@/lib/workflow/settled-rows';
import { enoughWorksFound, lookupQueries, recordLine, rowsFromSearch } from '@/lib/workflow/lookup';
import { lookupAndVerify } from '@/lib/workflow/verify';
import { figuresFromOutput, readStageFigures, withRunFigures, type StageFigures } from '@/lib/workflow/figures';
import { applyRunBlocked, applyRunResult } from '@/lib/workflow/run-result';
import { inputsChanged, stageInputs } from '@/lib/workflow/stage-inputs';
import { applyTriage, decidedWords, isTriageTable, recordedDecisions, splitUntriaged } from '@/lib/workflow/triage';
import { findingsAllDecided, restatesTriage } from '@/lib/workflow/triage-approval';
import { modeForStage } from '@/lib/workflow/stage-mode';
import { performOutreach, recheckOutreach, type OutreachActionKey } from '@/lib/agent/perform-outreach';
import { outreachExcerpt } from '@/lib/outreach/go-work';
import { restoreDecided } from '@/lib/workflow/commit-check';
import { checkVerdict as sharedCheckVerdict } from '@/lib/workflow/check-verdict';
import { proposeTargets } from '@/lib/workflow/proposals';
import { proposeStatuses } from '@/lib/workflow/propose';
import type { StageArtifactBundle } from '@/lib/workflow/digest';
import { buildStageDigest, dataFileBriefs, formatManuscript, summariseStageContent } from '@/lib/workflow/digest';
import { parseAssessment, scaleForRequest, scaleFromSpec, serializeAssessment } from '@/lib/workflow/assess';
import { stageContentForSummary, stageEvidence } from '@/lib/workflow/evidence';
import { blocksCompletion, deliverableStage, describeOutstanding, evaluateStage, outstandingWork, projectState, remainingStages, reopenedStages, type OutstandingItem } from '@/lib/workflow/engine';
import { reviewerHold } from '@/lib/workflow/reviewer-hold';
import { describeBasis, executableNext, openWithNextLine, pausedLine, stillMet, type ObjectiveAssessment, type ObjectiveBasis } from '@/lib/workflow/objective';
import { addedByRun, designAddedStage, mayAddStages, MAX_ADDED_PER_RUN, startsNow, type AddedStage } from '@/lib/workflow/added-stages';
import { creditStop, OUT_OF_CREDITS } from './credit-stop';
import { delegationSentences } from './delegation';
import { touchesObjective } from './stop-audit';
import { createTask, listTasks } from '@/lib/supabase/tasks';
import { retireMovedPastTasks } from './retire-tasks';
import { changeBetween, checkBorn, hasSameTask, stageHeads, taskKey, taskWords } from '@/lib/workflow/task-reconcile';
import { describeWorkingText, strayWorkingText, WorkingTextInSave } from '@/lib/workflow/working-text';
import { ApprovedWhileWorking, approvedMeanwhile } from './approved-meanwhile';
import { arithmeticSlips } from '@/lib/workflow/arithmetic';
import { attachedDocuments, currentFacts, supersededFactValues } from '@/lib/workflow/facts';
import { acceptedRowsBefore, checkedVersion, type DeliverableCheckRecord, describeCheck, issuesFrom, lengthRows, markWrittenBefore, MAX_CHECK_ROUNDS, noAccessClaim, noteQuotesNotInText, outcomeTablesBefore, roundsUsed } from './deliverable-check';
import { InputMissing, ManuscriptMissing, checkedStageFor, withCurrentLongForm, withFreshManuscript } from '@/lib/workflow/fresh-manuscript';
import { useProjectStore } from '@/stores/project-store';
import { describeValue, leftoverMentions, leftoverValues, namedLeftovers, type SupersededValue } from '@/lib/workflow/fact-values';
import { revertsUserVersion, USER_CHOSEN_OPERATIONS } from '@/lib/workflow/fact-reconcile';
import { hasIdChanges, idChangeDefault, idChangeQuestion, idChanges, idRule, removedByUser, withIdFormsKept } from '@/lib/workflow/id-changes';
import { recordFacts, recordPolicyFacts } from '@/lib/supabase/facts';
import { chosenFrom, delegatedFact, delegatedQuestion, DELEGATED_RULE, isDelegatedWhy } from '@/lib/workflow/answers';
import { checkGoal } from './code-check';
import { unmetHumanRequirements } from '@/lib/workflow/human-requirements';
import { approverFindings, approverSources } from '@/lib/workflow/approver-support';
import { claimsInstruction, claimsStillIn, dependentClaimsFor } from '@/lib/workflow/dependent-claims';
import { dutiesNobodyGave, writtenClaimFindings } from '@/lib/workflow/claim-support';
import { doneStillOpen, usersOwnFacts } from '@/lib/workflow/done-still-open';
import { refreshVersionRefs, versionConflicts, versionRefFindings } from '@/lib/workflow/version-refs';
import { citedQuoteConflicts, citedQuoteFindings, fixCitedQuotes } from '@/lib/workflow/cited-quotes';
import { isSuperseded, markSuperseded, replacedValues, findingsToRecheck } from '@/lib/workflow/superseded-rows';
import { refreshStatusWords } from '@/lib/workflow/status-words';
import { approvedCopiesFor, approvedSources } from '@/lib/workflow/approved-copy';
import { figureFindings, figureSources } from '@/lib/workflow/figure-support';
import { asIteration } from '@/lib/workflow/legacy';
import { headingOutline, joinParts, needsParts, partInstruction, partThatReads, splitIntoParts } from '@/lib/workflow/long-prose';
import {
  evaluationRecord,
  evaluationRequest, withoutHandCounts,
  generationContent,
  generationRequest,
  inputsFrom,
} from '@/lib/workflow/stage-requests';
import type { ExitCriterion, StageContext, StageDefinition, StageEvaluation, WorkflowEvent, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import { roundClose, type RoundClose } from '@/lib/agent/round-close';
import { knownVersions, referencedVersions } from '@/lib/agent/version-history';
import { checkRecord, claimRecord, withHead } from '@/lib/workflow/check-record';
import { isFailedEvaluation } from '@/lib/workflow/evaluation-failure';
import { approvedComparisons, comparisonLine } from '@/lib/agent/approved-sections';
import type { NewEvaluation, NewVersion } from '@/lib/supabase/versions';
import type { AgentRun, AgentStep, BlockKind, ExecutionLabel } from '@/types/agent';
import type { OutlineSection } from '@/types';
import type { Evaluation, Project } from '@/types/project';
import { actionFor, AWAIT_SECTIONS_STEP, INTERPRET_STEP, LEFT_TO_GO_STEP } from './actions';
import type { AgentStateDigest } from './digest';
import type { StageFacts } from './facts';
import { approvalsAskedFor, askableApprovals, carriedRowsOf, listOpenRows, openRowsElsewhere, openRowsOf, type NeedsUser, type OpenRow, type QuestionAsk } from './needs';
import { askedIds, choiceEffects, namedRows, type NamedRow, type RowDecision } from './left-to-go';
import { rowsQuotingSame } from './same-wording';
import { addressedRows, carriedOutReason, describeAddressed, type AddressedRow } from './addressed-rows';
import { deriveExecutionLabel } from './labels';
import { returnInstruction } from './return-work';
import { stageMoveActor } from './policy';
import { describeVersionChange, versionChange } from '@/lib/workflow/version-change';
import { splitUserNote, userNoteLine } from '@/lib/workflow/user-note';
import { onlyRemoves } from '@/lib/workflow/only-removes';
import { governingText, headContents } from '@/lib/jobs/governing';

/** How often a section wait reloads the project while sections are being written. */
const SECTION_REFRESH_MS = 20_000;

export interface PerformContext {
  project: Project;
  template: WorkflowTemplate;
  state: WorkflowState;
  stage: StageDefinition;
  bundles: Record<string, StageArtifactBundle>;
  context: StageContext;
  approvedOutline: OutlineSection[];
  run: AgentRun;
  step: AgentStep;
  digest: AgentStateDigest;
  /** The user pressed Approve on this move (Guided / Checkpoint). */
  approvedByUser: boolean;
  /** For a follow-up interpretation: the run it reads. */
  interpret?: { sandboxRunId: string; code: string; stdout: string; stderr: string; exitCode: number | null };
  deliverableDone: boolean;
  /** What the stage holds, read fresh (B1). */
  facts?: StageFacts;
  latestEvaluation?: Evaluation | null;
  /**
   * The user's answer to "which takes priority?", when this run asked it on
   * this stage and no revision has been made since. The revision then goes
   * ahead, carrying the answer, instead of asking again.
   */
  conflictAnswer?: string;
  /** That answer is the default Go took under "handle them for me", not the user's: the guards still apply to it. */
  conflictAnswerRoutine?: boolean;
  /** A Derive/Prove result on this stage not yet saved (C4): a revision applies it. */
  derived?: { label: string; output: string };
  /** Re-read the project after a write that the store did not make itself. */
  refresh?: () => unknown;
  /** Live progress for a long step ("2 of 5 sections written"). */
  onProgress?: (text: string) => void;
  appendStageVersion?: (stageId: string, name: string, version: NewVersion, evaluation?: undefined, options?: { keepRecommendations?: readonly string[]; writtenFor?: string; keepLaterStages?: boolean }) => Promise<unknown>;
  /** The project's approvals as the page holds them now, read again just before Go saves a version (L-465). */
  approvalsNow?: () => Partial<Pick<Project, 'manual_checks' | 'manual_check_versions'>>;
  /**
   * The approvals as Go read them when it chose this step (L-489, a client's Larch: the approval of Final v2 landed
   * 0.8 s before Apply began, so "approved since the step began" missed it and v3 was saved over it).
   */
  approvalsPlanned?: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions'>>;
  recordStageEvaluation?: (stageId: string, versionId: string, evaluation: NewEvaluation) => Promise<Evaluation>;
  setStageSummary?: (stageId: string, summary: string) => Promise<void>;
  setStageFigures?: (stageId: string, figures: StageFigures) => Promise<void>;
  /** Re-read the event log (and move the cursor) after a stage event. */
  afterStageEvent: () => Promise<void>;
  /** The project's events, read fresh: what earlier runs did counts too. */
  loadEvents?: () => Promise<readonly WorkflowEvent[]>;
  /** Tick an approval the routine-decision policy committed; the event is written first, by the performer. */
  /** `versionId`: the version it was checked against, recorded as the one approved (L-117). */
  commitCriterion?: (stageId: string, criterionId: string, versionId?: string) => Promise<void>;
  /** Untick approvals: the reserved ones of a stage Go goes back to (Q2e). */
  reopenApprovals?: (criterionIds: string[]) => Promise<void>;
  signal: AbortSignal;
}

export interface StepOutcome {
  /** `interrupted`: the step could not finish here (a wait ran out); the work goes on in the background. */
  status: 'succeeded' | 'failed' | 'blocked' | 'interrupted';
  label: ExecutionLabel | null;
  output: string;
  blockKind?: BlockKind | null;
  toolsUsed: string[];
  changes: AgentStep['changes'];
  params?: Record<string, unknown>;
  /** run_computation ran code: interpret it next, without asking the planner. */
  followUp?: { sandboxRunId: string; code: string; stdout: string; stderr: string; exitCode: number | null };
  /** End the run after this step. */
  stop?: { status: 'completed' | 'awaiting_decision' | 'blocked'; reason: string };
  /** What the run needs from the user now (B4): the card with its one button. */
  needs?: NeedsUser;
  /** The step changed nothing and repeated a stop already made: it is not counted against the window. */
  free?: boolean;
  /**
   * A blocked step whose blocker is recorded where it applies (a run's row):
   * the item is set aside and the run continues with other work (Q1b).
   */
  setAside?: string;
}

const MAX_OUTPUT = 6_000;
/** WriteCodeRequest.goal's cap in routers/agent.py. The goal can come from the model, so it is clipped rather than trusted. */
const MAX_GOAL = 2_000;
/**
 * WebSearchRequest.purpose's cap. The purpose is the planner's reason, which
 * can run long: a 700-character one was refused before it reached the model
 * and cost the run a step (Sean, 23 Oct).
 */
const MAX_PURPOSE = 600;

function clip(text: string): string {
  return text.length > MAX_OUTPUT ? text.slice(0, MAX_OUTPUT) + '\n[… trimmed …]' : text;
}

function done(actionKey: string, partial: Omit<StepOutcome, 'label'> & { sandboxLabel?: ExecutionLabel | null; interpretedRunId?: string | null }): StepOutcome {
  const { sandboxLabel, interpretedRunId, ...rest } = partial;
  // A failed step that saved nothing wrote no draft (13 Oct, Sean: "Draft
  // written" sat beside "the current version was kept").
  const c = (rest.changes ?? {}) as { version_ids?: unknown; sections_written?: unknown };
  const savedAny = (Array.isArray(c.version_ids) && c.version_ids.length > 0) || (Array.isArray(c.sections_written) && c.sections_written.length > 0);
  return {
    ...rest,
    label: rest.status === 'failed' && !savedAny && !sandboxLabel ? null : deriveExecutionLabel(actionKey, { blocked: rest.status === 'blocked', sandboxLabel, interpretedRunId }),
  };
}

/**
 * Go's progress while it waits for sections, and the page's refresh as they land (at most every
 * 20 s). Counted over this pass's sections only (27 Nov pass): a rewrite's sections were already
 * complete, so the whole outline's count read "3 of 3 sections written" before any was rewritten,
 * and the page was refreshed once at the start and not again until the end.
 */
export function sectionWaitProgress(
  of: number,
  report: (line: string) => void,
  refresh: () => void,
  now: () => number = Date.now,
): (state: { written: readonly string[] }) => void {
  let shown = 0;
  let refreshedAt = -Infinity;
  return (s) => {
    const written = s.written.length;
    report(`${written} of ${of} section${of === 1 ? '' : 's'} written`);
    if (written > shown && now() - refreshedAt >= SECTION_REFRESH_MS) {
      shown = written;
      refreshedAt = now();
      refresh();
    }
  };
}

/** Wait for the sections a step queued, and say what happened to each. */
async function waitForSections(
  ctx: PerformContext,
  key: string,
  ids: string[],
  verb: string,
  /** Another stage's manuscript (a repair, L-64); the current stage's otherwise. */
  manuscript?: { artifactId: string; outline: readonly OutlineSection[] },
  /** How long to wait (a repair waits longer for more sections), and the stage the wait is for. */
  opts: { timeoutMs?: number; stageId?: string } = {}
): Promise<StepOutcome> {
  const current = ctx.facts?.manuscript;
  const m = manuscript ?? (current ? { artifactId: current.artifact.id, outline: current.outline } : null);
  if (!m) return done(key, { status: 'failed', output: 'This stage has no manuscript.', toolsUsed: [], changes: {} });
  const title = (id: string) => m.outline.find((s) => s.id === id)?.title || id;
  const waitStage = opts.stageId ?? ctx.stage.id;
  // Sections reach the page as they are written, at most every 20 s, not only when the wait
  // ends: the chapters on screen and the side chat kept to the old text for minutes (26 Nov,
  // Sean: "the side chat lags behind").
  const r: WaitResult = await awaitSectionJobs({
    projectId: ctx.project.id, artifactId: m.artifactId, sectionIds: ids, signal: ctx.signal,
    ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
    onProgress: sectionWaitProgress(ids.length, (line) => ctx.onProgress?.(line), () => void Promise.resolve(ctx.refresh?.()).catch(() => undefined)),
  });
  ctx.refresh?.();
  await countSectionCost(ctx, m.artifactId, ids);
  const changes = { jobs: ids, sections_written: r.written };
  const wrote = r.written.length ? `${verb} ${r.written.length} section${r.written.length === 1 ? '' : 's'}: ${r.written.map(title).join('; ')}.` : `${verb} nothing yet.`;
  const standing = ` ${r.complete} of ${r.total} written.`;
  switch (r.outcome) {
    case 'done':
      return done(key, { status: 'succeeded', toolsUsed: ['model', 'jobs'], changes, output: wrote + standing });
    case 'failed': {
      const noCredit = r.failed.find((f) => f.code === OUT_OF_CREDITS);
      if (noCredit) return done(key, { ...creditStop(noCredit.message, changes), toolsUsed: ['model', 'jobs'] });
      return done(key, {
        status: 'failed', toolsUsed: ['model', 'jobs'], changes,
        output: `${wrote} ${r.failed.length} could not be written: ${r.failed.map((f) => `${f.title} — ${f.message}`).join('; ')}.${standing}`,
      });
    }
    case 'paused':
      return done(key, {
        status: 'interrupted', toolsUsed: ['model', 'jobs'], changes,
        output: `${wrote} Stopped while ${r.pending.length} section${r.pending.length === 1 ? ' was' : 's were'} still being written; they continue in the background.${standing}`,
        needs: { kind: 'wait_for_jobs', stageId: waitStage, pending: r.pending.length, complete: r.complete, total: r.total },
      });
    default:
      return done(key, {
        status: 'interrupted', toolsUsed: ['model', 'jobs'], changes,
        output: `${wrote} ${r.pending.length} still being written when the wait ran out; they continue in the background${opts.stageId ? ', and Resume waits for them rather than starting them again' : ''}.${standing}`,
        needs: { kind: 'wait_for_jobs', stageId: waitStage, pending: r.pending.length, complete: r.complete, total: r.total },
      });
  }
}

/**
 * What the sections this step queued cost, added to the step (2 Nov): the
 * drain wrote them in the background, so the step's own tally never saw
 * those calls and the run's total left them out. Best-effort.
 */
async function countSectionCost(ctx: PerformContext, artifactId: string, sectionIds: readonly string[]): Promise<void> {
  const stepId = ctx.step.id;
  if (!stepId || !sectionIds.length) return;
  try {
    const since = ctx.step.started_at || null;
    const from = since ? Date.parse(since) : NaN;
    const wanted = new Set(sectionIds);
    const jobs = (await listProjectJobs(ctx.project.id)).filter(
      (j) => j.payload?.artifact_id === artifactId && wanted.has(j.payload?.section_id ?? '') && (Number.isNaN(from) || Date.parse(j.created_at) >= from)
    );
    const spent = await jobsSpent(ctx.project.id, jobs.map((j) => j.id), since);
    if (spent) addStepCost(stepId, spent);
  } catch {
    // A missed cost costs the line, not the step.
  }
}

/** The project with this stage's approvals said against `current`, the version being read (L-475). */
export function approvalsAt<P extends Pick<Project, 'approvals'>>(project: P, stage: Pick<StageDefinition, 'label'>, current: number): P {
  if (!project.approvals?.some((a) => a.stage === stage.label && a.current !== current)) return project;
  return { ...project, approvals: project.approvals.map((a) => (a.stage === stage.label ? { ...a, current } : a)) };
}

/** The stage check of `version`, when no check has read it (L-507). A failure is left to the objective check. */
async function stageCheckFirst(ctx: PerformContext, stage: StageDefinition, version: { id: string; version_number: number; content?: string }): Promise<void> {
  try {
    const evaluations = await listEvaluations(ctx.project.id);
    if (evaluations.some((e) => e.version_id === version.id && !isFailedEvaluation(e))) return;
    const saved = ctx.bundles[stage.id]?.versions.find((v) => v.id === version.id);
    const content = saved?.content ?? version.content ?? '';
    if (!content.trim()) return;
    await checkVersion(ctx, stage, { id: version.id, version_number: version.version_number, content });
  } catch {
    // Not run or not saved: the objective check still reads the version, and says so on its own.
  }
}

/**
 * A stage's version checked and the check saved on it: the one check Go runs, whether asked for
 * (`evaluate`) or after a repair (L-407: a repaired stage was marked complete 17 s before its check,
 * and a routine approval was re-confirmed on a version only its predecessor's check had read).
 * Returns what the check says is wrong with the version, or null when it passes.
 */
async function checkVersion(
  ctx: PerformContext,
  stage: StageDefinition,
  version: { id: string; content: string; version_number: number }
): Promise<{ res: Awaited<ReturnType<typeof api.evaluateStageArtifact>>; says: string | null }> {
  if (!ctx.recordStageEvaluation) throw new Error('This view cannot save evaluations.');
  // The version checked is the stage's current one, though the page's stages may not hold it yet: a repair
  // checks what it has just saved. Its approvals are said against it, so one given on an earlier version reads
  // as such (L-475, 7 Dec hand pass, a client's Alder copy: Final v7 was checked as if v6 were current, the claim
  // check read "Final release packet v6: approved by the user" as covering v7, called v7's "Approval pending."
  // unsupported, and Go wrote approval by part into v8).
  const project = approvalsAt(ctx.project, stage, version.version_number);
  // The record the check's decision rests on, with the version checked as its stage's latest (L-505).
  const events = ctx.loadEvents ? await ctx.loadEvents().catch(() => [] as readonly WorkflowEvent[]) : [];
  const recordBundles = withHead(ctx.bundles, stage.id, ctx.bundles[stage.id]?.versions.find((v) => v.id === version.id) ?? ({ ...version, created_at: new Date().toISOString(), source_operation: 'agent_revise' } as never)) as Record<string, StageArtifactBundle>;
  const read = evaluationRequest(project, ctx.template, ctx.state, (await readManuscript(ctx, stage)) ?? recordBundles, stage, version.content, ctx.approvedOutline);
  // The record lists the version checked even before the page's stages hold it (12 Dec pass: Objective v2 was checked
  // with a record of one saved version).
  const history = checkRecord(ctx.template, recordBundles, events, stage.id, version.content);
  const request = history.length ? { ...read, history } : read;
  const res = withoutHandCounts(await api.evaluateStageArtifact(request, ctx.signal), request.measured ?? []);
  const record = evaluationRecord(res, ctx.project.model, 'manual', [
    ...figureFindings(version.content, figureSources(ctx.project, ctx.bundles, stage.id)),
    ...approverFindings(version.content, approverSources(ctx.project)),
    // Versions it names that the saved stages contradict (L-341).
    ...(rendererHoldsItems(stage.renderer) ? [] : versionRefFindings(versionConflicts(ctx.template, ctx.bundles, ctx.project, stage.id, version.content).map((c) => (c.kind === 'self' ? { ...c, current: version.version_number } : c)))),
    // A quote that contradicts the version it cites (L-480, the client's Willow Room).
    ...(rendererHoldsItems(stage.renderer) ? [] : citedQuoteFindings(citedQuoteConflicts(ctx.template, ctx.bundles, stage.id, version.content))),
    // A decision this record still waits on, stated as made (28 Nov, Northline; L-346).
    ...(rendererHoldsItems(stage.renderer) ? [] : decisionClaimFindings(version.content, pendingOn(ctx.project, stage.label), [ctx.project.objective, ctx.project.constraints].filter(Boolean).join('\n'))),
    // Another record called approved with no approval of it on record (12 Dec, Cobalt rebuild 2; L-528).
    ...(rendererHoldsItems(stage.renderer) ? [] : approvalClaimFindings(version.content, ctx.template.stages, stage.id, events, ctx.project.manual_checks ?? {})),
    // 18 Oct (Summit): a conclusion the corrected facts no longer support is a finding, not a pass.
    ...(rendererHoldsItems(stage.renderer) ? [] : await writtenClaimFindings(project, stage.label, version.content, ctx.signal, claimRecord(ctx.template, recordBundles, events, stage.id, version.content))),
    // A sentence saying no code ran, when a run is on record (L-508).
    ...runDenialFindings(runDenials(version.content, liveRuns(ctx.project)), liveRuns(ctx.project)),
    // "Independently reproduced" where the validation rows say otherwise (L-508).
    ...reproducedClaimFindings(ctx.template, ctx.bundles, stage.id, version.content),
  ], liveRuns(ctx.project));
  await ctx.recordStageEvaluation(stage.id, version.id, record);
  const says = sharedCheckVerdict({ version_id: version.id, completeness_status: record.completeness_status, completeness_reason: record.completeness_reason, needs_realignment: record.alignment_score === 'Low' || record.drift_score === 'High' }, version.id, stage);
  return { res, says };
}

/**
 * A revision Go chose for itself is an instruction like any the user types:
 * if it contradicts the objective, the constraints or a decision already
 * made, Go stops and asks which takes priority instead of quietly rewriting
 * the work (1 Oct, item 33).
 */
/**
 * Add the next task as a stage and enter it (25 Oct). Recorded by the run,
 * which the database allows only under an authorized autonomous run with
 * routine decisions handed to Go, at most three a run.
 */
async function addStage(
  ctx: PerformContext, wanted: { title: string; kind?: string; work?: string }, reason: string, after?: string | null, asked = false
): Promise<{ design: AddedStage; started: boolean }> {
  const design = designAddedStage(ctx.template, ctx.state.current_stage_id, wanted, after, asked);
  // A stage put where the user asked is started only once the stages before it are finished (L-401,
  // the client's Oak Hall): the work reaches it in order. The next task Go names itself is started now.
  const started = !asked && !after ? true : startsNow(ctx.template, design.after, (id) => isDone(ctx.state.stages[id]?.status) || ctx.state.stages[id]?.status === 'skipped');
  await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
    type: 'stage_added', stage_id: design.id, actor: 'system', agent_run_id: ctx.run.id,
    reason: reason.slice(0, 1_000), payload: { stage: design, activate: started },
  });
  await ctx.afterStageEvent();
  return { design, started };
}

/** The bundles with the chapters re-read for a stage that reads them; null when none has text. */
/** The runs on record: the project's, with any made since it was handed over (L-508). */
function liveRuns(project: { runs?: RunRecord[] }): RunRecord[] {
  const stored = useProjectStore.getState().runRecords ?? [];
  const own = project.runs ?? [];
  return stored.length > own.length ? stored : own;
}

async function readManuscript(ctx: PerformContext, target: StageDefinition): Promise<Record<string, StageArtifactBundle> | null> {
  try {
    return await withFreshManuscript(ctx.template, target, ctx.bundles, ctx.project.id);
  } catch (e) {
    if (e instanceof InputMissing) return null;
    throw e;
  }
}

/** A stage that reads the chapters, or a check whose work is unwritten, is not written without them, and says so. */
function manuscriptMissing(key: string, target: StageDefinition, template?: WorkflowTemplate): StepOutcome {
  const checked = template ? checkedStageFor(template, target) : null;
  const reason = checked
    ? `${target.label} checks ${checked.label}, which has no saved text yet. Nothing was written, so no check claims to have read work it was not given. ${checked.label} comes first.`
    : `${target.label} reads the manuscript, and no chapter in the drafting stage has saved text yet. Nothing was written, so nothing claims to have reviewed a draft it was not given.`;
  return done(key, {
    status: 'blocked', blockKind: 'data_missing', toolsUsed: [], changes: {},
    output: reason, stop: { status: 'blocked', reason },
  });
}

function askWhichTakesPriority(key: string, params: Record<string, unknown>, instruction: string, conflicts: InstructionConflict[]): StepOutcome {
  // One plain question with two short answers (14 Oct, Sean, LANTERN): the
  // approval a record protects first, and what keeping it means.
  const c = conflicts[0];
  const { keep, override } = choiceLabels(c);
  // L-263 (Sean, 19 Nov): an approval nobody has recorded is never one click
  // away. Keeping the record is the only button; an approval the user really
  // holds is typed, with who gave it and where it is recorded, and the answer
  // carries those words to the revision.
  const unconfirmed = isUnconfirmedApproval(c);
  const who = approverOf(c);
  const question =
    `Before I change ${gist(instruction, 120)}: ${c.explanation.trim()}` +
    (c.resolution?.trim() ? ` ${c.resolution.trim()}` : '') +
    (unconfirmed
      ? ` If ${who || 'the person who must approve'} has actually given this approval, type who gave it and where it is recorded (for example "${who ? `${who.charAt(0).toUpperCase()}${who.slice(1)}` : 'The approver'} approved it by email on 19 Nov"), and I'll record it with that source. A request from anyone else is not the approval.`
      : c.protects_approval
        ? ' Overriding the recorded approval treats the change as approved; choose it only if that approval has been given.'
        : ' Which should take priority?');
  return done(key, {
    status: 'blocked', blockKind: 'needs_decision', toolsUsed: ['model'], changes: {},
    output: question, params: { ...params, conflict_question: true },
    stop: { status: 'awaiting_decision', reason: question },
    needs: { kind: 'answer_question', question, choices: unconfirmed ? [keep] : [keep, override] },
  });
}

/**
 * L-93 (Sean, 17 Oct, email 2: "can the system preserve those facts and
 * continue without asking the user to reconfirm them?"): under Autonomous
 * with routine decisions handed to Go, Go's own revision never overrides the
 * accepted record. The record is kept, the choice goes on the decision trail
 * as the policy's, and the revision goes ahead within it. Null when it must
 * be asked (`keepWithoutAsking` says when).
 */
async function keptUnderRoutine(
  ctx: PerformContext,
  instruction: string,
  conflicts: InstructionConflict[]
): Promise<{ instruction: string; precedence: string; note: string; params: { routine_conflict_kept: KeptConflicts } } | null> {
  const r = keepWithoutAsking(conflicts, {
    routineHandled: ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle',
    origin: 'go',
  });
  if (!r.keep) return null;
  await Promise.all(
    conflicts.map((conflict) =>
      recordConflictChoice({ projectId: ctx.project.id, userId: ctx.project.user_id, stageId: ctx.stage.id, instruction, conflict, controls: 'existing', routine: true })
        .catch(() => undefined)
    )
  );
  const precedence = conflicts.map(routinePrecedenceNote).join(' ');
  return {
    instruction: `${instruction}\n${precedence}`,
    precedence,
    note: `${r.note} Kept under your routine-decision policy; "Apply it anyway" on this step asks you which takes priority.`,
    params: { routine_conflict_kept: { instruction: instruction.slice(0, 4_000), conflicts, note: r.note } },
  };
}

/**
 * What a clean run leaves on the project, beyond its own `sandbox_runs` row:
 * the row of the stage's table it carried out, when the planner named one and
 * the table is one a run can settle; and the labelled results it printed, on
 * the stage's figures. Neither is essential — a failure here leaves the run
 * recorded and says nothing more.
 */
/**
 * The stage's status words for review findings brought into line with the review
 * tables, in code, and saved as a version when any disagreed (19 Nov). Returns the
 * version's id, or null when nothing changed or nothing could be saved.
 */
async function refreshDeliverableStatuses(ctx: PerformContext, justAccepted: readonly AddressedRow[]): Promise<string | null> {
  const head = ctx.bundles[ctx.stage.id]?.versions.at(-1);
  if (!head?.content || !ctx.appendStageVersion || effectiveRenderer(ctx.stage) === 'review') return null;
  const rows = ctx.template.stages.flatMap((stage) => {
    if (stage.id === ctx.stage.id || !isTriageTable(itemSchemaFor(stage))) return [];
    return (parseItems(ctx.bundles[stage.id]?.versions.at(-1)?.content) ?? []).map((row) =>
      justAccepted.some((r) => r.stageId === stage.id && r.id === row.id) ? { ...row, status: 'accepted' } : row
    );
  });
  const { content, changed } = refreshStatusWords(head.content, rows);
  if (!changed.length) return null;
  try {
    const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
      content,
      source_operation: 'agent_apply',
      base_content: head.content,
      instruction: `Review statuses brought up to date from the review tables: ${changed.join(', ')}.`,
      model: ctx.project.model,
      mode: modeForStage(ctx.project, ctx.stage),
      change_summary: `Go wrote the review status of ${changed.join(', ')} as the review tables record it.`,
    });
    const id = (created as { id?: unknown } | null)?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

/**
 * Record review rows the deliverable already carries out as accepted, on their
 * own tables, as Go's decisions with the evidence as the reason (4 Nov). The
 * version saved changes only those rows' statuses, so it reopens nothing after
 * it (`onlyRecordsCarriedOut`). A table that cannot take the decision, or a save
 * that fails, leaves its rows undecided and named in the question.
 */
async function recordCarriedOut(
  ctx: PerformContext,
  rows: readonly AddressedRow[],
  versionNumber: number | undefined
): Promise<{ rows: AddressedRow[]; versionIds: string[] }> {
  const out: { rows: AddressedRow[]; versionIds: string[] } = { rows: [], versionIds: [] };
  if (!ctx.appendStageVersion) return out;
  for (const stageId of [...new Set(rows.map((r) => r.stageId))]) {
    const stage = ctx.template.stages.find((s) => s.id === stageId);
    const head = ctx.bundles[stageId]?.versions.at(-1);
    const items = parseItems(head?.content);
    if (!stage || !items) continue;
    const schema = itemSchemaFor(stage);
    if (!isTriageTable(schema)) continue;
    const here = rows.filter((r) => r.stageId === stageId);
    const { items: next, applied } = applyTriage(
      items,
      here.map((r) => ({ id: r.id, status: 'accepted', reason: carriedOutReason(r, ctx.stage.label, versionNumber) })),
      schema
    );
    if (!applied.length) continue;
    try {
      const created = await ctx.appendStageVersion(stageId, stage.label, {
        content: serializeItems(next),
        source_operation: 'agent_triage',
        base_content: head?.content ?? '',
        instruction: `Recorded as accepted: ${ctx.stage.label}${typeof versionNumber === 'number' ? ` v${versionNumber}` : ''} already carries ${applied.length === 1 ? 'it' : 'them'} out.`,
        model: ctx.project.model,
        mode: modeForStage(ctx.project, stage),
        change_summary: `Go recorded ${applied.join(', ')} as accepted under your routine-decision policy: ${ctx.stage.label} already carries ${applied.length === 1 ? 'it' : 'them'} out.`,
      });
      const id = (created as { id?: unknown } | null)?.id;
      if (typeof id === 'string') out.versionIds.push(id);
      out.rows.push(...here.filter((r) => applied.includes(r.id)));
    } catch {
      // Not recorded: the rows stay undecided and are named as carried out.
    }
  }
  return out;
}

/**
 * The findings a question named, decided on their own stage (18 Nov, Sean,
 * Hidden Innovation: "Do whatever is best" on h16/h17 rewrote the memo to say
 * both were accepted while the review still had them undecided, so neither fix
 * reached the manuscript). With the user's own choice ("Accept both h16 and
 * h17") the decisions are theirs as given; left to Go, Go decides each row
 * against the objective and the accepted facts. Either way it is recorded as
 * the user's decision, made by them or left by them to Go, so it is carried
 * into the work like any finding the user accepted.
 */
async function decideNamedFindings(ctx: PerformContext, key: string, inputs: ReturnType<typeof inputsFrom>, model: string | undefined): Promise<StepOutcome> {
  const params = ctx.step.params ?? {};
  const rows = (Array.isArray(params.rows) ? params.rows : []).filter(
    (r): r is NamedRow => !!r && typeof (r as NamedRow).id === 'string' && typeof (r as NamedRow).stageId === 'string'
  );
  const given = Array.isArray(params.decisions) ? (params.decisions as RowDecision[]) : null;
  if (!rows.length) return done(key, { status: 'failed', output: 'No finding was named.', toolsUsed: [], changes: {} });
  if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
  // Other findings that quote the same lines are answered by the same words (L-479): one decision, every stage.
  const oneWay = given?.length && given.every((d) => d.status === given[0].status) ? given[0].status : null;
  const answerWords = String(params.answer ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const sameWording = oneWay && answerWords ? rowsQuotingSame(ctx.template, ctx.bundles, rows) : [];
  const namedLabel = rows.map((r) => { const s = ctx.template.stages.find((x) => x.id === r.stageId); return `${s?.short_label ?? s?.label ?? r.stageId} ${r.id}`; }).join(' and ');
  const answeredAt = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const sameReason = `Decided by your answer at ${answeredAt} UTC ("${answerWords}") on ${namedLabel}, which quote${rows.length === 1 ? 's' : ''} the same lines.`;
  /** The same-wording rows of one stage, decided or settled on its rows. */
  const withSame = (stageId: string, items: StageItem[], schema: StageItemSchema): { items: StageItem[]; ids: string[] } => {
    const here = sameWording.filter((r) => r.stage.id === stageId);
    if (!here.length || !oneWay) return { items, ids: [] };
    let next = items;
    const ids: string[] = [];
    for (const r of here) {
      if (r.action === 'settle') {
        next = markSettled(next, r.id, { quote: sameReason, source: 'user' });
        ids.push(r.id);
      } else if (proposableStatuses(schema).some((s) => s.value === oneWay)) {
        next = next.map((i) => (i.id === r.id ? { ...i, status: oneWay, status_source: 'user', reason: sameReason } : i));
        ids.push(r.id);
      }
    }
    return { items: next, ids };
  };
  const alsoAnswered: string[] = [];
  const decided: string[] = [];
  const versionIds: string[] = [];
  const left: string[] = [];
  // Named rows someone decided before the answer came: nothing to ask about them again.
  const already: string[] = [];
  for (const stageId of [...new Set(rows.map((r) => r.stageId))]) {
    const stage = ctx.template.stages.find((s) => s.id === stageId);
    const head = ctx.bundles[stageId]?.versions.at(-1);
    const items = parseItems(head?.content);
    if (!stage || !items) continue;
    const schema = itemSchemaFor(stage);
    if (!isTriageTable(schema)) continue;
    const ids = rows.filter((r) => r.stageId === stageId).map((r) => r.id);
    const targets = items.filter((i) => ids.includes(i.id) && !(i.status ?? '').trim());
    already.push(...items.filter((i) => ids.includes(i.id) && (i.status ?? '').trim()).map((i) => `${i.id} on ${stage.label}`));
    if (!targets.length) {
      // Nothing named left to decide here, but a row quoting the same lines may be.
      const same = withSame(stageId, items, schema);
      if (same.ids.length) {
        const created = await ctx.appendStageVersion(stageId, stage.label, {
          content: serializeItems(same.items), source_operation: 'agent_triage', base_content: head?.content ?? '',
          instruction: `Your answer: ${answerWords}`, model: ctx.project.model, mode: modeForStage(ctx.project, stage),
          change_summary: `${same.ids.join(', ')} on ${stage.label}: answered by your decision on ${namedLabel}, which quote the same lines.`,
        });
        const id = (created as { id?: unknown } | null)?.id;
        if (typeof id === 'string') versionIds.push(id);
        alsoAnswered.push(...same.ids.map((x) => `${x} on ${stage.label}`));
      }
      continue;
    }
    const statuses = proposableStatuses(schema);
    const decisions = given
      ? given.filter((d) => targets.some((t) => t.id === d.id)).map((d) => ({ id: d.id, status: statuses.some((s) => s.value === d.status) ? d.status : '', reason: d.reason ?? 'Your answer.' }))
      : (await api.agentTriage(
          {
            inputs, state: ctx.digest,
            items: targets.map((i) => Object.fromEntries(Object.entries(i).filter(([k, v]) => k !== 'status' && k !== 'reason' && typeof v === 'string')) as Record<string, string>),
            statuses: statuses.map((s) => ({ value: s.value, label: s.label, requires_reason: Boolean(s.requiresReason) })),
            model,
          },
          ctx.signal
        )).decisions.filter((d) => targets.some((t) => t.id === d.id));
    const { items: next, applied } = applyTriage(items, decisions, schema);
    left.push(...targets.filter((t) => !applied.includes(t.id)).map((t) => t.id));
    if (!applied.length) continue;
    const why = given ? 'Your answer' : 'Left to Go by you';
    // The user's decision, made by them or left by them to Go: never Go's own triage.
    const own = next.map((i) => (applied.includes(i.id) ? { ...i, status_source: 'user', reason: `${why}${i.reason && i.reason !== 'Your answer.' ? ` — ${i.reason}` : '.'}` } : i));
    const same = withSame(stageId, own, schema);
    alsoAnswered.push(...same.ids.map((x) => `${x} on ${stage.label}`));
    const marked = same.items;
    const created = await ctx.appendStageVersion(stageId, stage.label, {
      content: serializeItems(marked),
      source_operation: 'agent_triage',
      base_content: head?.content ?? '',
      instruction: given ? `Your answer: ${String(params.answer ?? '').slice(0, 300)}` : 'You left these findings to Go to decide.',
      model: ctx.project.model,
      mode: modeForStage(ctx.project, stage),
      change_summary: `${applied.join(', ')} decided on ${stage.label}: ${given ? 'as you answered' : 'left to Go by you'}.`,
    });
    const id = (created as { id?: unknown } | null)?.id;
    if (typeof id === 'string') versionIds.push(id);
    const labelOf = (v: string | undefined) => (schema.statuses ?? []).find((s) => s.value === v)?.label ?? v ?? '';
    decided.push(...marked.filter((i) => applied.includes(i.id)).map((i) => `${i.id} on ${stage.label}: ${labelOf(i.status)}${i.reason ? ` (${i.reason})` : ''}`));
  }
  for (const stageId of [...new Set(sameWording.map((r) => r.stage.id))].filter((id) => !rows.some((r) => r.stageId === id))) {
    const stage = ctx.template.stages.find((s) => s.id === stageId);
    const head = ctx.bundles[stageId]?.versions.at(-1);
    const items = parseItems(head?.content);
    if (!stage || !items) continue;
    const same = withSame(stageId, items, itemSchemaFor(stage));
    if (!same.ids.length) continue;
    const created = await ctx.appendStageVersion(stageId, stage.label, {
      content: serializeItems(same.items), source_operation: 'agent_triage', base_content: head?.content ?? '',
      instruction: `Your answer: ${answerWords}`, model: ctx.project.model, mode: modeForStage(ctx.project, stage),
      change_summary: `${same.ids.join(', ')} on ${stage.label}: answered by your decision on ${namedLabel}, which quote the same lines.`,
    });
    const id = (created as { id?: unknown } | null)?.id;
    if (typeof id === 'string') versionIds.push(id);
    alsoAnswered.push(...same.ids.map((x) => `${x} on ${stage.label}`));
  }
  const alsoLine = alsoAnswered.length ? `\n\nAnswered by the same decision, as they quote the same lines: ${alsoAnswered.join(', ')}.` : '';
  if (!decided.length && !left.length) {
    // Every named row was decided already (by the user on the table, or a step since): said, not asked again.
    return done(key, {
      status: 'succeeded', toolsUsed: [], changes: {},
      ...(versionIds.length ? { changes: { version_ids: versionIds } } : {}),
      output: (already.length ? `Nothing left to decide: ${already.join(', ')} ${already.length === 1 ? 'was' : 'were'} already decided.` : 'Nothing left to decide: the findings the question named are no longer open.') + alsoLine,
    });
  }
  if (!decided.length) {
    // Nothing usable: asked plainly, on the rows themselves, and not left to Go again.
    const question = `I could not decide ${left.join(', ') || 'these findings'} myself. Decide ${left.length === 1 ? 'it' : 'them'} on the review, or answer here.`;
    return done(key, {
      status: 'failed', toolsUsed: given ? [] : ['model'], changes: {}, output: question,
      stop: { status: 'awaiting_decision', reason: question },
      needs: { kind: 'answer_question', question, rows, repeat: true, choices: ['Accept them', 'Reject them'] },
    });
  }
  return done(key, {
    status: 'succeeded', toolsUsed: given ? [] : ['model'],
    changes: { version_ids: versionIds, items_triaged: decided.map((d) => d.split(' ')[0]) },
    output: `Decided as ${given ? 'you answered' : 'you left it to Go'}, recorded as your decision:\n${decided.map((d) => `- ${d}`).join('\n')}` +
      (left.length ? `\n\nNot decided: ${left.join(', ')}; ${left.length === 1 ? 'it stays' : 'they stay'} for you.` : '') + alsoLine,
  });
}

async function recordRun(
  ctx: PerformContext,
  rowNumber: unknown,
  run: { id: string; stdout: string }
): Promise<{ changes: AgentStep['changes']; notes: string[] }> {
  const changes: AgentStep['changes'] = {};
  const notes: string[] = [];
  const bundle = ctx.bundles[ctx.stage.id];
  let head = bundle?.versions.at(-1);
  try {
    const schema = itemSchemaFor(ctx.stage);
    const rows = rendererHoldsItems(ctx.stage.renderer) ? parseItems(head?.content) : null;
    const result = rows && ctx.appendStageVersion ? applyRunResult(rows, rowNumber, schema, run) : null;
    if (result && ctx.appendStageVersion) {
      const statusLabel = schema.statuses?.find((s) => s.value === result.row.status)?.label ?? result.row.status;
      const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
        content: serializeItems(result.items),
        source_operation: 'sandbox_result',
        instruction: ctx.step.rationale || 'Go mode ran the computation.',
        model: '',
        mode: modeForStage(ctx.project, ctx.stage),
        change_summary: `Row ${rowNumber} marked ${statusLabel}: the code ran in the sandbox (run ${run.id.slice(0, 8)}).`,
      });
      const id = (created as { id?: unknown } | null)?.id;
      if (typeof id === 'string') {
        changes.version_ids = [id];
        changes.items_run = [result.row.id];
        head = { ...(head ?? {}), id, content: serializeItems(result.items) } as typeof head;
        notes.push(`Recorded on the table: row ${rowNumber} is now "${statusLabel}", with what the run printed. Change it if the run was not that row.`);
      }
    }
    const printed = figuresFromOutput(run.stdout, run.id);
    const figures = head && bundle?.artifact && ctx.setStageFigures ? withRunFigures(bundle.artifact.key_figures, head.id, printed) : null;
    if (figures && ctx.setStageFigures) {
      await ctx.setStageFigures(ctx.stage.id, figures);
      changes.figures_recorded = printed.length;
      notes.push(`Recorded ${printed.length} figure${printed.length === 1 ? '' : 's'} the code printed; later stages are given ${printed.length === 1 ? 'it' : 'them'} once this stage is complete.`);
    }
  } catch {
    // The run itself is on record; what could not be added is simply not claimed.
  }
  return { changes, notes };
}

/** The reserved approvals ticked on a stage Go goes back to: the user approved the version being changed. */
export function reservedApprovalsToReopen(
  stage: StageDefinition,
  manualChecks: Readonly<Record<string, boolean>> | undefined
): { id: string; label: string }[] {
  return stage.exit_criteria
    .filter((c) => c.check === 'manual' && c.authority === 'reserved' && manualChecks?.[c.id])
    .map((c) => ({ id: c.id, label: c.label }));
}

/** The last line of what the code wrote to stderr: the error itself, for a row's reason. */
export function lastErrorLine(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  return (lines.at(-1) ?? 'it exited with an error').slice(0, 240);
}

/**
 * A blocked run recorded on its own row blocks that row, not the run: the
 * loop goes on to other work (Q1b; Sean, 9 Oct: "identify the exact
 * limitation and assess whether other useful work can proceed").
 */
function setAsideFrom(recorded: { changes: AgentStep['changes'] }, row: unknown, why: string): Pick<StepOutcome, 'setAside'> {
  const ids = (recorded.changes as { version_ids?: unknown } | null)?.version_ids;
  return Array.isArray(ids) && ids.length ? { setAside: `Row ${String(row)}: ${why}` } : {};
}

/**
 * A run that was blocked for want of data, onto the row it was for: the row
 * becomes "Not run" with the reason the run gave, so the table agrees with
 * the step and the user is not asked to type that reason again.
 */
async function recordBlockedRun(
  ctx: PerformContext,
  rowNumber: unknown,
  blocked: { runId: string | null; reason: string }
): Promise<{ changes: AgentStep['changes']; notes: string[] }> {
  try {
    const schema = itemSchemaFor(ctx.stage);
    const rows = rendererHoldsItems(ctx.stage.renderer) ? parseItems(ctx.bundles[ctx.stage.id]?.versions.at(-1)?.content) : null;
    const result = rows && ctx.appendStageVersion ? applyRunBlocked(rows, rowNumber, schema, blocked) : null;
    if (!result || !ctx.appendStageVersion) return { changes: {}, notes: [] };
    const statusLabel = schema.statuses?.find((s) => s.value === result.row.status)?.label ?? result.row.status;
    const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
      content: serializeItems(result.items),
      source_operation: 'sandbox_result',
      instruction: ctx.step.rationale || 'Go mode tried to run the computation.',
      model: '',
      mode: modeForStage(ctx.project, ctx.stage),
      change_summary: `Row ${rowNumber} marked ${statusLabel}: the run could not be made. ${blocked.reason}`.slice(0, 300),
    });
    const id = (created as { id?: unknown } | null)?.id;
    if (typeof id !== 'string') return { changes: {}, notes: [] };
    return {
      changes: { version_ids: [id], items_run: [result.row.id] },
      notes: [`Recorded on the table: row ${rowNumber} is now "${statusLabel}", with this reason. Change it if that is not right.`],
    };
  } catch {
    // The step itself says what happened; what could not be added to the table is simply not claimed.
    return { changes: {}, notes: [] };
  }
}

const SEARCH_RESULTS = 8;
/** LiteratureSearchRequest.query's cap in routers/agent.py. */
const MAX_QUERY = 300;

/**
 * Search the index by topic and, on the stage whose rows are works, add what
 * it found as rows the tool retrieved. From any other stage the records are
 * reported and nothing is saved. What each work says is not claimed anywhere:
 * the search read an index, not the works.
 */
async function searchLiterature(ctx: PerformContext, key: string, wanted: string): Promise<StepOutcome> {
  const query = wanted.replace(/\[\[[^\]]*\]\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
  if (!query) return done(key, { status: 'failed', toolsUsed: [], changes: {}, output: 'There was nothing to search for: no search words were given and the project has no objective.' });
  const { works, reached } = await api.agentLiteratureSearch(query, SEARCH_RESULTS, ctx.signal);
  const params = { ...(ctx.step.params ?? {}), query };
  if (!reached) {
    return done(key, { status: 'failed', toolsUsed: [], changes: {}, params, output: `OpenAlex could not be reached, so nothing was looked up for "${query}". Try again.` });
  }
  if (!works.length) {
    return done(key, { status: 'succeeded', toolsUsed: ['search'], changes: {}, params, output: `OpenAlex returned no records for "${query}". Nothing was added.` });
  }
  const schema = itemSchemaFor(ctx.stage);
  const holds = Boolean(schema.lookup?.search) && rendererHoldsItems(ctx.stage.renderer);
  const rows = holds ? parseItems(ctx.bundles[ctx.stage.id]?.versions.at(-1)?.content) ?? [] : [];
  const added = holds ? rowsFromSearch(works, rows, schema) : [];
  const plural = (n: number) => `${n} work${n === 1 ? '' : 's'}`;
  let versionIds: string[] = [];
  if (added.length && ctx.appendStageVersion) {
    const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
      content: serializeItems([...rows, ...added]),
      source_operation: 'literature_search',
      instruction: ctx.step.rationale || 'Go mode searched for works.',
      model: '',
      mode: modeForStage(ctx.project, ctx.stage),
      change_summary: `Found in OpenAlex for "${query}": ${plural(added.length)} added.`.slice(0, 300),
    });
    const id = (created as { id?: unknown } | null)?.id;
    if (typeof id === 'string') versionIds = [id];
  }
  const saved = versionIds.length > 0;
  const lines = [
    `Searched OpenAlex for "${query}": ${plural(works.length)} returned.`,
    ...works.map((m) => `- ${recordLine(m)}${m.doi ? ` — ${m.doi}` : ''}`),
    saved
      ? `${plural(added.length)} added to this stage as "${schema.statuses?.find((s) => s.value === schema.lookup!.status)?.label ?? 'Retrieved'}", each with its DOI or link${added.length < works.length ? '; the rest were already listed or there was no room' : ''}.`
      : holds
        ? 'Nothing was added: these are already listed, or the list is full.'
        : 'Nothing was saved: this stage does not hold a list of works.',
    'These are the records the search returned. Nobody has read them: say what each established and how it bears on your question, and remove any that do not belong.',
  ];
  return done(key, {
    status: 'succeeded', toolsUsed: ['search'], params,
    changes: saved ? { version_ids: versionIds } : {},
    output: clip(lines.join('\n')),
  });
}

const withAnswer = (instruction: string, answer?: string) =>
  answer ? `${instruction}\nThe user was asked which takes priority and answered: "${answer}". Follow that.` : instruction;

/**
 * Go never saves over a version the user approved while the step was under way (7 Dec, L-465): the save is
 * refused just before it is made, and the approved version stands.
 */
function leavingApprovalsAlone(ctx: PerformContext): PerformContext {
  const append = ctx.appendStageVersion;
  const now = ctx.approvalsNow;
  if (!append || !now) return ctx;
  return {
    ...ctx,
    appendStageVersion: (stageId, name, version, evaluation, options) => {
      const stage = ctx.template.stages.find((st) => st.id === stageId);
      const head = ctx.bundles[stageId]?.versions.at(-1);
      if (stage && head && version.source_operation?.startsWith('agent_') && approvedMeanwhile(stage, head.id, ctx.approvalsPlanned ?? ctx.project, now())) {
        throw new ApprovedWhileWorking(name, head.version_number);
      }
      return append(stageId, name, version, evaluation, options);
    },
  };
}

/** Go never saves a version holding the model's own working: the step fails and the current version stands. */
function refusingWorkingText(ctx: PerformContext): PerformContext {
  const append = ctx.appendStageVersion;
  if (!append) return ctx;
  return {
    ...ctx,
    appendStageVersion: (stageId, name, version, evaluation, options) => {
      const notes = version.source_operation?.startsWith('agent_') ? strayWorkingText(version.content) : [];
      if (notes.length) throw new WorkingTextInSave(name, notes);
      return append(stageId, name, version, evaluation, options);
    },
  };
}

/**
 * An approved stage's text goes into the work word for word, by code, wherever an
 * accepted finding asks for it so (19 Nov, Sean, Scanner Readiness: two repairs told
 * "word for word" each paraphrased the approved announcement). Applied to every
 * version Go saves on a written stage; never over another accepted change, nor from
 * an approval older than the stage's text (21 Nov, L-267: `approvedCopiesFor`).
 */
function carryingApprovedCopies(ctx: PerformContext): PerformContext {
  const append = ctx.appendStageVersion;
  if (!append) return ctx;
  return {
    ...ctx,
    appendStageVersion: (stageId, name, version, evaluation, options) => {
      const stage = ctx.template.stages.find((st) => st.id === stageId);
      if (!stage || !version.source_operation?.startsWith('agent_') || effectiveRenderer(stage) === 'review' || /^\s*[{[]/.test(version.content)) {
        return append(stageId, name, version, evaluation, options);
      }
      const sources = approvedSources(ctx.template, ctx.bundles, ctx.project.manual_checks, ctx.project.manual_check_versions);
      const { content, notes } = approvedCopiesFor(version.content, acceptedRowsBefore(ctx.template, ctx.bundles, stageId, ctx.state), sources, stageId);
      if (!notes.length) return append(stageId, name, version, evaluation, options);
      const note = `${notes.join('; ').replace(/^./, (c) => c.toUpperCase())}.`;
      // First, so a long summary cut at its limit keeps it.
      return append(stageId, name, { ...version, content, change_summary: version.change_summary ? `${note} ${version.change_summary}` : note }, evaluation, options);
    },
  };
}

export async function performStep(raw: PerformContext): Promise<StepOutcome> {
  return reopenIfFactsMovedOn(raw, await performStepOnce(raw));
}

/**
 * A version written from the brief and facts as they were when the step began, saved after they changed
 * (L-322, 27 Nov; a peer's trace of Sean's Morrow run: a fact arrived while Go applied findings, the
 * shortlist was saved without it, and "Approve and resume" asked for the old one). The version stands;
 * its stage is reopened, saying so, and is updated with what the project says now. Only a change that
 * reopened that stage, or one that reopened nothing (an added fact judged before the stage was finished).
 */
export async function reopenIfFactsMovedOn(ctx: PerformContext, out: StepOutcome): Promise<StepOutcome> {
  const saved = out.changes?.version_ids ?? [];
  if (!saved.length || !ctx.loadEvents || !ctx.step.started_at) return out;
  try {
    const stageId = String((ctx.step.params?.stage_id as string | undefined) || ctx.stage.id);
    const affectedBy = (e: WorkflowEvent) => (Array.isArray(e.payload?.affected) ? (e.payload!.affected as { stage_id?: unknown }[]).map((a) => String(a.stage_id ?? '')) : []);
    const changed = (await ctx.loadEvents()).filter(
      // A fact offered from the side chat changes nothing until the user takes it (L-168).
      (e) => e.type === 'brief_changed' && e.created_at > ctx.step.started_at && !e.payload?.presentation_only && !e.payload?.made_before_change && !e.payload?.proposed && !e.payload?.offered &&
        (affectedBy(e).length === 0 || affectedBy(e).includes(stageId))
    );
    if (!changed.length) return out;
    const label = ctx.template.stages.find((s) => s.id === stageId)?.label ?? 'This stage';
    // Without its own full stop: "… notice MO-3).. It is updated" (28 Nov, production pass).
    const what = (changeBetween(changed, ctx.step.started_at, new Date(Date.now() + 60_000).toISOString())?.what ?? 'the brief changed').replace(/[.\s]+$/, '');
    // Its own event: a brief_changed is the user's alone (we_brief_change_user_chk), and the database
    // refused this one when it was written as one (27 Nov, found by hand on production).
    await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
      type: 'version_predates_change', stage_id: stageId, actor: 'system', agent_run_id: ctx.run.id,
      payload: {
        field: String(changed.at(-1)!.payload?.field ?? 'facts'), made_before_change: true,
        affected: [{ stage_id: stageId, reason: `${label} was saved from what the project said before this change: ${what}. It is updated with what the project says now.`.slice(0, 1_000) }],
      },
    });
    await ctx.afterStageEvent();
    return { ...out, output: `${out.output}\n\nThe project changed while this was being written (${what.slice(0, 200)}), so ${label} stays open and is updated with what the project says now.` };
  } catch {
    return out;
  }
}

async function performStepOnce(raw: PerformContext): Promise<StepOutcome> {
  const ctx = refusingWorkingText(carryingApprovedCopies(leavingApprovalsAlone(raw)));
  const key = ctx.step.action_key;
  const params = ctx.step.params ?? {};
  // The stage's own mode (13 Oct): Critique is worked as Cold Critic unless the user keeps theirs.
  const inputs = { ...inputsFrom(ctx.project), mode: modeForStage(ctx.project, ctx.stage) };
  const model = ctx.project.model || undefined;

  // Sections already queued — after a reload, or by the user — are waited for
  // without a planner call and without spending a step.
  if (key === AWAIT_SECTIONS_STEP) {
    const ids = (ctx.facts?.manuscript?.pendingJobs ?? []).map((j) => j.payload?.section_id as string).filter(Boolean);
    return waitForSections(ctx, key, ids, 'Finished writing');
  }

  if (key === LEFT_TO_GO_STEP) return decideNamedFindings(ctx, key, inputs, model);

  if (key === INTERPRET_STEP) {
    const run = ctx.interpret!;
    const res = await api.agentInterpretResult(
      {
        inputs, state: ctx.digest, sandbox_run_id: run.sandboxRunId, code: run.code,
        stdout: run.stdout, stderr: run.stderr, exit_code: run.exitCode, model,
      },
      ctx.signal
    );
    return done(key, {
      status: 'succeeded', output: clip(res.text), toolsUsed: ['model'],
      changes: { sandbox_run_id: run.sandboxRunId }, params: { ...params, sandbox_run_id: run.sandboxRunId },
      interpretedRunId: run.sandboxRunId,
    });
  }

  switch (actionFor(key)?.performer) {
    case 'reason': {
      const res = await api.agentReason({ inputs, state: ctx.digest, action_key: key, params, model, web_access: webAccessOf(ctx.project) }, ctx.signal);
      const web = await keepWeb(ctx, res, ctx.stage);
      return done(key, { status: 'succeeded', output: clip([res.text, webLine(web)].filter(Boolean).join('\n\n')), toolsUsed: res.web_query ? ['model', 'web'] : ['model'], changes: {} });
    }

    case 'compute': {
      const kind = params.kind === 'simulation' ? 'simulation' : 'computation';
      // M3: on a written stage whose code the objective asks to check, the
      // run is that code, as written, against the named cases.
      const checking = ctx.template.key !== 'research' && !ctx.template.inquiry && ctx.facts?.code;
      const goal = checking
        ? checkGoal(ctx.facts!.code!, inputs.objective)
        : (typeof params.goal === 'string' ? params.goal : ctx.step.expected_outcome).slice(0, MAX_GOAL);
      // What earlier runs printed is the project's own result, not missing data.
      const earlier = await listRecentRunOutputs(ctx.project.id).catch(() => []);
      const written = await api.agentWriteCode({ inputs, state: ctx.digest, goal, kind, model, earlier_runs: earlier }, ctx.signal);
      let result;
      try {
        result = await api.runSandbox(
          { project_id: ctx.project.id, run_id: ctx.run.id, step_id: ctx.step.id, code: written.code, kind },
          ctx.signal
        );
      } catch (e) {
        const status = (e as { status?: number }).status;
        // A cap or allowance is a missing resource, not a broken step. The
        // row it was for says so, and the rest of the work goes on (Q1b).
        if (status === 429) {
          const why = `the code sandbox is not available (${(e as Error).message.replace(/[.\s]+$/, '')})`;
          const recorded = await recordBlockedRun(ctx, params.row, { runId: null, reason: why });
          return done(key, {
            status: 'blocked', blockKind: 'tool_missing', toolsUsed: ['model'],
            output: [`${(e as Error).message}\n\nThe code was written but not run:\n\n\`\`\`python\n${written.code}\n\`\`\``, ...recorded.notes].join('\n\n'),
            changes: recorded.changes,
            ...setAsideFrom(recorded, params.row, why),
          });
        }
        throw e;
      }
      const { sandbox_run: run, classification } = result;
      const ran = run.exit_code !== null && !run.timed_out && (run.status === 'ok' || run.status === 'error');
      // What the code had to read is part of what happened (1 Oct, item 16:
      // "preserve the reason"): the files that were in /data, or that there
      // were none.
      const read = result.data_files ?? [];
      const output = [
        classification.summary,
        read.length
          ? `Data available to the code: ${read.map((f) => `${f.name} (${f.bytes.toLocaleString()} bytes)`).join(', ')}.`
          : 'No data files are attached to this project, so the code had none to read.',
        // What it printed before the script, so a cut at the step's limit takes the script, never the output (L-508).
        run.stdout ? 'Output:\n```\n' + run.stdout + '\n```' : '',
        run.stderr ? 'Errors:\n```\n' + run.stderr.slice(-1500) + '\n```' : '',
        '```python\n' + written.code + '\n```',
      ].filter(Boolean).join('\n\n');
      // A run that executed cleanly is execution truth, recorded without a
      // model: on the row it carried out, and as the figures it printed.
      // A run that could not be made, or that ran and failed, is recorded on
      // its row with the real reason (Q1a): the row is settled honestly as
      // not run, and is not tried again.
      const failedWith = ran && run.exit_code !== 0 ? lastErrorLine(run.stderr) : null;
      // A run that hit the sandbox's time limit is recorded on its row too,
      // and the run goes on to the next row instead of retrying this one
      // (9 Oct, production replay: two timeouts on row 1 ended the run).
      const timedOut = run.timed_out || run.status === 'timeout';
      const blockedWhy =
        timedOut ? 'the computation did not finish within the code sandbox\'s 30-second limit; a smaller sweep or a shorter integration would fit'
        : classification.blockKind === 'data_missing' ? classification.missing ?? classification.summary
        : classification.blockKind === 'tool_missing' ? classification.summary.replace(/^Code could not be run: /, '').replace(/[.\s]+$/, '')
        : failedWith ? `the code ran but failed — ${failedWith}`
        : null;
      // A clean run is evidence a later "calculated" can stand on (L-118).
      if (ran && run.status === 'ok' && run.exit_code === 0 && !timedOut) useProjectStore.getState().noteCodeRun(run.id);
      // On record for every writer and check from now on, cited [X n] (L-508).
      if (ran || timedOut) {
        useProjectStore.getState().noteRunRecord({
          id: run.id, stage_id: ctx.stage.id, stage_label: ctx.stage.short_label || ctx.stage.label, created_at: run.created_at,
          exit_code: run.exit_code, status: run.status, timed_out: timedOut, code: written.code.slice(0, 600), stdout: run.stdout.slice(0, 6_000),
        });
      }
      const recorded = ran && classification.stepStatus === 'succeeded' && run.exit_code === 0
        ? await recordRun(ctx, params.row, { id: run.id, stdout: run.stdout })
        : blockedWhy
          ? await recordBlockedRun(ctx, params.row, { runId: run.id, reason: blockedWhy })
          : { changes: {}, notes: [] };
      return done(key, {
        status: classification.stepStatus,
        blockKind: classification.blockKind,
        output: clip([output, ...recorded.notes].join('\n\n')),
        toolsUsed: ['model', 'sandbox'],
        changes: { sandbox_run_id: run.id, ...recorded.changes },
        sandboxLabel: classification.executionLabel,
        ...((classification.stepStatus === 'blocked' || timedOut) && blockedWhy ? setAsideFrom(recorded, params.row, blockedWhy) : {}),
        followUp: ran && classification.stepStatus === 'succeeded'
          ? { sandboxRunId: run.id, code: written.code, stdout: run.stdout, stderr: run.stderr, exitCode: run.exit_code }
          : undefined,
      });
    }

    case 'web': {
      // 20 Oct (Sean: "web search and source retrieval … with citations and
      // saved sources"). Only while the project's Web access is on; the
      // backend refuses otherwise. The search's own sources are saved, citing
      // this run; what Go reports is what was saved.
      if (ctx.project.web_access !== 'on') {
        return done(key, { status: 'failed', toolsUsed: [], changes: {}, output: "Web access is off for this project, so nothing was searched." });
      }
      const asked = typeof params.query === 'string' ? params.query.trim().slice(0, 400) : '';
      const query = asked.length >= 2 ? asked : `${ctx.stage.label}: ${ctx.project.objective}`.slice(0, 400);
      const found = await api.agentWebSearch(
        {
          inputs: inputsFrom(ctx.project),
          query,
          purpose: (ctx.step.rationale || ctx.stage.label).slice(0, MAX_PURPOSE),
          web_access: 'on',
          model: ctx.project.model,
          asked_by: 'go',
          stage: ctx.stage.label.slice(0, 200),
        },
        ctx.signal
      );
      // While the project holds account items the server writes the query itself, from
      // the person's own words (L-200), and may find nothing worth searching.
      const searched = found.query_used || query;
      if (!found.sources.length) {
        const unsearched = !!ctx.project.third_party?.length && !found.query_used && !!found.summary;
        return done(key, {
          status: 'failed',
          toolsUsed: ['web'],
          changes: {},
          output: unsearched ? found.summary : `Searched the web for "${searched}": no sources came back, so nothing was saved.`,
        });
      }
      const saved = await saveSources(ctx.project, found.sources, { query: searched, stageId: ctx.stage.id, agentRunId: ctx.run.id });
      await ctx.refresh?.();
      const names = found.sources.map((s) => s.title || s.url).join('; ');
      // Sources saved are a change to the project: the record says so, and
      // the no-progress guard counts them (Sean, 23 Oct: "Search the web —
      // done. No change to the project" after five sources were saved).
      return done(key, {
        status: 'succeeded', toolsUsed: ['web'], changes: saved.length ? { source_ids: saved.map((s) => s.id) } : {},
        output: `Searched the web for "${searched}". ${saved.length ? `Saved ${saved.length} new source${saved.length === 1 ? '' : 's'}` : 'Every source found was already saved'}: ${names}.\n\n${found.summary}`.slice(0, MAX_OUTPUT),
      });
    }

    case 'literature': {
      // The works are the ones the project already names: the stage whose
      // rows can be looked up. On that stage the result is saved; from any
      // other stage it is reported, and that stage is left as it is.
      const holder = ctx.template.stages.find((s) => itemSchemaFor(s).lookup && parseItems(ctx.bundles[s.id]?.versions.at(-1)?.content)?.length);
      // No works are named yet, or the planner asked for more than the list
      // has: the index is searched by topic instead (2 Oct). This used to end
      // "There is no list of works to look up yet."
      const asked = typeof params.query === 'string' ? params.query.trim() : '';
      const schema = holder ? itemSchemaFor(holder) : null;
      const rows = holder ? parseItems(ctx.bundles[holder.id]!.versions.at(-1)!.content)! : [];
      // Asked for more, but the list already has the works its stage asks
      // for: a search would only add rows nobody chose (4 Oct, production).
      const enough = Boolean(holder && schema && enoughWorksFound(holder, rows, schema));
      if (!holder || !schema || (asked && !enough)) return searchLiterature(ctx, key, asked || inputs.objective);
      const works = lookupQueries(rows, schema);
      if (enough && !works.length) {
        return done(key, {
          status: 'succeeded', toolsUsed: [], changes: {},
          output: `No new search was run: ${holder.label} already lists the works it needs, found in OpenAlex. What is left is yours — say what each work established and how it bears on the question, and remove any that do not belong.`,
        });
      }
      // Found, then read: each found source's abstract is judged against its
      // row before anything is handed to the user (5 Oct).
      const checked = await lookupAndVerify(ctx.project, rows, schema, ctx.signal);
      if (!checked) return done(key, { status: 'failed', output: 'There is nothing named to look up yet.', toolsUsed: [], changes: {} });
      const result = checked.lookup;
      const lines = [
        checked.message,
        ...checked.items
          .filter((i) => works.some((w) => w.id === i.id) && (i[schema.lookup!.recordField] ?? '').trim())
          .map((i) => `- ${(i[schema.lookup!.recordField] ?? '').slice(0, 300)}`),
        ...works.filter((w) => !checked.items.find((i) => i.id === w.id && (i[schema.lookup!.recordField] ?? '').trim())).map((w) => `- Not found: ${w.work.slice(0, 160)}`),
      ];
      let versionIds: string[] = [];
      if (holder.id === ctx.stage.id && result.found && ctx.appendStageVersion) {
        const created = await ctx.appendStageVersion(holder.id, holder.label, {
          content: serializeItems(checked.items),
          source_operation: 'literature_lookup',
          instruction: ctx.step.rationale || 'Go mode looked the works up and read their abstracts.',
          model: checked.verify ? ctx.project.model : '',
          mode: modeForStage(ctx.project, ctx.stage),
          change_summary: `Looked up in OpenAlex: ${result.found} found, ${result.notFound} not found${checked.verify ? `; ${checked.verify.supported} AI verified from the abstract` : ''}.`,
        });
        const id = (created as { id?: unknown } | null)?.id;
        if (typeof id === 'string') versionIds = [id];
      }
      return done(key, {
        status: 'succeeded', toolsUsed: checked.verify ? ['search', 'model'] : ['search'], changes: versionIds.length ? { version_ids: versionIds } : {},
        output: clip(lines.join('\n')),
      });
    }

    case 'draft':
    case 'revise': {
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      const head = ctx.bundles[ctx.stage.id]?.versions.at(-1)?.content ?? '';
      const revising = actionFor(key)!.performer === 'revise';
      const instruction = typeof params.instruction === 'string' ? params.instruction : '';
      // 20 Nov (Sean, warehouse rerun): one pass past the edit limit that only takes
      // out a note to the user. A note the splitter finds comes out in code, with no
      // model call; a version the model writes is saved only if it lost lines and
      // gained or changed none (`onlyRemoves`).
      const removalOnly = revising && params.removal_beyond_limit === true && !rendererHoldsItems(ctx.stage.renderer);
      // A reserved approval is never Go's to settle by "leaving it to Go" (28 Nov, Sean's
      // Northline, L-345): the question goes to the user, and no choice is recorded.
      const approvalLeft = typeof params.left_to_go === 'string' ? reservedApprovalAsked(ctx.template, params.left_to_go) : null;
      if (approvalLeft) {
        const question = String(params.left_to_go).slice(0, 1000);
        return done(key, {
          status: 'blocked', blockKind: 'needs_decision', toolsUsed: [], changes: {},
          output: `Not decided by Go: "${approvalLeft.criterion.label}" on ${approvalLeft.stage.label} is your approval to give. ${question}`,
          stop: { status: 'awaiting_decision', reason: question },
          needs: { kind: 'answer_question', question },
        });
      }
      if (removalOnly) {
        const cut = splitUserNote(head);
        if (cut.note && cut.body.trim() && onlyRemoves(head, cut.body)) {
          const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
            content: cut.body,
            source_operation: 'agent_revise',
            base_content: head,
            instruction: instruction || ctx.step.rationale || '',
            model: ctx.project.model,
            mode: modeForStage(ctx.project, ctx.stage),
            change_summary: `Go mode took out a note to you that was not part of the work, and changed nothing else. ${userNoteLine(cut.note)}`.slice(0, 1000),
          });
          const versionId = (created as { id?: unknown } | null)?.id;
          const reconfirmed = typeof versionId === 'string' ? await reconfirmApprovals(ctx, ctx.stage, versionId, cut.body) : [];
          return done(key, {
            status: 'succeeded', toolsUsed: [],
            changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
            output: [`Took out a note to you from ${ctx.stage.label}, in code; nothing else in the work changed.`, ...reconfirmed, userNoteLine(cut.note)].join(' '),
          });
        }
      }
      let routineKept: Awaited<ReturnType<typeof keptUnderRoutine>> = null;
      if (revising && instruction && !ctx.conflictAnswer) {
        const conflicts = await findInstructionConflicts({
          project: ctx.project, stageId: ctx.stage.id, instruction,
          headVersionId: ctx.bundles[ctx.stage.id]?.versions.at(-1)?.id ?? null,
          stage: { label: ctx.stage.label, instruction: ctx.stage.entry_prompt_hint },
        });
        if (conflicts.length) {
          routineKept = await keptUnderRoutine(ctx, instruction, conflicts);
          if (!routineKept) return askWhichTakesPriority(key, params, instruction, conflicts);
        }
      }
      // The instruction used to reach only the version's metadata, never the
      // model: "revise" was "regenerate with the old draft as context" (B0).
      // The chapters as saved, not the page's copy of them (10 Oct, email 6.2).
      const fresh = await readManuscript(ctx, ctx.stage);
      if (!fresh) return manuscriptMissing(key, ctx.stage, ctx.template);
      const stageVersions = ctx.bundles[ctx.stage.id]?.versions ?? [];
      // A long text takes a targeted revision as exact edits applied in code (L-372, 28 Nov, Sean's
      // Regge S2): nothing the instruction does not name can be lost. A revision the edits cannot
      // carry is rewritten as before, under the integrity check.
      if (revising && instruction && !rendererHoldsItems(ctx.stage.renderer) && head.length >= PATCH_FROM_CHARS && !removalOnly) {
        const asked = routineKept?.instruction ?? withAnswer(instruction, ctx.conflictAnswer);
        const patch = await api
          .patchEdit({ inputs: generationRequest(ctx.project, ctx.template, ctx.state, fresh, ctx.stage, head, asked).inputs, text: head, instruction: asked, stage_label: ctx.stage.label, model: ctx.project.model || undefined }, ctx.signal)
          .catch((e: unknown) => {
            if ((e as Error)?.name === 'AbortError') throw e;
            return null;
          });
        const applied = patch && !patch.rewrite_needed ? applyEdits(head, patch.edits) : null;
        if (applied && patch) {
          if (ctx.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
          const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
            content: applied,
            source_operation: 'agent_revise',
            base_content: head,
            instruction,
            model: ctx.project.model,
            mode: modeForStage(ctx.project, ctx.stage),
            change_summary: `Go mode: ${instruction} — edited in place (${patch.edits.length} exact edit${patch.edits.length === 1 ? '' : 's'}; nothing else changed)${patch.note ? `: ${patch.note}` : ''}`.slice(0, 1000),
          });
          const versionId = (created as { id?: unknown } | null)?.id;
          const reconfirmed = typeof versionId === 'string' ? await reconfirmApprovals(ctx, ctx.stage, versionId, applied) : [];
          return done(key, {
            status: 'succeeded', toolsUsed: ['model'],
            changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
            output: [`Revised ${ctx.stage.label} in place: ${patch.edits.length} exact edit${patch.edits.length === 1 ? '' : 's'}, every other line as it was${patch.note ? ` (${patch.note})` : ''}.`, ...reconfirmed].join(' '),
          });
        }
      }
      const keepIds = revising && stageVersions.length ? idRule(stageVersions.at(-1)!.version_number, head, removedByUser(stageVersions)) : '';
      const res = await api.generateStageArtifact(
        generationRequest(ctx.project, ctx.template, ctx.state, fresh, ctx.stage, revising ? head : '', revising ? withDerivation((routineKept?.instruction ?? withAnswer(instruction, ctx.conflictAnswer)) + keepIds, ctx.derived) : ''),
        ctx.signal
      );
      await keepWeb(ctx, res, ctx.stage);
      const generated = generationContent(ctx.stage, res, revising ? undefined : liveRuns(ctx.project));
      // A revised table keeps what a lookup, a run or the user established on
      // its rows: the model may not claim "Retrieved", so without this every
      // found work went back to "Suggested" (4 Oct, production).
      const before = revising && rendererHoldsItems(ctx.stage.renderer) ? parseItems(head) : null;
      const after = before ? parseItems(generated) : null;
      const joined = before && after ? serializeItems(carryUserFields(before, after, itemSchemaFor(ctx.stage))) : generated;
      if (!joined) {
        return done(key, { status: 'failed', output: 'The model returned nothing usable.', toolsUsed: ['model'], changes: {} });
      }
      const whole = await finishCutDraft(ctx, inputs, model, ctx.stage, joined, res.finish_reason);
      // 4 Nov (Sean, Lakeside): what the writer says to the user is a reply,
      // not the end of the document — taken off by the backend, and here from
      // a draft continued after a cut-off.
      const split = rendererHoldsItems(ctx.stage.renderer) ? { body: whole.content, note: '' } : splitUserNote(whole.content);
      const noteLine = userNoteLine([res.note_to_user, split.note].filter(Boolean).join(' '));
      // What the revision was asked includes the brief as changed since, and a
      // value a fact replaced is never put back (28 Nov, Sean, Alder and Redwood; L-327).
      const asked = revising && !before
        ? askedOfStage(instruction, ctx.project.facts, ctx.bundles[ctx.stage.id]?.versions.at(-1)?.created_at, ctx.loadEvents ? await ctx.loadEvents() : [])
        : null;
      const checked = asked
        ? await keptAndSupplied(ctx, head, split.body, asked.asked, supersededFactValues(ctx.project.facts, (ctx.project.inherited?.inForce ?? []).filter((r) => !r.exceptedBy).map((r) => r.fact.statement)), asked.rewrite, ctx.stage.id, asked.changed || instructionSetsValue(instruction))
        : { content: split.body, notes: [] };
      let content = checked.content;
      // The user's own latest version outranks an older fact it changed: a
      // revision that would put the fact's value back is not saved, and the
      // user is asked which is right (10 Oct, Sean: Go turned the Wednesday
      // invitation back into Thursday and called it verified).
      const headVersion = ctx.bundles[ctx.stage.id]?.versions.at(-1);
      // Nor one that brings back what the user removed, or renames an ID (12 Oct, Meridian).
      if (revising && headVersion && (!ctx.conflictAnswer || ctx.conflictAnswerRoutine)) {
        const ids = idChanges({ head, generated: content, removed: removedByUser(ctx.bundles[ctx.stage.id]?.versions ?? []) });
        content = withIdFormsKept(content, ids);
        if (hasIdChanges(ids)) {
          const question = idChangeQuestion(ctx.stage.label, headVersion.version_number, ids);
          return done(key, {
            status: 'blocked', blockKind: 'needs_decision', toolsUsed: ['model'], changes: { refused_text: content.slice(0, 20_000) },
            output: question, params: { ...params, conflict_question: true, routine_answer: idChangeDefault(headVersion.version_number) },
            stop: { status: 'awaiting_decision', reason: question },
            needs: { kind: 'answer_question', question },
          });
        }
      }
      if (revising && headVersion && USER_CHOSEN_OPERATIONS.has(headVersion.source_operation) && !ctx.conflictAnswer) {
        const reverted = revertsUserVersion({ facts: ctx.project.facts, userText: head, generated: content, userChosenAt: headVersion.created_at });
        if (reverted.length) {
          const values = reverted.map((r) => `${r.was} (yours) → ${r.now} (the accepted facts)`).join('; ');
          const question =
            `Your latest version of ${ctx.stage.label} (v${headVersion.version_number}) differs from the accepted facts: ${values}. ` +
            `I have not changed it. Which is right? If your version is, update the facts in Facts and requirements; if the facts are, say so and I will revise it.`;
          return done(key, {
            status: 'blocked', blockKind: 'needs_decision', toolsUsed: ['model'], changes: {},
            output: question, params: { ...params, conflict_question: true },
            stop: { status: 'awaiting_decision', reason: question },
            needs: { kind: 'answer_question', question },
          });
        }
      }
      if (removalOnly && !onlyRemoves(head, content)) {
        return done(key, {
          status: 'failed', toolsUsed: ['model'], changes: {},
          output: `Not saved: this pass was only allowed to take text out of ${ctx.stage.label}, and the revision also added or reworded text. The current version stays as it is.`,
        });
      }
      // A revision cut off at the length limit is never saved over the version it revised (L-371,
      // 28 Nov, Sean's Regge S2: v7 was saved cut mid-table, then continued as v8). A first draft
      // still is, so it can be continued.
      if (revising && whole.cut) {
        return done(key, {
          status: 'failed', toolsUsed: ['model'], changes: {},
          output: `The revision of ${ctx.stage.label} was cut off by the model's length limit, so it was not saved; v${headVersion?.version_number ?? '?'} stays as it is. Revise it in smaller steps, or name the part to change.`,
        });
      }
      if (ctx.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
        content,
        source_operation: revising ? 'agent_revise' : 'agent_draft',
        base_content: head,
        instruction: instruction || ctx.step.rationale || ctx.stage.entry_prompt_hint || '',
        model: res.model_used || ctx.project.model,
        mode: modeForStage(ctx.project, ctx.stage),
        change_summary: ((revising ? `Go mode: ${instruction || 'revised'}${checked.notes.length ? ` — ${checked.notes.join(' ')}` : ''}` : 'Go mode draft.') + (noteLine ? ` — ${noteLine}` : '')).slice(0, 1000),
        finish_reason: whole.finishReason,
      });
      const versionId = (created as { id?: unknown } | null)?.id;
      if (whole.cut) {
        return done(key, {
          status: 'failed', toolsUsed: ['model'],
          changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
          output: cutOffMessage(ctx.stage.label, content),
        });
      }
      // A question Go settled itself under the routine policy: the choice on
      // record, as when the user presses "Do whatever is best" (8 Nov).
      if (revising && typeof params.left_to_go === 'string' && typeof versionId === 'string') {
        const chosen = chosenFrom([res.note_to_user, split.note].filter(Boolean).join(' '));
        await recordFacts(ctx.project, [delegatedFact(params.left_to_go, chosen ?? `see ${ctx.stage.label}, the version saved with this choice`, { run_id: ctx.run.id, stage_id: ctx.stage.id, version_id: versionId })]).catch(() => undefined);
      }
      // Go's own new version leaves the approvals on the one before it (L-117).
      const reconfirmed = typeof versionId === 'string' ? await reconfirmApprovals(ctx, ctx.stage, versionId, content) : [];
      return done(key, {
        status: 'succeeded', toolsUsed: ['model'],
        // What changed, so the record can be checked against the project (SN-25).
        changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
        output: [`${revising ? 'Revised' : 'Drafted'} ${ctx.stage.label} — saved as a new version (${content.length.toLocaleString()} characters).${checked.notes.length ? ` ${checked.notes.join(' ')}` : ''}${routineKept ? ` ${routineKept.note}` : ''}`, ...reconfirmed, ...(noteLine ? [noteLine] : [])].join(' '),
        ...(routineKept ? { params: { ...params, ...routineKept.params } } : {}),
      });
    }

    case 'continue': {
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      const head = ctx.bundles[ctx.stage.id]?.versions.at(-1);
      if (!head?.content.trim()) {
        return done(key, { status: 'failed', output: 'There is no draft to continue.', toolsUsed: [], changes: {} });
      }
      // The same call as the page's "Continue writing" (use-stage-tools).
      const continued = await api.continueDocument(
        {
          inputs,
          incomplete_iteration: asIteration(head.content, head.version_number, ctx.project.mode),
          iteration_number: head.version_number + 1,
          model,
          web_access: webAccessOf(ctx.project),
        },
        ctx.signal
      );
      const { iteration } = continued;
      const continuedWeb = await keepWeb(ctx, continued, ctx.stage);
      const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
        content: iteration.output,
        source_operation: 'continuation',
        instruction: 'Continue from where the draft stopped.',
        model: iteration.model_used || ctx.project.model,
        mode: modeForStage(ctx.project, ctx.stage),
        change_summary: withWebLine(iteration.summary || 'Go mode continued the draft from where it was cut off.', continuedWeb),
        // Still cut off stays cut off, so "Continue writing" stays (31 Oct, Sean).
        finish_reason: continued.finish_reason === 'length' ? 'length' : null,
      });
      const versionId = (created as { id?: unknown } | null)?.id;
      const reconfirmed = typeof versionId === 'string' ? await reconfirmApprovals(ctx, ctx.stage, versionId, iteration.output) : [];
      return done(key, {
        status: 'succeeded', toolsUsed: ['model'],
        changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
        output: [`Continued ${ctx.stage.label} from where the draft was cut off — saved as a new version.`, ...reconfirmed].join(' '),
      });
    }

    case 'outline': {
      const f = ctx.facts?.outline;
      if (!f) return done(key, { status: 'failed', output: 'This stage does not hold an outline.', toolsUsed: [], changes: {} });
      if (f.namedSections > 0) {
        return done(key, { status: 'failed', output: 'There is already an outline; edit or regenerate it yourself.', toolsUsed: [], changes: {} });
      }
      // The same function "Generate the outline" calls (B2a), then committed
      // as a version straight away: something the user can approve or edit,
      // not a draft that exists only in this tab.
      // A derived outline (Research) is built from the stages already done,
      // by the same function the panel's own button calls; no model is asked.
      const derived = ctx.template.outline_stage === 'derived';
      const doc = await generateOutlineDraft({
        project: ctx.project, doc: f.doc, drafts: [], stageId: ctx.stage.id, agentRunId: ctx.run.id, template: ctx.template,
        governing: governingText(ctx.template.stages, ctx.stage.id, headContents(ctx.bundles)),
        // In the form the project's reader calls for; the user can lay it out the other way on the outline.
        ...(derived ? { derive: () => deriveOutlineItems(ctx.template, ctx.state, ctx.bundles, { form: defaultOutlineForm(ctx.template, ctx.project) }) } : {}),
      });
      if (countNamedSections(doc) < 2) {
        return done(key, {
          status: 'failed', toolsUsed: [], changes: {},
          output: derived
            ? 'The earlier stages have not produced enough to build an outline from yet.'
            : 'The outline came back with fewer than two named sections; nothing usable to approve.',
        });
      }
      const created = await commitOutlineVersion(f.artifact, doc, {
        sourceOperation: 'agent_outline',
        instruction: ctx.step.rationale || 'Go mode generated the outline.',
        changeSummary: 'Go mode: generated the outline.',
        model: ctx.project.model,
        mode: modeForStage(ctx.project, ctx.stage),
      });
      ctx.refresh?.();
      const named = countNamedSections(parseOutlineDocument(created.content));
      if (named < 2) {
        return done(key, { status: 'failed', output: `The outline came back with ${named} named section(s); nothing usable to approve.`, toolsUsed: derived ? [] : ['model'], changes: { version_ids: [created.id] } });
      }
      return done(key, {
        status: 'succeeded', toolsUsed: derived ? [] : ['model'], changes: { version_ids: [created.id] },
        output: `${derived ? 'Built an outline from the stages already done:' : 'Generated an outline of'} ${named} sections, saved as version ${created.version_number}: ${parseOutlineDocument(created.content).items.map((i, n) => `${n + 1}. ${i.title}`).join('; ')}. Approve it to draft against it.`,
      });
    }

    case 'sections': {
      const m = ctx.facts?.manuscript;
      if (!m) return done(key, { status: 'failed', output: 'There is nothing to write sections into yet — the outline has not been approved.', toolsUsed: [], changes: {} });
      if (m.pendingJobs.length) return done(key, { status: 'failed', output: 'Sections are already being written; wait for them first.', toolsUsed: [], changes: {} });
      if (key === 'draft_sections') {
        if (!m.approvedOutlineVersionId) return done(key, { status: 'failed', output: 'No approved outline to draft against.', toolsUsed: [], changes: {} });
        const ids = await enqueueDraftJobs({
          project: ctx.project, artifactId: m.artifact.id, stageId: ctx.stage.id, outline: m.outline,
          approvedOutlineVersionId: m.approvedOutlineVersionId, jobs: m.jobs, stageHint: ctx.stage.entry_prompt_hint, mode: modeForStage(ctx.project, ctx.stage),
        });
        if (!ids.length) return done(key, { status: 'failed', output: 'Every section is already written.', toolsUsed: [], changes: {} });
        return waitForSections(ctx, key, ids, 'Wrote');
      }
      if (!m.brief) return done(key, { status: 'failed', output: 'This stage has no revision brief.', toolsUsed: [], changes: {} });
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      const holderLabel = ctx.template.stages.find((s) => s.id === m.holderStageId)?.label ?? ctx.stage.label;
      const append = ctx.appendStageVersion;
      const ids = await enqueueRevisionJobs({
        project: ctx.project, artifactId: m.artifact.id, stageId: ctx.stage.id, outline: m.outline,
        approvedOutlineVersionId: m.approvedOutlineVersionId, brief: m.brief, stageHint: ctx.stage.entry_prompt_hint, mode: modeForStage(ctx.project, ctx.stage),
        jobs: await listProjectJobs(ctx.project.id).catch(() => []),
        saveSnapshot: (v) => append(m.holderStageId, holderLabel, v, undefined, { writtenFor: ctx.stage.id }),
      });
      if (!ids.length) return done(key, { status: 'failed', output: 'No written section to revise.', toolsUsed: [], changes: {} });
      return waitForSections(ctx, key, ids, 'Revised');
    }

    case 'apply': {
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      const head = ctx.bundles[ctx.stage.id]?.versions.at(-1);
      const findings = ctx.latestEvaluation?.findings ?? [];
      if (!head?.content.trim() || !findings.length) {
        return done(key, { status: 'failed', output: 'There are no findings on the current draft to apply.', toolsUsed: [], changes: {} });
      }
      let routineKept: Awaited<ReturnType<typeof keptUnderRoutine>> = null;
      if (!ctx.conflictAnswer) {
        const conflicts = await findInstructionConflicts({
          project: ctx.project, stageId: ctx.stage.id, instruction: findingsInstruction(findings), headVersionId: head.id,
          stage: { label: ctx.stage.label, instruction: ctx.stage.entry_prompt_hint },
        });
        if (conflicts.length) {
          const asked = findings.map((f) => f.summary).join('; ');
          routineKept = await keptUnderRoutine(ctx, asked, conflicts);
          if (!routineKept) return askWhichTakesPriority(key, params, asked, conflicts);
        }
      }
      let rev = await reviseWithFindings({
        project: ctx.project, content: head.content,
        findings: ctx.conflictAnswer
          ? [...findings, { id: 'priority', category: 'Priority', summary: 'Which takes priority, as the user decided', suggested_change: ctx.conflictAnswer }]
          : routineKept
            ? [...findings, { id: 'priority', category: 'Priority', summary: 'Which takes priority, under the routine-decision policy', suggested_change: routineKept.precedence }]
            : findings,
        source: 'the stage check', signal: ctx.signal, stageId: ctx.stage.id, agentRunId: ctx.run.id, mode: modeForStage(ctx.project, ctx.stage),
        // What the stage's writer read, carried first draft included (6 Dec, L-452).
        stageLabel: ctx.stage.label, digest: buildStageDigest(ctx.template, ctx.state, ctx.project, ctx.bundles, ctx.stage.id),
        // A table is revised as rows, by the generator that drafted it.
        ...(rendererHoldsItems(ctx.stage.renderer)
          ? { table: { stage: ctx.stage, request: async (instruction: string) => generationRequest(ctx.project, ctx.template, ctx.state, (await readManuscript(ctx, ctx.stage)) ?? ctx.bundles, ctx.stage, head.content, instruction) } }
          : {}),
      });
      // A revision cut off by the length limit is a shorter copy of a whole
      // text: saved, it would drop everything after the cut (2 Nov,
      // production: 13,504 words became 9,249 and the step said "succeeded").
      // A long text is revised in parts, so this is a short one that grew.
      if (rev.finishReason === 'length' && !rendererHoldsItems(ctx.stage.renderer)) {
        return done(key, {
          status: 'failed', toolsUsed: ['model'], changes: {},
          output: `The revision of ${ctx.stage.label} was cut off by the model's length limit, so it was not saved; v${head.version_number} stays as it is. Revise it in smaller steps, or ask Go to try again.`,
        });
      }
      // A quote of a cited version is that version's words, copied in code (L-480, the client's Willow Room: Go
      // applied a finding built on an older fact and the handoff quoted 9:00 a.m. as Draft notice v3, which says
      // 11:45 a.m.).
      const quoted = rendererHoldsItems(ctx.stage.renderer) ? null : fixCitedQuotes(rev.after, citedQuoteConflicts(ctx.template, ctx.bundles, ctx.stage.id, rev.after));
      if (quoted?.changed.length) rev = { ...rev, after: quoted.text };
      // Go's own apply, told apart from the user's Apply button in the history.
      const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, { ...appliedFindingsVersion(rev, ctx.project), source_operation: 'agent_apply' });
      const versionId = (created as { id?: unknown } | null)?.id;
      // The revision came back word for word: nothing was saved, and the findings stay open on the version they
      // judged (L-522, Cobalt Workshop: v2 and v3 were saved identical to v1 as "Applied from the stage check").
      if (versionId === head.id) {
        return done(key, {
          status: 'succeeded', toolsUsed: ['model'], changes: {},
          output: `Go's fix left the findings open: the revision of ${ctx.stage.label} came back word for word the same as v${head.version_number}, so no new version was saved.`,
        });
      }
      const reconfirmed = typeof versionId === 'string' ? await reconfirmApprovals(ctx, ctx.stage, versionId, rev.after) : [];
      // What was applied and what it changed, worked out here, so neither the
      // planner nor the user has to guess (19 Oct, Research › Method).
      return done(key, {
        status: 'succeeded', toolsUsed: ['model'],
        changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
        output: [
          `Applied ${findings.length} finding${findings.length === 1 ? '' : 's'} to ${ctx.stage.label} — saved as a new version${rev.parts ? `, revised in ${rev.parts.count} parts` : ''}.`,
          ...(rev.parts?.kept.length ? [`Part${rev.parts.kept.length === 1 ? '' : 's'} ${rev.parts.kept.join(', ')} came back cut off or empty and ${rev.parts.kept.length === 1 ? 'was' : 'were'} kept as before.`] : []),
          ...findings.slice(0, 4).map((f) => `Finding: ${f.summary.slice(0, 200)}`),
          `What changed:\n${describeVersionChange(versionChange(rev.before, rev.after, 6))}`,
          // What the writer said to the user is the step's, never the document's (20 Nov).
          ...(rev.note ? [userNoteLine(rev.note)] : []),
          ...(quoted?.changed.length ? [`Quoted word for word as cited: ${quoted.changed.join('; ')}.`] : []),
          ...(routineKept ? [routineKept.note] : []),
          ...reconfirmed,
        ].join('\n'),
        ...(routineKept ? { params: { ...params, ...routineKept.params } } : {}),
      });
    }

    case 'triage': {
      const r = ctx.facts?.review;
      if (!r || !r.routine.length) return done(key, { status: 'failed', output: 'No routine finding is left to decide.', toolsUsed: [], changes: {} });
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      // A row that only carries out what the user recorded is accepted in
      // code, with the fact as its reason; the model decides the rest (1 Nov).
      const recorded = recordedDecisions(r.routine, r.schema, decidedWords(ctx.project));
      const forModel = r.routine.filter((i) => !recorded.some((d) => d.id === i.id));
      const res = forModel.length
        ? await api.agentTriage(
            {
              inputs, state: ctx.digest,
              items: forModel.map((i) => Object.fromEntries(Object.entries(i).filter(([k, v]) => k !== 'status' && k !== 'reason' && typeof v === 'string')) as Record<string, string>),
              statuses: proposableStatuses(r.schema).map((s) => ({ value: s.value, label: s.label, requires_reason: Boolean(s.requiresReason) })),
              model,
            },
            ctx.signal
          )
        : { decisions: [], model_used: '' };
      // Only the routine rows, only the table's own statuses, a reason where
      // one is demanded — anything else leaves the row for the user.
      const { items, applied } = applyTriage(r.items, [...recorded, ...res.decisions.filter((d) => forModel.some((i) => i.id === d.id))], r.schema);
      if (!applied.length) return done(key, { status: 'failed', output: 'The model returned no usable decision.', toolsUsed: ['model'], changes: {} });
      const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
        content: serializeItems(items),
        source_operation: 'agent_triage',
        base_content: ctx.bundles[ctx.stage.id]?.versions.at(-1)?.content ?? '',
        instruction: ctx.step.rationale || 'Go mode decided the routine findings.',
        model: res.model_used || ctx.project.model,
        mode: modeForStage(ctx.project, ctx.stage),
        // Each finding Go could decide only because a fact of the user's settles it is named with that fact and
        // its severity (L-414, a client's Cedar Span: a Major finding left for the user was accepted among six,
        // and the timeline did not say why Go had the authority).
        change_summary: `Go mode decided ${applied.length} routine finding${applied.length === 1 ? '' : 's'}; ${r.material.length} left for you.${
          recorded.length
            ? ` ${recorded.map((d) => {
                const row = items.find((i) => i.id === d.id);
                return `${d.id}${row?.severity === 'major' ? ' (Major)' : ''} accepted because your recorded fact decides it${d.reason ? `: ${d.reason.replace(/^Carries out what you already decided:\s*/i, '')}` : ''}`;
              }).join('; ').slice(0, 900)}.`
            : ''
        }`,
      });
      const versionId = (created as { id?: unknown } | null)?.id;
      const decided = items.filter((i) => applied.includes(i.id)).map((i) => {
        const label = (r.schema.statuses ?? []).find((s) => s.value === i.status)?.label ?? i.status;
        const why = recorded.some((d) => d.id === i.id) && i.reason ? ` — ${String(i.reason).slice(0, 200)}` : '';
        return `${label}${i.severity === 'major' ? ' (Major)' : ''}: ${(i.finding ?? i.text ?? i.id).slice(0, 120)}${why}`;
      });
      return done(key, {
        status: 'succeeded', toolsUsed: ['model'],
        changes: { ...(typeof versionId === 'string' ? { version_ids: [versionId] } : {}), items_triaged: applied },
        output: `Decided ${applied.length} routine finding${applied.length === 1 ? '' : 's'}:\n${decided.map((d) => `- ${d}`).join('\n')}` +
          (r.material.length ? `\n\n${r.material.length} finding${r.material.length === 1 ? '' : 's'} would change the work and ${r.material.length === 1 ? 'is' : 'are'} left for you.` : ''),
      });
    }

    case 'propose': {
      const r = ctx.facts?.review;
      const asked = r ? proposeTargets(r.items, r.schema).length : 0;
      if (!r || !asked) return done(key, { status: 'failed', output: 'No row is left without a status or a proposal.', toolsUsed: [], changes: {} });
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      const res = await proposeStatuses({ project: ctx.project, items: r.items, schema: r.schema, state: ctx.digest, signal: ctx.signal });
      if (!res.applied.length) return done(key, { status: 'failed', output: 'The rows do not say enough to tell their status; they are left for you.', toolsUsed: ['model'], changes: {} });
      const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
        content: serializeItems(res.items),
        source_operation: 'agent_triage',
        base_content: ctx.bundles[ctx.stage.id]?.versions.at(-1)?.content ?? '',
        instruction: ctx.step.rationale || 'Go mode proposed a status for each row from its own text.',
        model: res.model_used || ctx.project.model,
        mode: modeForStage(ctx.project, ctx.stage),
        change_summary: `Go mode proposed a status for ${res.applied.length} row${res.applied.length === 1 ? '' : 's'}; they count once you confirm them.`,
      });
      const versionId = (created as { id?: unknown } | null)?.id;
      const lines = res.items.filter((i) => res.applied.includes(i.id)).map((i) => `${(r.schema.statuses ?? []).find((s) => s.value === i.status)?.label ?? i.status}: ${i.reason}`);
      return done(key, {
        status: 'succeeded', toolsUsed: ['model'],
        changes: { ...(typeof versionId === 'string' ? { version_ids: [versionId] } : {}) },
        output: `Proposed a status for ${res.applied.length} of ${asked} row${asked === 1 ? '' : 's'}, from what each row says. They count once you confirm them:\n${lines.map((l) => `- ${l}`).join('\n')}`,
      });
    }

    case 'recheck': {
      // 6 Oct: a stage a change reopened is repaired, not left recommending
      // what the change superseded. The project's current facts and brief
      // ride on the request (inputsFrom); the instruction says what changed
      // and what to keep.
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      const target = ctx.template.stages.find((s) => s.id === String(params.stage_id ?? ''));
      const st = target ? ctx.state.stages[target.id] : undefined;
      if (target?.renderer === 'long_form' && params.cut) return finishCutChapters(ctx, key, target);
      // What the user typed on the stuck card goes into the repair and is then
      // looked for in what it wrote (`chaptersNotLanded`, the leftover checks).
      const userNote = typeof params.user_note === 'string' ? params.user_note.trim() : '';
      const withUserNote = (reason: string) => (userNote ? `${reason.replace(/[.\s]+$/, '')}. The user says what to fix: ${userNote}` : reason);
      if (target?.renderer === 'outline' && st?.status === 'stale') return repairOutline(ctx, key, target, withUserNote(st.stale?.reason ?? 'something it relied on changed'));
      // 27 Nov: a reopened outreach stage is settled in code (`recheckOutreach`); approving and sending stay the user's.
      if (target?.renderer === 'outreach' && st?.status === 'stale') {
        const r = await recheckOutreach(ctx, target, (res) => keepWeb(ctx, res, target));
        return done(key, { status: r.status, output: r.output, toolsUsed: r.toolsUsed, changes: r.versionIds.length ? { version_ids: r.versionIds } : {} });
      }
      // An accepted correction is made in code, exactly as accepted, when its wording occurs once in the text (L-505,
      // the client's Cedar Span: Check dates accepted "four weekdays" → "four days", and nothing put it into Step dates).
      const corrections = Array.isArray(params.corrections)
        ? (params.corrections as { key?: unknown; old?: unknown; replacement?: unknown; from?: unknown }[])
            .filter((c) => typeof c?.old === 'string' && c.old.trim().length > 0)
            .map((c) => ({ key: String(c.key ?? ''), old: c.old as string, replacement: typeof c.replacement === 'string' ? c.replacement : null, from: String(c.from ?? '') }))
        : [];
      if (target && corrections.length && target.renderer === 'prose' && ctx.appendStageVersion && st?.status !== 'stale') {
        const headV = ctx.bundles[target.id]?.versions.at(-1);
        const fixed = headV ? applyCorrections(headV.content, corrections) : null;
        if (headV && fixed) {
          const from = [...new Set(corrections.map((c) => c.from).filter(Boolean))].join(' and ') || 'the check';
          const said = corrections.map((c) => (c.replacement !== null ? `"${c.old}" → "${c.replacement}"` : `took out "${c.old}"`)).join('; ');
          const created = await ctx.appendStageVersion(target.id, target.label, {
            content: fixed, source_operation: 'agent_revise', base_content: headV.content,
            instruction: `Make the corrections ${from} accepted, exactly as accepted: ${said}`.slice(0, 1_000),
            model: ctx.project.model, mode: modeForStage(ctx.project, target),
            change_summary: `Go mode: made the ${corrections.length === 1 ? 'correction' : `${corrections.length} corrections`} ${from} accepted — ${said}`.slice(0, 300),
          });
          const id = (created as { id?: unknown } | null)?.id;
          return done(key, {
            status: 'succeeded', toolsUsed: [],
            changes: { ...(typeof id === 'string' ? { version_ids: [id] } : {}), corrections_applied: corrections.map((c) => c.key).filter(Boolean) },
            output: `Made ${corrections.length === 1 ? 'the correction' : `the ${corrections.length} corrections`} ${from} accepted in ${target.label}, word for word and nothing else: ${said}. Saved as v${headV.version_number + 1}.`,
          });
        }
      }
      // L-63 (9 Oct): a finished stage whose measured requirement fails
      // ("Announcement: 100–140 words — 74 words") is repaired as well, not
      // only reported. It stays finished; the new version reopens what read it.
      const measuredFails = target ? unmetMeasurements(ctx, target.id) : [];
      // Only a limit is met by cutting; a result called verified without a
      // source is not (31 Oct, Sean: the two were asked as one garbled question).
      const limitFails = target ? unmetMeasurements(ctx, target.id, { limitsOnly: true }) : [];
      const evidenceFails = target ? unmetMeasurements(ctx, target.id, { evidenceOnly: true }) : [];
      // 11 Oct: a drafted stage still in progress too — shortening a brief
      // that is over its limit is routine, not the user's decision.
      const drafted = (ctx.bundles[target?.id ?? '']?.versions.length ?? 0) > 0;
      const measuredRepair = Boolean(params.measured) && (isDone(st?.status) || (st?.status === 'in_progress' && drafted)) && measuredFails.length > 0;
      // 12 Oct: findings a review carried forward as still unmet, under "handle them for me".
      const carriedRows = Array.isArray(params.carried) ? params.carried.filter((r): r is string => typeof r === 'string' && r.trim().length > 0) : [];
      const carriedRepair = !measuredRepair && carriedRows.length > 0 && (isDone(st?.status) || st?.status === 'in_progress') && drafted;
      if (!target || (st?.status !== 'stale' && !measuredRepair && !carriedRepair)) {
        return done(key, { status: 'failed', output: 'That stage is not waiting for a recheck.', toolsUsed: [], changes: {} });
      }
      // A rule a folder hands down that is in force here is still true (L-318).
      const superseded = supersededFactValues(ctx.project.facts, (ctx.project.inherited?.inForce ?? []).filter((r) => !r.exceptedBy).map((r) => r.fact.statement));
      const why = withUserNote(measuredRepair
        ? `measured in code and not met: ${measuredFails.join('; ')}`
        : carriedRepair && params.accepted_fixes && carriedRows.every((r) => r.startsWith('[went back for] '))
          // 17 Nov: the work Go went back to the manuscript for, done in the chapters it concerns.
          ? `do the work Go went back to ${target.label} for, in the sections it concerns: ${carriedRows.map((r) => `"${r.replace('[went back for] ', '')}"`).join('; ')}`
          : carriedRepair && params.accepted_fixes
          // 17 Nov: the review's accepted findings, carried into the chapters they concern.
          ? `carry into the text the findings the review accepted, each where it applies: ${carriedRows.map((r) => `"${r}"`).join('; ')}`
          : carriedRepair
            ? `a review carried forward, as still unmet: ${carriedRows.map((r) => `"${r}"`).join('; ')}`
            : st?.stale?.reason ?? 'something it relied on changed');
      // L-64 (9 Oct): a manuscript is repaired by revising its sections with
      // the reason, each against its current saved record (C9).
      // The original the brief keeps unchanged beside the reviewed version (L-522): closed as written, never rewritten.
      const keptOriginal = await keptAsOriginal(ctx, key, target);
      if (keptOriginal) return keptOriginal;
      if (target.renderer === 'long_form') return recheckManuscript(ctx, key, target, why, superseded, st?.status === 'stale' ? st.stale?.since : undefined);
      // 17 Nov: a stage reopened only because an earlier stage was saved again
      // is checked before it is rewritten. If nothing in it relied on what
      // changed, it is kept as it is.
      // 26 Nov (L-292): never for a stage that still states a value a fact replaced. Fact
      // changes reopen the stages that quote the old value, but a repair saved before them
      // reopens every later stage, and the check sees only that earlier stage's diff: it
      // could close a staffing schedule that still says March 3.
      const statesReplaced = leftoverValues(ctx.bundles[target.id]?.versions.at(-1)?.content ?? '', superseded).length > 0;
      // Nor for a stage a change to the brief or facts named since its current version (L-360): it is
      // rewritten for that reason, whatever the earlier stages that also changed did to it.
      const namedByChange = ctx.loadEvents ? reopenedByBriefChange(await ctx.loadEvents(), target.id, ctx.bundles[target.id]?.versions.at(-1)?.created_at) : false;
      // A draft waiting only for the user's approval is checked the same way (Phase 7 hand pass, L-483): the Parking
      // note, which a fact change left alone, was rewritten after an earlier stage's repair only to add "Approval
      // pending.", and its approval was asked again of a new version.
      if (st?.status === 'stale' && st.stale?.since && (isDone(st.stale.was) || st.stale.was === 'in_progress') && !measuredRepair && !carriedRepair && !userNote && !statesReplaced && !namedByChange) {
        const kept = await keptAfterCheck(ctx, key, target, why);
        if (kept) return kept;
      }
      const headVersion = ctx.bundles[target.id]?.versions.at(-1);
      const head = headVersion?.content ?? '';
      const before = rendererHoldsItems(target.renderer) ? parseItems(head) : null;
      // Every repair of a stage whose measurement fails is told the count, not
      // only a measured repair: on production two repairs of a reopened Output
      // were not, and left the announcement at 99 words of 100–140 (9 Oct).
      // A limit on one part ("Executive update: at most 100 words") is met by
      // revising that part alone; the rest is put back in code, unchanged
      // (14 Oct, ASPEN: the whole pack was cut to fit the update's limit).
      // Only when every failing measurement is such a part: a result called
      // calculated without a run is fixed wherever it is (L-118).
      const fittable = measuredFails.length && !before ? failingParts(ctx, target, head) : [];
      const parts = fittable.length === measuredFails.length ? fittable : [];
      const partNames = parts.map((r) => `"${r.subject}"`).join(' and ');
      const measuredLine = parts.length
        ? ` MEASURED IN CODE AND NOT MET: ${measuredFails.join('; ')}. Revise ONLY the ${partNames} section so it is met — the count is made in code (${COUNTING_RULE}) on that section alone, so count exactly and leave a margin. Keep its heading and every fact it must state. Every other section is put back exactly as it is, so do not change them. Add nothing new.`
        : measuredFails.length
          ? ` MEASURED IN CODE AND NOT MET: ${measuredFails.join('; ')}. Revise so each is met — the count is made in code (${COUNTING_RULE}), so count exactly and leave a margin — and keep everything else the brief asks for: every required section, label and fact. Add nothing new.`
          : '';
      // The rows already decided are named, to be returned as they are (13 Oct).
      const decidedLine = before?.some((r) => r.status)
        ? ` DECIDED ROWS — return each of these exactly as it is, with its id, text, status and reason: ${before.filter((r) => r.status).map((r) => r.id).join(', ')}. Add a row only for a new problem; never drop or renumber one.`
        : '';
      // 18 Oct (Sean, Summit): a conclusion drawn from a corrected figure
      // ("despite higher revenue") holds no old value for `leftoverValues` to
      // find. One call names those sentences, only when a fact replaced
      // something; the repair must change each, checked in code below.
      const claims = before || measuredRepair ? [] : await dependentClaimsFor(ctx.project, target.label, head, ctx.signal);
      const leftToGo = isDelegatedWhy(why);
      // The user's answer to "which is right" goes with the repair (1 Dec second pass, Copper Fern: "The facts
      // are right" was not passed on, and the same question came back after every answer).
      const instruction = withAnswer(recheckInstruction(target.label, why, superseded, before ? 'table' : 'prose') + (leftToGo ? DELEGATED_RULE : '') + measuredLine + decidedLine + claimsInstruction(claims) + (headVersion ? idRule(headVersion.version_number, head, removedByUser(ctx.bundles[target.id]?.versions ?? [])) : ''), ctx.conflictAnswer);
      const fresh = await readManuscript(ctx, target);
      if (!fresh) return manuscriptMissing(key, target);
      // A head the model cut off is finished first, so the repair starts from
      // the whole text rather than rewriting a stub (31 Oct, Sean: the second
      // repair of the book started from the first one's cut-off version).
      const base = !before && headVersion?.finish_reason === 'length'
        ? (await finishCutDraft(ctx, inputs, model, target, head, 'length')).content
        : head;
      // A text too long to write back in one call is revised a part at a time
      // and joined in code (31 Oct, Sean: a 60,000-word book against a
      // ceiling of about 9,000 words, cut off twice before Go stopped).
      const chunks = !before && !parts.length && needsParts(base) ? splitIntoParts(base) : [];
      const outline = chunks.length > 1 ? headingOutline(base) : '';
      let partsKept: number[] = [];
      let checkedPartsNote = '';
      // Only the first attempt may search: a retry fixes what it wrote, not what it knew.
      let searched = false;
      const attemptInParts = async (text: string) => {
        const results: { text: string; note: string | null; kept: boolean; res: Awaited<ReturnType<typeof api.generateStageArtifact>> | null }[] = new Array(chunks.length);
        // The part that reports on the rest goes last, against what the others became (5 Nov).
        const reads = partThatReads(chunks);
        const first = reads === 0 ? 1 : 0;
        const revisePart = async (i: number, whole = '') => {
          const built = generationRequest(ctx.project, ctx.template, ctx.state, fresh, target, chunks[i], text + partInstruction(i, chunks.length, outline));
          const request = whole ? { ...built, whole_text: whole, digest: { ...built.digest, manuscript: '' } } : built;
          // The first part of the first attempt may search; the rest use what is saved.
          const res = await api.generateStageArtifact(searched || i !== first ? { ...request, web_access: 'off' } : request, ctx.signal);
          if (i === first) await keepWeb(ctx, res, target);
          const { note, body } = splitChangeNote(generationContent(target, res));
          // A part still cut off, or returned empty, is kept as it was rather
          // than saved half-written; the step says which.
          const kept = !body.trim() || res.finish_reason === 'length';
          results[i] = { text: kept ? chunks[i] : body, note: kept ? null : note, kept, res };
        };
        await revisePart(first);
        searched = true;
        const others = chunks.map((_, i) => i).filter((i) => i !== first && i !== reads);
        for (let next = 0; next < others.length; next += PART_CONCURRENCY) {
          await Promise.all(others.slice(next, next + PART_CONCURRENCY).map((i) => revisePart(i)));
        }
        await revisePart(reads, joinParts(chunks.map((c, i) => results[i]?.text ?? c)));
        partsKept = results.flatMap((r, i) => (r.kept ? [i + 1] : []));
        const notes = results.map((r) => r.note?.trim()).filter((n): n is string => Boolean(n));
        const joined = joinParts(results.map((r) => r.text));
        const last = results.find((r) => r.res)?.res ?? null;
        // Every part's note to the user, not only the first's: a choice is said where it was made.
        const said = results.map((r) => r.res?.note_to_user?.trim()).filter(Boolean).join(' ');
        const res = { ...(last ?? ({} as Awaited<ReturnType<typeof api.generateStageArtifact>>)), finish_reason: 'stop', ...(said ? { note_to_user: said } : {}) };
        return { res, content: notes.length ? `What changed: ${notes.join(' ')}\n\n${joined}` : joined };
      };
      const attempt = async (text: string) => {
        if (chunks.length > 1) return attemptInParts(text);
        const request = generationRequest(ctx.project, ctx.template, ctx.state, fresh, target, base, text);
        const res = await api.generateStageArtifact(searched ? { ...request, web_access: 'off' } : request, ctx.signal);
        searched = true;
        await keepWeb(ctx, res, target);
        const generated = generationContent(target, res);
        const after = before ? withoutRevisionNotes(parseItems(generated)) : null;
        // A decided finding on a value a later fact replaced is kept, marked superseded (17 Oct, 20→12).
        const content = before && after
          ? serializeItems(markSuperseded(restoreDecided(before, carryUserFields(before, after, itemSchemaFor(target))), replacedValues(ctx.project.facts), isTriageTable(itemSchemaFor(target))))
          : parts.length ? onlyParts(head, generated, parts) : generated;
        return { res, content };
      };
      let { res, content } = await attempt(instruction);
      // A repair that still states a value the user changed is not a repair
      // (Sean, 7 Oct: "the final announcement still displayed November 12 and
      // $12"). Checked in code; one more try names what was left behind.
      // A decided row is put back exactly as it was (`restoreDecided`), so it
      // is not checked: it records what was found then (14 Oct, JUNIPER: a
      // review row quoting version 1 failed a repair that could not change it).
      const leftoverIn = (text: string) => {
        const rows = before ? parseItems(text) : null;
        // What the whole text works out counts, decided rows included: a
        // figure equal to an old value is its own there (2 Nov, photography).
        return leftoverMentions(rows ? serializeItems(rows.filter((r) => !isSuperseded(r) && !before!.some((b) => b.status && b.id === r.id))) : text, superseded, { derivedIn: text });
      };
      let leftover = content ? leftoverIn(content) : [];
      if (content && leftover.length) {
        ({ res, content } = await attempt(
          `${instruction} YOUR PREVIOUS ATTEMPT STILL STATED AS CURRENT: ${namedLeftovers(leftover).map((l) => l.text).join('; ')}. Replace each where it stands for what the fact changed. A different figure that only equals an old value — a result worked out from current figures — may stay, with its working shown beside it. Where the text records history, keep it there under its kind: superseded (was in force, now replaced), a correction (keeps its own reporting date), or declined (a request or proposal never adopted — never called superseded).`
        ));
        leftover = content ? leftoverIn(content) : [];
      }
      let staleClaims = content ? claimsStillIn(content, claims) : [];
      if (content && staleClaims.length) {
        ({ res, content } = await attempt(
          `${instruction} YOUR PREVIOUS ATTEMPT KEPT THESE SENTENCES WORD FOR WORD, though they no longer follow: ${staleClaims.map((c) => `"${c.quote}"`).join('; ')}. Rewrite or remove each.`
        ));
        leftover = content ? leftoverIn(content) : [];
        staleClaims = content ? claimsStillIn(content, claims) : [];
      }
      // A task the user has said is done, still marked open (28 Nov, Sean, Northline; L-358): the brief's
      // "Leave it open" kept "Verify entity names | Open" after counsel had verified them.
      const stillOpen = content && !before ? doneStillOpen(content, usersOwnFacts(ctx.project.facts)) : [];
      if (stillOpen.length) {
        ({ res, content } = await attempt(
          `${instruction} YOUR PREVIOUS ATTEMPT STILL MARKS AS OPEN WHAT THE USER HAS RECORDED AS DONE: ${stillOpen.map((s) => `"${s.task}" (${s.status}) — the user's fact: "${s.fact}"`).join('; ')}. Mark each done, and say it is done wherever the text says it is open: the brief's "leave it open" described where the work started.`
        ));
        leftover = content ? leftoverIn(content) : [];
        staleClaims = content ? claimsStillIn(content, claims) : [];
      }
      // The model's own working in the text is taken out now; left in, the save is refused (7 Nov).
      const stray = content ? strayWorkingText(content) : [];
      if (content && stray.length) {
        ({ res, content } = await attempt(
          `${instruction} YOUR PREVIOUS ATTEMPT LEFT YOUR WORKING IN THE TEXT: ${describeWorkingText(stray)}. Give only the finished text: remove each, and state every correct figure once.`
        ));
        leftover = content ? leftoverIn(content) : [];
        staleClaims = content ? claimsStillIn(content, claims) : [];
      }
      // A measured repair is measured again, in code; one more try names the count.
      // Every repair is measured on its new text, not only a measured one (12 Oct, Diligence).
      let stillUnmet = content ? unmetMeasurementsOf(ctx, target, content) : [];
      if (content && stillUnmet.length) {
        ({ res, content } = await attempt(`${instruction} YOUR PREVIOUS ATTEMPT MEASURED: ${stillUnmet.join('; ')}. Fix exactly that.`));
        stillUnmet = content ? unmetMeasurementsOf(ctx, target, content) : [];
        // Judged on this text, not the one before it (9 Nov, production: a line the
        // final attempt took out was still reported as there, and the repair failed).
        leftover = content ? leftoverIn(content) : [];
        staleClaims = content ? claimsStillIn(content, claims) : [];
      }
      // Shortening to meet a limit cuts words, never a heading or every timing
      // under one (17 Oct, Sean, FIELDGUIDE: the curriculum lost its timed
      // activities). One more try names what went; if it still goes, nothing
      // is saved and the trade-off is the user's — a decision, not a failed try.
      let dropped = content && limitFails.length && !before ? structureDropped(head, content) : [];
      if (dropped.length) {
        ({ res, content } = await attempt(`${instruction} YOUR PREVIOUS ATTEMPT DROPPED ${dropped.join(', ')}. Keep every heading and the timings under them; shorten by tightening the prose instead.`));
        stillUnmet = content ? unmetMeasurementsOf(ctx, target, content) : [];
        dropped = content ? structureDropped(head, content) : [];
        leftover = content ? leftoverIn(content) : [];
        staleClaims = content ? claimsStillIn(content, claims) : [];
      }
      if (dropped.length) {
        const { question, questions } = cutToFitQuestions({
          label: target.label,
          kept: headVersion ? `v${headVersion.version_number}` : 'the saved version',
          limits: limitFails, dropped, evidence: evidenceFails,
        });
        return done(key, {
          status: 'blocked', blockKind: 'needs_decision', toolsUsed: ['model'], changes: {},
          output: question, stop: { status: 'awaiting_decision', reason: question }, needs: { kind: 'answer_question', question, questions },
        });
      }
      if (!content) {
        return done(key, { status: 'failed', output: 'The model returned nothing usable.', toolsUsed: ['model'], changes: {} });
      }
      // A repair the model cut off is continued before it is saved, and is
      // never marked complete while it is still cut (12 Oct, Diligence: v4
      // stopped halfway through Q11 and the stage read as done).
      const whole = chunks.length > 1
        ? { content, cut: false, continued: false, finishReason: 'stop' as string | null }
        : await finishCutDraft(ctx, inputs, model, target, content, res.finish_reason);
      content = whole.content;
      // 4 Nov (Sean, Lakeside): what the writer says to the user is a reply,
      // never the end of the document.
      const userSplit = before ? { body: content, note: '' } : splitUserNote(content);
      content = userSplit.body;
      const recheckNote = userNoteLine([res.note_to_user, userSplit.note].filter(Boolean).join(' '));
      if (partsKept.length) {
        checkedPartsNote = `Part${partsKept.length === 1 ? '' : 's'} ${partsKept.join(', ')} of ${chunks.length} could not be revised within the length limit and ${partsKept.length === 1 ? 'is' : 'are'} kept as ${partsKept.length === 1 ? 'it was' : 'they were'}.`;
      }
      // What the recheck dropped without being asked is put back (14 Oct, Sean,
      // workshop: the recheck after a time change dropped "Confirm 12 attendees",
      // the greeting and the sign-off) — never a line stating a replaced value.
      // Not when it was shortening to meet a limit: what went is what was asked.
      const asked = before || measuredFails.length ? null : askedOfStage(why, ctx.project.facts, headVersion?.created_at, ctx.loadEvents ? await ctx.loadEvents() : []);
      // A recheck after a change: what the change moved is not put back (L-403, Cedar Span's Dec 8 row).
      const checked = asked ? await keptAndSupplied(ctx, head, content, asked.asked, superseded, asked.rewrite, target.id, asked.changed || instructionSetsValue(why)) : { content, notes: [] as string[] };
      content = checked.content;
      if (whole.continued || checked.notes.length) stillUnmet = unmetMeasurementsOf(ctx, target, content);
      // A repair does not undo the user's own latest version either (10 Oct),
      // nor bring back what they removed, nor rename an ID (12 Oct, Meridian).
      if (headVersion && (!ctx.conflictAnswer || ctx.conflictAnswerRoutine)) {
        const ids = idChanges({ head, generated: content, removed: removedByUser(ctx.bundles[target.id]?.versions ?? []) });
        content = withIdFormsKept(content, ids);
        if (hasIdChanges(ids)) {
          const question = idChangeQuestion(target.label, headVersion.version_number, ids);
          // Marked, so the answer reaches the next repair: it was not, and the
          // same question came back after every answer (25 Oct).
          return done(key, {
            status: 'blocked', blockKind: 'needs_decision', toolsUsed: ['model'], changes: { refused_text: content.slice(0, 20_000) },
            params: { conflict_question: true, routine_answer: idChangeDefault(headVersion.version_number) },
            output: question, stop: { status: 'awaiting_decision', reason: question }, needs: { kind: 'answer_question', question },
          });
        }
      }
      // Asked once: the answer is the user's word, carried into the repair above (as on the revise path).
      if (headVersion && USER_CHOSEN_OPERATIONS.has(headVersion.source_operation) && !ctx.conflictAnswer) {
        const reverted = revertsUserVersion({ facts: ctx.project.facts, userText: head, generated: content, userChosenAt: headVersion.created_at });
        if (reverted.length) {
          const values = reverted.map((r) => `${r.was} (yours) → ${r.now} (the accepted facts)`).join('; ');
          const question =
            `Your latest version of ${target.label} (v${headVersion.version_number}) differs from the accepted facts: ${values}. ` +
            `I have not changed it. Which is right? If your version is, update the facts in Facts and requirements; if the facts are, say so and I will revise it.`;
          return done(key, {
            status: 'blocked', blockKind: 'needs_decision', toolsUsed: ['model'], changes: {},
            output: question, params: { ...params, conflict_question: true },
            stop: { status: 'awaiting_decision', reason: question }, needs: { kind: 'answer_question', question },
          });
        }
      }
      // Under "handle them for me", the routine findings a recheck raised are
      // decided with it, as Go decides them on the stage it stands on (13 Oct,
      // screenplay: four new Continuity findings sat "not looked at" until
      // the objective check, three stages on, said the work was not finished).
      const tableSchema = itemSchemaFor(target);
      const triaged: string[] = [];
      if (before && isTriageTable(tableSchema) && ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle') {
        const rows = parseItems(content) ?? [];
        const facts = decidedWords(ctx.project);
        const { routine: all } = splitUntriaged(rows, tableSchema, facts);
        // What carries out the user's own recorded decision is accepted in code (1 Nov).
        const recorded = recordedDecisions(all, tableSchema, facts);
        if (recorded.length) {
          const r = applyTriage(rows, recorded, tableSchema);
          rows.splice(0, rows.length, ...r.items);
          content = serializeItems(r.items);
          triaged.push(...r.applied);
        }
        const routine = all.filter((i) => !recorded.some((d) => d.id === i.id));
        if (routine.length) {
          const t = await api.agentTriage(
            {
              inputs, state: ctx.digest,
              items: routine.map((i) => Object.fromEntries(Object.entries(i).filter(([k, v]) => k !== 'status' && k !== 'reason' && typeof v === 'string')) as Record<string, string>),
              statuses: proposableStatuses(tableSchema).map((s) => ({ value: s.value, label: s.label, requires_reason: Boolean(s.requiresReason) })),
              model,
            },
            ctx.signal
          ).catch(() => null);
          if (t) {
            const r = applyTriage(rows, t.decisions.filter((d) => routine.some((i) => i.id === d.id)), tableSchema);
            content = serializeItems(r.items);
            triaged.push(...r.applied);
          }
        }
      }
      // The note is the version's record, not part of the document (13 Oct,
      // Sean's PINE pack: "Measured in code: … 159 words" saved at the top of
      // the pack was read back as a 159-word draft competing with the 98-word one).
      const note = before ? { note: null, body: content } : splitChangeNote(honestChangeNote(content, measuredValues(ctx, target, content)));
      content = note.body;
      // A review's decided findings about an earlier text of the stage it reviews are read again
      // against that stage as it is now (L-374, 28 Nov, Sean's Regge S2: "The bibliography is cut after
      // BahrDittrich2009" stood through the restored, complete manuscript, and Go went back for it).
      // One that no longer applies is set aside with the words that show it; the rest stand as decided.
      let noLongerApply = 0;
      if (before && effectiveRenderer(target) === 'review') {
        const reviewed = reviewedStage(ctx.template, target);
        const ownHead = ctx.bundles[target.id]?.versions.at(-1);
        // Chapters are read as they are now, by the saved version that holds them (L-478): Drafting's head was a
        // copy from before Editing, and the findings were judged against the text Editing had replaced.
        const chapters = reviewed?.renderer === 'long_form' ? deliverableDocument(ctx.template, ctx.bundles) : null;
        const liveNamed = chapters ? chapters.version ? { stage: chapters.stage, version: chapters.version } : chapters.named ?? versionsHolding(ctx.template, ctx.bundles, chapters.text)[0] ?? null : null;
        const reviewedHead = chapters
          ? {
              content: chapters.text,
              version_number: liveNamed?.version.version_number ?? 0,
              // Unsaved chapters date from the newest saved one: no saved text, no newer change to judge against.
              created_at: liveNamed?.version.created_at ?? ctx.template.stages.filter((s) => s.renderer === 'long_form').map((s) => ctx.bundles[s.id]?.versions.at(-1)?.created_at ?? '').sort().at(-1) ?? '',
            }
          : reviewed ? ctx.bundles[reviewed.id]?.versions.at(-1) : undefined;
        const readLabel = chapters && liveNamed ? liveNamed.stage.label : reviewed?.label;
        if (reviewed && reviewedHead?.content?.trim() && ownHead && reviewedHead.created_at > ownHead.created_at) {
          const rows = parseItems(content) ?? [];
          // Undecided findings carried from the review's last version are read too (L-479): a major one about a
          // passage the user's answer had cut stayed open, and Go asked whether it "counts as resolved".
          const decided = findingsToRecheck(rows, parseItems(ownHead.content));
          if (decided.length) {
            const res2 = await api
              .findingsStillApply({ stage_label: readLabel ?? reviewed.label, text: reviewedHead.content.slice(0, 400_000), findings: decided.map((r) => ({ id: r.id, text: carriedText(r).slice(0, 4_000) })), model: ctx.project.model || undefined }, ctx.signal)
              .catch((e: unknown) => {
                if ((e as Error)?.name === 'AbortError') throw e;
                return null;
              });
            const resolved = new Map((res2?.resolved ?? []).map((r) => [r.id, r.quote]));
            if (resolved.size) {
              const readAs = reviewedHead.version_number ? `${readLabel ?? reviewed.label} v${reviewedHead.version_number}` : `${reviewed.label} as it is now`;
              content = serializeItems(rows.map((r) => (resolved.has(r.id) ? { ...r, superseded_by: `No longer applies to ${readAs}: “${resolved.get(r.id)!.slice(0, 300)}”` } : r)));
              noLongerApply = resolved.size;
            }
          }
        }
      }
      // A repair cut off at the length limit is never saved over the version it repairs (L-371).
      if (whole.cut && head.trim()) {
        return done(key, {
          status: 'failed', toolsUsed: ['model'], changes: {},
          output: `The repair of ${target.label} was cut off by the model's length limit, so it was not saved; the current version stays, and ${target.label} stays reopened. Repair it in smaller steps, or name the part to change.`,
        });
      }
      if (ctx.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      const created = await ctx.appendStageVersion(target.id, target.label, {
        content,
        source_operation: 'agent_revise',
        base_content: head,
        instruction,
        model: res.model_used || ctx.project.model,
        mode: modeForStage(ctx.project, target),
        change_summary: `Repaired after a change: ${why}${note.note ? ` — ${note.note}` : ''}${checked.notes.length ? ` ${checked.notes.join(' ')}` : ''}${checkedPartsNote ? ` ${checkedPartsNote}` : ''}${recheckNote ? ` — ${recheckNote}` : ''}`.slice(0, 1000),
        finish_reason: whole.finishReason,
      });
      const versionId = (created as { id?: unknown } | null)?.id;
      if (whole.cut) {
        return done(key, {
          status: 'failed', toolsUsed: ['model'],
          changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
          output: `${cutOffMessage(target.label, content)} ${target.label} stays reopened.`,
        });
      }
      // The choice on record, so the next check and draft read it as decided (5 Nov).
      if (leftToGo && typeof versionId === 'string') {
        const chosen = chosenFrom([res.note_to_user, userSplit.note].filter(Boolean).join(' '));
        await recordFacts(ctx.project, [delegatedFact(delegatedQuestion(why), chosen ?? `see ${target.label}, the version saved with this choice`, { run_id: ctx.run.id, stage_id: target.id, version_id: versionId })]).catch(() => undefined);
      }
      // Closed again only when its own requirements hold; a reserved approval
      // stays the user's, and the stage stays reopened until they give it.
      // The context was read before this save, so its measurements are of the
      // old text: they are taken from the new one (L-63).
      let evaluation = withFreshMeasurements(evaluateStage(ctx.template, target.id, ctx.context), measureStageContent(ctx.project, ctx.template, target, content).length > 0, stillUnmet);
      // Approvals are read against the version just saved: one given on the old text no longer stands (L-362).
      if (typeof versionId === 'string') evaluation = withApprovalsOnVersion(evaluation, ctx.project, target, ctx.bundles[target.id]?.versions ?? [], { id: versionId, content, source_operation: 'agent_revise' });
      const actor = stageMoveActor(ctx.run.policy, ctx.approvedByUser);
      if (staleClaims.length && !leftover.length) {
        return done(key, {
          status: 'failed', toolsUsed: ['model'],
          changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
          output: `Couldn't finish repairing ${target.label}: the new version still says ${staleClaims.map((c) => `"${c.quote}"`).join('; ')}, which no longer follows from the current facts. It is saved, so you can see it, and the stage stays reopened; edit those sentences or ask Go to try again.`,
        });
      }
      if (leftover.length) {
        // The line that states it, then the fact: the fact alone was read as
        // the sentence rejected (2 Nov, Sean, photography workshop).
        const named = namedLeftovers(leftover).map((l) => `${l.text} (the fact now: "${l.value.now}")`).join('; ');
        return done(key, {
          status: 'failed', toolsUsed: ['model'],
          changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
          output: `Couldn't finish repairing ${target.label}: the new version still gives ${named}. Lines that record an old value as superseded are history and are kept; these state it as current. It is saved, so you can see it, and the stage stays reopened; edit those lines or ask Go to try again.`,
        });
      }
      // A measured repair of a finished stage: it stays finished, and is
      // judged by the count made in code on what was saved.
      if (measuredRepair) {
        const changes = typeof versionId === 'string' ? { version_ids: [versionId] } : {};
        return stillUnmet.length
          ? done(key, {
              status: 'failed', toolsUsed: ['model'], changes,
              output: `Couldn't meet the measured requirement on ${target.label}: the new version measures ${stillUnmet.join('; ')}. It is saved, so you can see it; edit it, or ask Go to try again.${wholeLimitMayBeAPart(stillUnmet) ? ' If this limit is for one part of the work rather than all of it, say which part, and only that part is counted (L-319).' : ''}`,
            })
          : done(key, {
              status: 'succeeded', toolsUsed: ['model'], changes,
              output: [
                `Repaired ${target.label} so that ${measuredValues(ctx, target, content).join('; ')} — measured in code on the saved text (${COUNTING_RULE}).${parts.length ? ` Only the ${partNames} section was revised; every other section is unchanged.` : ''} Saved as a new version; the earlier one is kept${isDone(st?.status) ? ', and the stages that read it are reopened for a recheck' : ''}.`,
                ...(typeof versionId === 'string' ? await reconfirmApprovals(ctx, target, versionId, content) : []),
              ].join(' '),
            });
      }
      // The repaired version is checked before anything is re-confirmed or closed (L-407, a client's Birch
      // Studio: v5 was marked complete 17 s before its check; Cedar Span: a routine approval was
      // re-confirmed on v2 with only v1 checked). A check that finds it wanting leaves the stage reopened,
      // with the check on the version, for the next repair.
      const savedNumber = typeof versionId === 'string' ? (ctx.bundles[target.id]?.versions.at(-1)?.version_number ?? 0) + 1 : 0;
      // Not a findings or assessment table: its new rows are decided next, by triage, and a check before
      // that only says they are undecided (3 Dec production pass, Cedar Span's Check dates).
      const repairCheck = typeof versionId === 'string' && ctx.recordStageEvaluation && target.renderer !== 'review' && target.renderer !== 'assess'
        ? await checkVersion(ctx, target, { id: versionId, content, version_number: savedNumber }).catch(() => null)
        : null;
      if (repairCheck?.says) {
        return done(key, {
          status: 'succeeded', toolsUsed: ['model'],
          changes: { version_ids: [versionId as string], stage_closed: false },
          output: [`Repaired ${target.label} (${why}) — saved as v${savedNumber} and checked: ${repairCheck.says}. It stays reopened until a version passes its check.`,
            ...(recheckNote ? [recheckNote] : [])].join(' '),
        });
      }
      // Approvals are re-confirmed before the stage is judged closed: one that
      // is routine, and the only thing keeping it open, is checked against the
      // new version and committed — never left for another repair that cannot
      // tick it (2 Nov, prod, Requirements).
      const recommitted: string[] = [];
      const routineOpen = ctx.project.routine_decisions !== 'handle' || !ctx.commitCriterion ? [] : evaluation.unmet.filter((c) => c.blocking && c.manual && target.exit_criteria.find((x) => x.id === c.id)?.authority === 'delegable').map((c) => c.id);
      const reconfirmed = typeof versionId === 'string' && !measuredRepair
        ? await reconfirmApprovals(ctx, target, versionId, content, routineOpen, recommitted)
        : [];
      if (!evaluation.canAdvance && recommitted.length) {
        const unmet = evaluation.unmet.filter((c) => !recommitted.includes(c.id));
        evaluation = { ...evaluation, unmet, canAdvance: unmet.every((c) => !c.blocking) };
      }
      // Repaired, with only the user's approval of the new version left (L-362 follow-up, 30 Nov production
      // pass on Copper Fern: the stage stayed "awaiting recheck", Go repaired it again and stopped as a failed
      // repair). The revision is finished and recorded as such, with the approval pending on it, as Sean
      // asked: "The timeline can record that the revision finished while approval is still pending."
      // A routine approval is the user's too when Go may not commit it (Ask me): 6 Dec hand pass, a client's
      // Larch rebuilt under Ask me: the brief was repaired twice and Go stopped as a failed repair, with only
      // the user's approval of "I approve this brief for the note" left on the new version.
      const goCommitsRoutine = ctx.project.routine_decisions === 'handle' && Boolean(ctx.commitCriterion);
      const onlyApprovalLeft = !evaluation.canAdvance && evaluation.unmet.filter((c) => c.blocking).every((c) => c.manual && (target.exit_criteria.find((x) => x.id === c.id)?.authority !== 'delegable' || !goCommitsRoutine));
      if ((evaluation.canAdvance || onlyApprovalLeft) && typeof versionId === 'string') {
        if (ctx.setStageSummary) {
          const summary = summariseStageContent(target, content);
          if (summary) await ctx.setStageSummary(target.id, summary).catch(() => undefined);
        }
        // Only the user's approval left: the stage stays open on the checked version, never "complete"
        // before it is approved (L-406/L-407); the approval closes it. Otherwise it is complete again.
        await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, onlyApprovalLeft
          ? {
              type: 'stage_advanced',
              stage_id: target.id,
              actor,
              agent_run_id: actor === 'system' ? ctx.run.id : null,
              reason: `Revised${repairCheck ? ' and checked' : ''}; your approval is asked on v${savedNumber}.`,
              payload: { left_version_id: versionId, repaired_after: why, awaiting_approval: true },
            }
          : {
              type: 'stage_marked_complete',
              stage_id: target.id,
              actor,
              agent_run_id: actor === 'system' ? ctx.run.id : null,
              reason: `Repaired after a change: ${why}`,
              payload: {
                evidence_version_id: versionId,
                repaired_after: why,
                ...(actor === 'user' && ctx.approvedByUser ? { via: 'go_approve' } : {}),
              },
            });
        await ctx.afterStageEvent();
      }
      return done(key, {
        status: 'succeeded', toolsUsed: ['model'],
        changes: typeof versionId === 'string' ? { version_ids: [versionId], stage_closed: evaluation.canAdvance || onlyApprovalLeft } : { stage_closed: false },
        output: [(triaged.length ? `Decided ${triaged.length} routine finding${triaged.length === 1 ? '' : 's'} it raised, under your routine-decision policy. ` : '') + (evaluation.canAdvance
          ? `Repaired ${target.label} (${why}) — saved as a new version and marked complete again; the earlier version is kept.`
          : onlyApprovalLeft
          ? `Repaired ${target.label} (${why}) — saved as v${savedNumber}${repairCheck ? ', checked' : ''}; it stays open until you approve that version: ${evaluation.unmet.filter((c) => c.blocking).map((c) => `"${c.label}"`).join('; ')}.`
          : `Repaired ${target.label} (${why}) — saved as a new version; it stays reopened until: ${evaluation.unmet.filter((c) => c.blocking).map((c) => c.label).join('; ')}.`),
          ...(chunks.length > 1 ? [`It was revised in ${chunks.length} parts, being too long for one pass.`] : []),
          ...(noLongerApply ? [`${noLongerApply} finding${noLongerApply === 1 ? '' : 's'} about an earlier version no longer appl${noLongerApply === 1 ? 'ies' : 'y'} to the text as it is now, and ${noLongerApply === 1 ? 'is' : 'are'} set aside with the words that show it.`] : []),
          ...(checkedPartsNote ? [checkedPartsNote] : []),
          ...reconfirmed,
          ...(recheckNote ? [recheckNote] : [])].join(' '),
      });
    }

    case 'facts': {
      // 7 Oct (L-51): what the attached documents state becomes accepted
      // facts, each quoted from its file — under the routine-decision policy,
      // which the database checks; nothing inferred, nothing computed.
      const docs = attachedDocuments(ctx.project.context).filter(
        (d) => !currentFacts(ctx.project.facts).some((f) => f.source_kind === 'file' && f.source_ref?.name === d.name)
      );
      if (!docs.length) return done(key, { status: 'failed', output: 'No attached document is waiting for its facts.', toolsUsed: [], changes: {} });
      const res = await api.agentExtractFacts(
        { inputs: inputsFrom(ctx.project), sources: docs.map((d) => ({ id: d.name, label: d.name, text: d.text })), model: ctx.project.model },
        ctx.signal
      );
      const recorded = await recordPolicyFacts(
        ctx.project, ctx.run.id,
        res.facts.map((f) => ({ statement: f.statement, subject: f.subject, kind: f.kind, file: f.source_id, quote: f.quote }))
      );
      await ctx.refresh?.();
      return done(key, {
        status: 'succeeded', toolsUsed: ['model'], changes: {},
        output: recorded.length
          ? `Recorded ${recorded.length} fact${recorded.length === 1 ? '' : 's'} from ${docs.map((d) => d.name).join(', ')} under your routine-decision policy, each quoted from its file:\n${recorded.map((f) => `- ${f.statement}`).join('\n')}`
          : `Read ${docs.map((d) => d.name).join(', ')}; it states no fact that is not already on record.`,
      });
    }

    case 'assess': {
      // 6 Nov: pressing "Try it on this sample" asked for this batch to be judged.
      // Go stopped and sent the tester to a button that could not help.
      // 15 Nov: what a paste left unjudged is the user's own material, so Go
      // carries it on too, the same way the page does (`assessPaste`).
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      // One judge at a time (26 Nov, L-284): when the page is judging this paste,
      // Go waits for it rather than judging the same items and having its save refused.
      const lockKey = assessKey(ctx.project.id, ctx.stage.id);
      if (!claimAssess(lockKey, 'go')) {
        await whenAssessFree(lockKey, ctx.signal);
        return done(key, {
          status: 'succeeded', toolsUsed: [], changes: {},
          output: 'You were judging this paste on the page, so Go waited for it instead of judging the same items again.',
        });
      }
      try {
        const head0 = ctx.bundles[ctx.stage.id]?.versions.at(-1)?.content ?? '';
        const saved = parseAssessment(head0);
        const fromPending = Boolean(saved?.pending?.text.trim());
        const text = fromPending ? saved!.pending!.text : ctx.stage.assess?.offered_batch?.trim();
        if (!text) return done(key, { status: 'failed', output: 'This stage was given no batch to judge.', toolsUsed: [], changes: {} });
        const scale = saved?.scale ?? scaleFromSpec(ctx.stage.assess);
        let head = head0;
        const versionIds: string[] = [];
        let model = ctx.project.model;
        const run = await assessPaste({
          text,
          existing: saved?.items ?? [],
          batch: fromPending ? saved?.pending?.batch : undefined,
          signal: ctx.signal,
          onProgress: (judged, left) => reportAssess(lockKey, 'go', judged, left),
          call: async (chunk, already, opts) => {
            const res = await api.assessBatch(
              {
                inputs: inputsFrom(ctx.project),
                digest: buildStageDigest(ctx.template, ctx.state, ctx.project, ctx.bundles, ctx.stage.id),
                scale: scaleForRequest(scale),
                text: chunk,
                stage_hint: ctx.stage.entry_prompt_hint ?? '',
                already,
                ...(opts?.rejudge ? { rejudge: true } : {}),
                model: ctx.project.model,
                web_access: webAccessOf(ctx.project),
              },
              ctx.signal
            );
            await keepWeb(ctx, res, ctx.stage);
            model = res.model_used || model;
            return res;
          },
          save: async (items, pending, added) => {
            const content = serializeAssessment(scale, items, pending);
            if (content === head) return;
            const created = await ctx.appendStageVersion!(ctx.stage.id, ctx.stage.label, {
              content,
              source_operation: 'assess_batch',
              base_content: head,
              model,
              mode: modeForStage(ctx.project, ctx.stage),
              change_summary: `Go mode judged ${added} item${added === 1 ? '' : 's'} ${fromPending ? 'left from your paste' : 'from the sample batch'}.`,
            });
            head = content;
            const id = (created as { id?: unknown } | null)?.id;
            if (typeof id === 'string') versionIds.push(id);
          },
        });
        if (!run.added) return done(key, { status: 'failed', output: 'The batch came back with nothing judged.', toolsUsed: ['model'], changes: versionIds.length ? { version_ids: versionIds } : {} });
        return done(key, {
          status: 'succeeded', toolsUsed: ['model'],
          changes: versionIds.length ? { version_ids: versionIds } : {},
          output: `Judged ${run.added} item${run.added === 1 ? '' : 's'} ${fromPending ? 'left from your paste' : 'from the sample batch'}.${run.pending ? ' Some are still left; they stay on the stage to assess.' : ''} The table on this stage has each verdict and why; change any of them.`,
        });
      } finally {
        releaseAssess(lockKey, 'go');
      }
    }

    case 'outreach': {
      // 27 Nov (Sean): Go researches and drafts an outreach round; approving and sending stay the user's.
      const r = await performOutreach(key as OutreachActionKey, ctx, (res) => keepWeb(ctx, res, ctx.stage));
      return done(key, { status: r.status, output: r.output, toolsUsed: r.toolsUsed, changes: r.versionIds.length ? { version_ids: r.versionIds } : {} });
    }

    case 'confirm': {
      // 6 Oct: under "handle them for me", proposals that stand as they are
      // are confirmed by Go, and say so — not three row decisions for the user.
      const r = ctx.facts?.review;
      if (!r) return done(key, { status: 'failed', output: 'This stage has no rows to confirm.', toolsUsed: [], changes: {} });
      if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
      const ok = new Set(confirmableProposals(r.items, r.schema).map((i) => i.id));
      if (!ok.size) return done(key, { status: 'failed', output: 'No proposal can stand as it is; they are left for you.', toolsUsed: [], changes: {} });
      const items = r.items.map((i) => (ok.has(i.id) ? { ...i, status_source: 'policy' } : i));
      const created = await ctx.appendStageVersion(ctx.stage.id, ctx.stage.label, {
        content: serializeItems(items),
        source_operation: 'agent_triage',
        base_content: ctx.bundles[ctx.stage.id]?.versions.at(-1)?.content ?? '',
        instruction: 'Confirmed the proposed statuses under the routine-decision policy.',
        model: ctx.project.model,
        mode: modeForStage(ctx.project, ctx.stage),
        change_summary: `Go mode confirmed ${ok.size} proposed status${ok.size === 1 ? '' : 'es'} under your routine-decision policy.`,
      });
      const versionId = (created as { id?: unknown } | null)?.id;
      return done(key, {
        status: 'succeeded', toolsUsed: [],
        changes: typeof versionId === 'string' ? { version_ids: [versionId] } : {},
        output: `Confirmed ${ok.size} proposed status${ok.size === 1 ? '' : 'es'} under your routine-decision policy. Each says so on its row; change any of them.`,
      });
    }

    case 'evaluate': {
      const version = ctx.bundles[ctx.stage.id]?.versions.at(-1);
      if (!version?.content.trim()) {
        return done(key, { status: 'failed', output: 'There is no draft to check yet.', toolsUsed: [], changes: {} });
      }
      if (!ctx.recordStageEvaluation) throw new Error('This view cannot save evaluations.');
      const { res } = await checkVersion(ctx, ctx.stage, version);
      const e = res.evaluation;
      return done(key, {
        status: 'succeeded', toolsUsed: ['model'], changes: { version_ids: [version.id] },
        // The version checked, so a result read later says which one it was about (L-380, 29 Nov, Sean's
        // Copper Fern: "With v5 current and v3 approved, Go's summary still called v3 current").
        output: `Checked ${ctx.stage.label} v${version.version_number}: Alignment ${e.alignment.score} · Clarity ${e.clarity.score} · Drift ${e.drift.score}` +
          (e.findings?.length ? ` · ${e.findings.length} finding(s)` : '') +
          (e.interpretation?.bullets.length ? `\n\n${e.interpretation.label}:\n${e.interpretation.bullets.map((l) => `- ${l}`).join('\n')}` : ''),
      });
    }

    case 'commit': {
      // A routine approval under "Routine decisions: handle them for me"
      // (Sean, 5 Oct). Validation first — delegation satisfies authority, it
      // never bypasses a failed check — then the commit, which the database
      // refuses unless the project's policy is 'handle' at that moment and the
      // pinned template marks the approval delegable.
      const id = typeof params.criterion_id === 'string' ? params.criterion_id : '';
      const criterion = ctx.stage.exit_criteria.find((c) => c.id === id);
      if (!criterion || criterion.check !== 'manual' || criterion.authority !== 'delegable') {
        return done(key, { status: 'failed', output: `That approval is not a routine one; it is yours to give.`, toolsUsed: [], changes: {} });
      }
      if (ctx.project.routine_decisions !== 'handle') {
        return done(key, { status: 'failed', output: `Your routine decisions are set to "Ask me", so "${criterion.label}" waits for you.`, toolsUsed: [], changes: {} });
      }
      const head = ctx.bundles[ctx.stage.id]?.versions.at(-1);
      // A chapters stage's text is its manuscript, not a saved version (1 Dec second pass, a book retest:
      // three chapters were written, and "I approve these three chapters as the draft manuscript" failed
      // with "There is nothing on Draft chapters to check", so Continuity, Critique and Fact-check never ran).
      const text = ctx.stage.renderer === 'long_form' ? await deliverableText(ctx, ctx.stage.id) : head?.content ?? '';
      if (!text.trim()) {
        return done(key, { status: 'failed', output: `There is nothing on ${ctx.stage.label} to check "${criterion.label}" against yet.`, toolsUsed: [], changes: {} });
      }
      const checkedWhat = head ? `version ${head.version_number}` : 'the chapters as written';
      // An approval that only says every finding is decided is a fact the
      // engine has already counted (2 Nov, Sean: Go decided all nine routine
      // findings, then stopped for "I have accepted or rejected each finding").
      // Asking a model whether the user did it, in the user's own words,
      // invites "not met"; the table's count answers it.
      const check = await checkRoutineApproval(ctx, ctx.stage, criterion, text);
      if (!check.met) {
        // What happens next is the loop's to say (one repair, then the user):
        // until 13 Nov this promised a revision the run then had no move for.
        return done(key, {
          status: 'failed', toolsUsed: ['model'], changes: { check_reason: check.reason, ...(head ? { checked_version_id: head.id } : {}) },
          output: `Checked "${criterion.label}" on ${checkedWhat}: not met — ${check.reason} It is committed only once it holds.`,
        });
      }
      if (!ctx.commitCriterion) throw new Error('This view cannot record approvals.');
      await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
        type: 'criterion_committed',
        stage_id: ctx.stage.id,
        actor: 'system',
        agent_run_id: ctx.run.id,
        reason: check.reason,
        payload: { criterion_id: criterion.id, policy: 'routine_decisions', ...(head ? { evidence_version_id: head.id } : {}) },
      });
      await ctx.commitCriterion(ctx.stage.id, criterion.id, head?.id);
      await ctx.afterStageEvent();
      return done(key, {
        status: 'succeeded', toolsUsed: check.counted ? [] : ['model'], changes: { event_types: ['criterion_committed'] },
        output: `"${criterion.label}": checked against ${checkedWhat} — ${check.reason} Committed under your routine-decision policy.`,
      });
    }

    case 'advance': {
      const target = ctx.stage.transitions.default_next;
      // Already moved on, by an earlier step the page has not shown yet (15 Nov,
      // Sean's workshop run: three "moved on" events for one stage): nothing is
      // written twice.
      if (ctx.loadEvents) {
        const now = projectState(ctx.template, [...(await ctx.loadEvents())]).current_stage_id;
        if (now && now !== ctx.stage.id) {
          // 16 Nov, hand pass with two tabs: the page stayed on the finished
          // stage and Go then proposed revising it. The page is brought up to
          // the log, and the loop waits for it before choosing the next move.
          await ctx.afterStageEvent();
          return done(key, {
            status: 'succeeded', toolsUsed: [], changes: { caught_up_to: now },
            output: `${ctx.stage.label} is already complete and the project is on ${ctx.template.stages.find((s) => s.id === now)?.label ?? now}; nothing was written again.`,
          });
        }
      }
      // A text that was cut off, or lost the ending the version before it had, is not finished work
      // (L-376, 28 Nov, Sean's Regge S2: Go marked Revised manuscript complete on v4, cut
      // mid-bibliography, and the referee then reviewed the cut text).
      const ownVersions = ctx.bundles[ctx.stage.id]?.versions ?? [];
      const ownHead = ownVersions.at(-1);
      const ownBefore = ownHead ? [...ownVersions].reverse().find((v) => v.version_number < ownHead.version_number && v.content?.trim()) : undefined;
      const lostNow = ownHead && !rendererHoldsItems(ctx.stage.renderer)
        ? ownHead.finish_reason === 'length' ? 'it was cut off at the length limit' : ownBefore && integrityLoss(ownBefore.content, ownHead.content, ownHead.instruction ?? '') ? `it is missing the ending v${ownBefore.version_number} had` : ''
        : '';
      if (lostNow && ownHead) {
        return done(key, {
          status: 'failed', toolsUsed: [], changes: {},
          output: `Not moving on: ${ctx.stage.label} v${ownHead.version_number} is not finished work, because ${lostNow}. Continue it, or restore ${ownBefore ? `v${ownBefore.version_number}` : 'an earlier version'} from its version history.`,
        });
      }
      const evaluation = evaluateStage(ctx.template, ctx.stage.id, ctx.context);
      // Sean, 7 Oct (TaskBoard): Output was marked complete while its own
      // check said "incomplete" and "needs realignment", and Realign was then
      // skipped. A run does not close a draft its latest check failed; it
      // revises first. The user's own Approve still can.
      const verdict = checkVerdict(ctx);
      if (verdict && stageMoveActor(ctx.run.policy, ctx.approvedByUser) === 'system') {
        return done(key, {
          status: 'failed', toolsUsed: [], changes: {},
          output: `Not moving on: the latest check of ${ctx.stage.label} says ${verdict}. It needs a revision first.`,
        });
      }
      // The same evidence the transition bar records (A2): the head version,
      // or a snapshot of a finished manuscript saved now. Drafting used to
      // have neither, so Go always left it open.
      const evidence = evaluation.canAdvance
        ? await stageEvidence({
            template: ctx.template, stage: ctx.stage, bundles: ctx.bundles, project: ctx.project,
            appendStageVersion: ctx.appendStageVersion,
          })
        : undefined;
      const actor = stageMoveActor(ctx.run.policy, ctx.approvedByUser);
      // Complete when the requirements are met — with evidence when the stage
      // has any, and without it when the user approved the move, exactly as
      // the transition bar does. Only an autonomous run must cite a version
      // (20260928000000), so on a stage with no artifact, such as Outline
      // approval, it moves on and leaves the stage open. Otherwise move on
      // and leave the stage open, as "Continue anyway" does.
      // A stage with no artifact at all (Outline approval) has nothing to cite;
      // the database lets an autonomous run complete it on that ground
      // (20261004000000), so it no longer stays "open" after every Go run.
      const noArtifact = !ctx.bundles[ctx.stage.id]?.artifact;
      const type = evaluation.canAdvance && (evidence || actor === 'user' || noArtifact) ? 'stage_marked_complete' : 'stage_advanced';
      if (ctx.setStageSummary) {
        const summary = summariseStageContent(ctx.stage, stageContentForSummary(ctx.template, ctx.stage, ctx.bundles));
        if (summary) await ctx.setStageSummary(ctx.stage.id, summary).catch(() => undefined);
      }
      // The figures the stage established, for later stages to quote.
      if (type === 'stage_marked_complete' && ctx.setStageFigures) {
        const figures = await readStageFigures(ctx.project, ctx.stage, ctx.bundles[ctx.stage.id]?.versions.at(-1), ctx.bundles[ctx.stage.id]?.artifact?.key_figures);
        if (figures) await ctx.setStageFigures(ctx.stage.id, figures).catch(() => undefined);
      }
      await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
        type,
        stage_id: ctx.stage.id,
        to_stage_id: target ?? undefined,
        actor,
        agent_run_id: actor === 'system' ? ctx.run.id : null,
        // The planner's words, except a sentence saying the user approved what the record shows Go approved.
        reason: (actor === 'system' && ctx.step.rationale && ctx.loadEvents
          ? attributedRationale(ctx.step.rationale, ctx.stage, await ctx.loadEvents(), evidence ?? ctx.bundles[ctx.stage.id]?.versions.at(-1)?.id, ctx.bundles[ctx.stage.id]?.versions.find((v) => v.id === (evidence ?? ctx.bundles[ctx.stage.id]?.versions.at(-1)?.id))?.version_number)
          : ctx.step.rationale) || undefined,
        // The user's Approve on Go's proposal is recorded as theirs, and as
        // given through Go — not as a click on the stage (5 Oct, history).
        payload: {
          ...(type === 'stage_marked_complete' && evidence ? { evidence_version_id: evidence } : {}),
          ...(type === 'stage_advanced' && ctx.bundles[ctx.stage.id]?.versions.at(-1)
            ? { left_version_id: ctx.bundles[ctx.stage.id]!.versions.at(-1)!.id }
            : {}),
          ...(actor === 'user' && ctx.approvedByUser ? { via: 'go_approve' } : {}),
        },
      });
      await ctx.afterStageEvent();
      return done(key, {
        status: 'succeeded', toolsUsed: [], changes: { event_types: [type] },
        output: type === 'stage_marked_complete'
          ? ctx.stage.transitions.default_next
            ? `Marked ${ctx.stage.label} complete and moved on.`
            : `Marked ${ctx.stage.label} complete. It is the last stage; nothing follows it.`
          : `Moved on from ${ctx.stage.label}, leaving it open: ${evaluation.unmet.map((c) => c.label).join('; ') || 'requirements not met'}.`,
      });
    }

    case 'loop': {
      // A proposal, as with skipping: going back is the user's decision (the
      // database records a return only as theirs), so each round is a check-in.
      const to = ctx.stage.transitions.loop_to;
      if (!to) return done(key, { status: 'failed', toolsUsed: [], changes: {}, output: 'This stage does not start another round.' });
      const reason = (typeof params.reason === 'string' && params.reason.trim()) || ctx.step.rationale || 'The question this round ended on is worth pursuing.';
      // 7 Oct (Sean, 6 Oct, email 10: "continue justified investigation
      // within available tools and delegated authority"): an authorized
      // autonomous run whose routine decisions are Go's starts the round
      // itself, along the template's own loop; the database checks all three.
      if (ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle') {
        // 19 Oct (HARBOR): nine rounds with nothing new between them. A round
        // Go starts must have something new to work on; otherwise it moves
        // on to the stage after the round (round-close.ts).
        const close = ctx.loadEvents
          ? roundClose({
              stage: ctx.stage,
              label: (id) => ctx.template.stages.find((s) => s.id === id)?.label ?? id,
              events: await ctx.loadEvents(),
              files: ctx.project.data_files,
              facts: ctx.project.facts,
            })
          : null;
        if (close) return closeRound(ctx, key, close);
        // 7 Oct (L-54): before another round, is the objective already met —
        // or blocked on something no round can produce? Judged on this round's
        // work, the same check as at the end, and recorded.
        const roundText = await roundContent(ctx, to);
        const next = ctx.stage.transitions.default_next;
        const nextLabel = next ? ctx.template.stages.find((s) => s.id === next)?.label : undefined;
        const { assessment: verdict } = await judgeObjective(ctx, ctx.stage, roundText, `the round that ended at ${ctx.stage.label}`, nextLabel);
        // 19 Oct (HARBOR): all that was missing is what the next stage writes.
        if (verdict.ready_for_later_stage && next && nextLabel && verdict.outcome !== 'met') {
          return closeRound(ctx, key, { to: next, rounds: 0, reason: `${verdict.reason} Moving on to ${nextLabel} instead of another round.` });
        }
        if (verdict.outcome === 'met') {
          const target = ctx.stage.transitions.default_next;
          const head = ctx.bundles[ctx.stage.id]?.versions.at(-1);
          if (target && head) {
            await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
              type: 'stage_marked_complete',
              stage_id: ctx.stage.id,
              to_stage_id: target,
              actor: 'system',
              agent_run_id: ctx.run.id,
              reason: `Objective met in this round: "${verdict.basis_quote}"`,
              payload: { evidence_version_id: head.id, objective_met: true },
            });
            await ctx.afterStageEvent();
          }
          return done(key, {
            status: 'succeeded', toolsUsed: ['model'], changes: { event_types: ['objective_assessed', 'stage_marked_complete'] },
            output: `The objective is met in this round ("${verdict.basis_quote}"), so no further round: moving on to the write-up.`,
          });
        }
        // What is missing blocks only the work that needs it (25 Oct): with a
        // next task that can be done now, the round goes ahead.
        const nextTask = ctx.template.key === 'research' || ctx.template.inquiry ? executableNext(verdict) : null;
        if (verdict.blockers.length && !nextTask) {
          const line = pausedLine(verdict);
          return done(key, {
            status: 'succeeded', toolsUsed: ['model'], changes: { event_types: ['objective_assessed'] },
            output: `${line} Another round cannot produce it, so none was started.`,
            stop: { status: 'blocked', reason: line },
          });
        }
        await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
          type: 'stage_returned',
          stage_id: ctx.stage.id,
          to_stage_id: to,
          actor: 'system',
          agent_run_id: ctx.run.id,
          reason: `Next round: ${reason}`,
          payload: { next_round: true, policy: 'routine_decisions' },
        });
        await ctx.afterStageEvent();
        // What the check found stays in the record: the page's own line goes
        // once the round saves its first version (26 Oct, production).
        return done(key, {
          status: 'succeeded', toolsUsed: ['model'], changes: { event_types: ['objective_assessed', 'stage_returned'] },
          output: [nextTask ? openWithNextLine(verdict, nextTask) : '', `Started the next round under your routine-decision policy: ${reason}`].filter(Boolean).join(' '),
        });
      }
      const need: NeedsUser = { kind: 'next_round', stageId: ctx.stage.id, toStageId: to, reason };
      const message = `Suggested another round: ${reason}`;
      return done(key, {
        status: 'succeeded', toolsUsed: [], changes: {}, output: message,
        stop: { status: 'awaiting_decision', reason: message }, needs: need,
      });
    }

    case 'return': {
      // Q2 (Sean, 9 Oct): "if Analysis identifies that further investigation
      // is needed, Go should return to Experiment … perform the relevant work
      // it can, save the results, and rerun the affected analysis and checks."
      // The return is recorded with its reason (the database checks the run,
      // the policy and that the template allows it); the work it names is
      // added to that stage as a new version at once, so the stage's own
      // moves (a run per new row, a check) take it from there, and saving it
      // reopens what was built on the old version (H1b).
      const targetId = typeof params.stage_id === 'string' ? params.stage_id.trim() : '';
      const target = ctx.template.stages.find((s) => s.id === targetId);
      const allowedTargets = ctx.stage.transitions.allow_return_to ?? [];
      if (!target || !allowedTargets.includes(target.id)) {
        const names = allowedTargets.map((id) => ctx.template.stages.find((s) => s.id === id)?.label ?? id).join(', ');
        return done(key, { status: 'failed', toolsUsed: [], changes: {}, output: `${ctx.stage.label} can go back only to: ${names || 'no earlier stage'}.` });
      }
      const reason = (typeof params.reason === 'string' && params.reason.trim()) || ctx.step.rationale || '';
      const work = typeof params.work === 'string' ? params.work.trim().slice(0, 2_000) : '';
      if (!reason || !work) {
        return done(key, { status: 'failed', toolsUsed: [], changes: {}, output: 'Going back needs both what in the saved work asks for it, and what is to be done there.' });
      }
      // The user's own return, chosen in their answer, is recorded as theirs (13 Oct).
      const byUser = params.by_user === true;
      // The same way back for the same work, with nothing new from the user since, is not taken again
      // (L-375, 28 Nov, Sean's Regge S2: "The same stage transition should not execute repeatedly without
      // new evidence. After one repeated backward transition, Go should stop and surface the state
      // conflict."). Counted across runs, from the events: a stop and a resume is no new evidence.
      if (!byUser && ctx.loadEvents) {
        const events = await ctx.loadEvents();
        const prior = [...events].reverse().find((e) => e.type === 'stage_returned' && e.stage_id === ctx.stage.id && e.to_stage_id === target.id);
        const priorWork = String((prior?.payload as { work?: unknown } | undefined)?.work ?? '');
        const userSince = prior ? events.some((e) => e.created_at > prior.created_at && e.actor === 'user' && e.type !== 'stage_returned') : false;
        if (prior && !userSince && sameWork(priorWork, work)) {
          const targetHead = ctx.bundles[target.id]?.versions.at(-1);
          const n = targetHead?.version_number;
          const when = new Date(prior.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
          const question = `I went back to ${target.label} for this once already (${when}): "${priorWork.slice(0, 300)}". ${target.label} is now v${n ?? '?'}, and ${ctx.stage.label} may be judging an earlier version. Should I recheck ${ctx.stage.label} against ${target.label} v${n ?? '?'} first, or go back to ${target.label} again?`;
          return done(key, {
            status: 'blocked', blockKind: 'needs_decision', toolsUsed: [], changes: {},
            output: question,
            stop: { status: 'awaiting_decision', reason: question },
            needs: { kind: 'answer_question', question, choices: [`Recheck ${ctx.stage.label} against ${target.label} v${n ?? '?'} first`, `Go back to ${target.label} again`] },
          });
        }
      }
      await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
        type: 'stage_returned',
        stage_id: ctx.stage.id,
        to_stage_id: target.id,
        actor: byUser ? 'user' : 'system',
        agent_run_id: byUser ? null : ctx.run.id,
        reason: `Back to ${target.label}: ${reason}`.slice(0, 1_000),
        payload: byUser
          ? { via: 'go_answer', return_reason: reason.slice(0, 1_000), work }
          : { agent_return: true, return_reason: reason.slice(0, 1_000), work, policy: 'routine_decisions' },
      });
      await ctx.afterStageEvent();
      const changes: AgentStep['changes'] = { event_types: ['stage_returned'] };
      const lines = [`Went back to ${target.label}: ${reason}`, `To be done there: ${work}`];
      // Q2e: what the user approved on that stage was the version Go is about
      // to change. Their reserved approvals there are cleared and asked again.
      const approvals = reservedApprovalsToReopen(target, ctx.context.manualChecks);
      if (approvals.length && ctx.reopenApprovals) {
        await ctx.reopenApprovals(approvals.map((c) => c.id));
        lines.push(`Your approval on ${target.label} (${approvals.map((c) => `"${c.label}"`).join(', ')}) is asked again, because the work there is changing.`);
      }
      const head = ctx.bundles[target.id]?.versions.at(-1)?.content ?? '';
      if (ctx.appendStageVersion && head.trim() && target.renderer !== 'long_form' && target.renderer !== 'outline') {
        const instruction = returnInstruction(ctx.stage, ctx.bundles[ctx.stage.id]?.versions.at(-1)?.content, target, work);
        try {
          // Never rewritten without the chapters it reviews (25 Oct): the
          // missing text was swallowed here, and the review said "no draft".
          const fresh = await readManuscript(ctx, target);
          if (!fresh) throw new ManuscriptMissing(manuscriptSourceFor(ctx.template, target)?.label ?? 'the drafting stage');
          const res = await api.generateStageArtifact(generationRequest(ctx.project, ctx.template, ctx.state, fresh, target, head, instruction), ctx.signal);
          await keepWeb(ctx, res, target);
          const generated = generationContent(target, res);
          const before = rendererHoldsItems(target.renderer) ? parseItems(head) : null;
          const after = before ? parseItems(generated) : null;
          const drafted = before && after ? serializeItems(carryUserFields(before, after, itemSchemaFor(target))) : before ? generated : splitUserNote(generated).body;
          // Going back rewrites a stage too, so a register keeps its IDs here as well (9 Nov, production).
          const ids = idChanges({ head, generated: drafted, removed: removedByUser(ctx.bundles[target.id]?.versions ?? []) });
          const content = withIdFormsKept(drafted, ids);
          if (hasIdChanges(ids)) {
            throw new Error(idChangeQuestion(target.label, ctx.bundles[target.id]?.versions.at(-1)?.version_number ?? 1, ids).split(' Should ')[0]);
          }
          // Cut off at the length limit: not saved over the work it went back to (L-371, 28 Nov,
          // Sean's Regge S2: the return saved Manuscript v7 cut mid-table and called it added).
          if (res.finish_reason === 'length' && !before) {
            throw new Error(`the rewrite was cut off by the model's length limit, so it was not saved; v${ctx.bundles[target.id]?.versions.at(-1)?.version_number ?? '?'} stays as it is`);
          }
          if (ctx.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
          if (content) {
            const created = await ctx.appendStageVersion(target.id, target.label, {
              content, source_operation: 'agent_revise', base_content: head, instruction,
              model: res.model_used || ctx.project.model, mode: modeForStage(ctx.project, ctx.stage),
              change_summary: `Go mode: further work asked for by ${ctx.stage.label} — ${work}`.slice(0, 300),
              finish_reason: res.finish_reason || null,
            });
            const id = (created as { id?: unknown } | null)?.id;
            if (typeof id === 'string') {
              changes.version_ids = [id];
              lines.push(`Added it to ${target.label} as a new version; it is carried out there next, and the stages after it are rechecked from the new results.`);
            }
          }
        } catch (e) {
          if ((e as Error)?.name === 'AbortError') throw e;
          lines.push(`The work could not be added to ${target.label} yet (${(e as Error).message || 'the draft failed'}); it is the next thing to do there.`);
        }
      }
      return done(key, { status: 'succeeded', toolsUsed: changes.version_ids ? ['model'] : [], changes, output: lines.join('\n\n') });
    }

    case 'add_stage': {
      // 25 Oct: the next task the saved work names, as a stage, started now.
      const title = typeof params.title === 'string' ? params.title.trim() : '';
      const work = typeof params.work === 'string' ? params.work.trim() : '';
      const reason = (typeof params.reason === 'string' && params.reason.trim()) || ctx.step.rationale || '';
      if (!title || !work) {
        return done(key, { status: 'failed', toolsUsed: [], changes: {}, output: 'A stage is added with a title and the work it is to do.' });
      }
      // 17 Nov (Hidden Innovation): a stage that would only copy or correct the
      // manuscript left the fixes out of the manuscript Review read. They go into
      // the manuscript itself.
      const manuscript = loneManuscript(ctx.template, deliverableDocument(ctx.template, ctx.bundles)?.stage.id);
      if (manuscript && (typeof params.kind !== 'string' || params.kind === 'write') && copiesTheManuscript(title, work)) {
        const label = ctx.template.stages.find((s) => s.id === manuscript)?.label ?? manuscript;
        return done(key, {
          status: 'failed', toolsUsed: [], changes: {},
          output: `Not added: "${title}" would be a second copy of ${label}. Accepted fixes go into ${label} itself, the version the review reads next: repair ${label} with them (recheck_stage on ${manuscript} with the rows to carry).`,
        });
      }
      const routine = ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle';
      if (!routine) {
        return done(key, {
          status: 'succeeded', toolsUsed: [], changes: {},
          output: `Proposed: a stage "${title}" — ${work}`,
          stop: {
            status: 'awaiting_decision',
            // Asked for by the user: their requirement, blocking until added (L-441), never Go's suggestion.
            reason: params.asked === true
              ? `You asked for a separate "${title}" stage. It is not in the workflow yet, and nothing that needs it can finish until it is added.`
              : `Add a stage for the next task, "${title}"?`,
          },
          needs: {
            kind: 'add_stage', stageId: ctx.stage.id, title, stageKind: typeof params.kind === 'string' ? params.kind : 'write', work,
            ...(typeof params.after === 'string' ? { after: params.after } : {}), ...(params.asked === true ? { asked: true } : {}),
          },
        });
      }
      if (addedByRun(ctx.loadEvents ? await ctx.loadEvents() : [], ctx.run.id) >= MAX_ADDED_PER_RUN) {
        return done(key, { status: 'failed', toolsUsed: [], changes: {}, output: `This run has already added ${MAX_ADDED_PER_RUN} stages; adding another is yours.` });
      }
      const { design: stage, started } = await addStage(
        ctx, { title, kind: typeof params.kind === 'string' ? params.kind : 'write', work }, reason || `Next task: ${title}.`,
        typeof params.after === 'string' ? params.after : null, params.asked === true
      );
      const afterLabel = ctx.template.stages.find((s) => s.id === stage.after)?.label ?? stage.after;
      return done(key, {
        status: 'succeeded', toolsUsed: [], changes: { event_types: ['stage_added'] },
        output: started
          ? `Added the stage "${stage.label}" after ${afterLabel} and started it: ${work}`
          : `Added the stage "${stage.label}" after ${afterLabel}; it is worked once ${afterLabel} is finished: ${work}`,
      });
    }

    case 'skip': {
      // A proposal, never a skip: the stage is skipped only if the user
      // presses the card's button, and that event is theirs.
      const reason = (typeof params.reason === 'string' && params.reason.trim()) || ctx.step.rationale || 'It is not the best next move for this objective.';
      // Q4 (Sean, 9 Oct: "Routine changes within the objective and delegated
      // authority could proceed automatically"): an optional stage, under
      // Autonomous with routine decisions handed to Go, is skipped by Go with
      // its reason; the database checks the same. A required one stays a proposal.
      if (!ctx.stage.required && ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle') {
        const to = ctx.stage.transitions.default_next ?? undefined;
        await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
          type: 'stage_skipped', stage_id: ctx.stage.id, to_stage_id: to, actor: 'system', agent_run_id: ctx.run.id,
          reason: reason.slice(0, 1_000), payload: { policy: 'routine_decisions' },
        });
        await ctx.afterStageEvent();
        return done(key, {
          status: 'succeeded', toolsUsed: [], changes: { event_types: ['stage_skipped'] },
          output: `Skipped ${ctx.stage.label}, an optional stage, under your routine-decision policy: ${reason}`,
        });
      }
      const need: NeedsUser = { kind: 'skip_stage', stageId: ctx.stage.id, reason };
      const message = `Suggested skipping ${ctx.stage.label} for now: ${reason}`;
      return done(key, {
        status: 'succeeded', toolsUsed: [], changes: {}, output: message,
        stop: { status: 'awaiting_decision', reason: message }, needs: need,
      });
    }

    case 'block': {
      const KINDS = ['tool_missing', 'data_missing', 'needs_decision'] as const;
      const kind = KINDS.find((k) => k === params.block_kind) ?? 'needs_decision';
      // More than one may hold (31 Oct, Sean); the first named leads.
      const kinds = [kind, ...(Array.isArray(params.block_kinds) ? KINDS.filter((k) => k !== kind && (params.block_kinds as unknown[]).includes(k)) : [])];
      const reason = (typeof params.reason === 'string' && params.reason.trim()) || ctx.step.rationale || 'Go mode could not continue.';
      const actor = ctx.approvedByUser || ctx.run.policy === 'guided' ? 'user' : 'system';
      // What the stage has to work with now goes on the record with the
      // block, so the card can later say whether anything changed (2 Oct, item 9).
      const inputs = stageInputs(ctx.project, ctx.bundles[ctx.stage.id]?.versions.at(-1)?.id);
      // Marked stuck again, for the same kind of thing, with nothing changed
      // since it was last cleared: that was a retry, not progress. It is said
      // in those words and costs no step.
      const last = ctx.state.stages[ctx.stage.id]?.last_block;
      const repeat = last?.kind === kind && sameKinds(last.kinds ?? [last.kind], kinds) && inputsChanged(last.inputs, inputs)?.changed === false;
      await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
        type: 'stage_blocked',
        stage_id: ctx.stage.id,
        actor,
        agent_run_id: actor === 'system' ? ctx.run.id : null,
        reason,
        payload: { block_kind: kind, ...(kinds.length > 1 ? { block_kinds: kinds } : {}), inputs_at_block: inputs },
      });
      await ctx.afterStageEvent();
      const said = repeat ? `Nothing has changed since this stage was last marked stuck, so it stops at the same place: ${reason}` : reason;
      return done(key, {
        status: 'blocked', blockKind: kind, toolsUsed: [], changes: { event_types: ['stage_blocked'] },
        output: `Could not continue: ${said}`, stop: { status: 'blocked', reason: said },
        // The card with its options, at once: it used to take a second press of Resume to appear.
        needs: { kind: 'unblock_stage', stageId: ctx.stage.id, reason, blockKind: kind, ...(kinds.length > 1 ? { blockKinds: kinds } : {}) },
        ...(repeat ? { free: true } : {}),
      });
    }

    case 'ask': {
      // A button the planner names is checked against the page's own list;
      // one that is really there is pointed to in fixed words, so the user is
      // never sent looking for a control that does not exist (2 Oct, item 10).
      const named = (ctx.digest.controls ?? []).find(
        (c) => typeof params.control === 'string' && c.label.toLowerCase() === params.control.trim().toLowerCase()
      );
      const pointer = named ? `\n\nThe button is "${named.label}", ${named.where}.` : '';
      // A question asked on the deliverable stage names the findings still
      // undecided elsewhere (2 Nov prod pass: "Do you approve version 14 …"
      // with nine Check rows open, none named).
      const allOpen = deliverableDocument(ctx.template, ctx.bundles)?.stage.id === ctx.stage.id ? openRowsElsewhere(ctx.template, ctx.state, ctx.context, ctx.stage.id) : [];
      // …except those this version already carries out, shown from its own
      // text or a measured result (4 Nov, prod: i10 "Session 1 timings sum to
      // 105" listed under a version where they summed to 90). Under the
      // routine-decision policy Go records them as accepted, so they hold
      // nothing up; under "ask me" they are named as carried out, for the user.
      const head = ctx.bundles[ctx.stage.id]?.versions.at(-1);
      const addressed = addressedRows(allOpen, params.rows_addressed, head?.content ?? '', ctx.context.measured?.[ctx.stage.id] ?? []);
      const routineHandled = ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle';
      const saved = addressed.length && routineHandled ? await recordCarriedOut(ctx, addressed, head?.version_number) : { rows: [], versionIds: [] };
      // The version the approval is asked on says what the review tables say (19 Nov, Sean,
      // Inventory Selection: the package read "Undecided" for i8 one second after Go recorded it accepted).
      const refreshed = await refreshDeliverableStatuses(ctx, saved.rows);
      if (refreshed) saved.versionIds.push(refreshed);
      const same = (a: OpenRow, b: OpenRow) => a.stageId === b.stageId && a.id === b.id;
      const notRecorded = addressed.filter((r) => !saved.rows.some((x) => same(x, r)));
      const choices = Array.isArray(params.choices) ? params.choices.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 4) : [];
      // The findings the question names, on whatever stage they are: the answer decides them
      // there (18 Nov, Hidden Innovation: h16/h17 asked about on the memo stayed undecided).
      const rows = namedRows([ctx.step.decision_question ?? '', ...choices], openRowsElsewhere(ctx.template, ctx.state, ctx.context, ''), askedIds(params))
        .filter((r) => !saved.rows.some((x) => x.id === r.id && x.stageId === r.stageId));
      // A named finding is said once, with what each answer does to it, not also "left open" (19 Nov).
      const openRows = allOpen.filter((r) => !addressed.some((x) => same(x, r)) && !rows.some((x) => x.stageId === r.stageId && x.id === r.id));
      const them = (n: number, one: string, many: string) => (n === 1 ? one : many);
      const stagesOf = (rows: readonly OpenRow[]) => [...new Set(rows.map((r) => r.stageLabel))].join(', ');
      // Only while this stage's own approval is still to be given: after it, or on a
      // question that is not about approving, "before you approve" is not true (20 Nov).
      const approvalWaits = (ctx.stage.exit_criteria ?? []).some((c) => c.check === 'manual' && !ctx.context.manualChecks?.[c.id]);
      const undecided = openRows.length && approvalWaits
        ? `\n\nStill undecided before you approve: ${listOpenRows(openRows)}. Approving now leaves ${them(openRows.length, 'it', 'them')} open; ${them(openRows.length, 'it is', 'they are')} decided on ${stagesOf(openRows)}.`
        : '';
      const carriedOut = notRecorded.length
        ? `\n\nUndecided on ${stagesOf(notRecorded)}, though this version already carries ${them(notRecorded.length, 'it', 'them')} out: ${describeAddressed(notRecorded)}. Accept ${them(notRecorded.length, 'it', 'them')} there; approving now leaves ${them(notRecorded.length, 'it', 'them')} open.`
        : '';
      const recorded = saved.rows.length
        ? `\n\nAlready carried out in this version, so recorded as accepted on ${stagesOf(saved.rows)} under your routine-decision policy (yours to change there): ${describeAddressed(saved.rows)}.`
        : '';
      const question = `${ctx.step.decision_question || 'Which way should this go?'}${pointer}${choiceEffects(choices.length >= 2 ? choices : [], rows, ctx.step.decision_question ?? '')}${undecided}${carriedOut}${recorded}`;
      // What Go checked before interrupting (Q1b): on the record, under the question.
      const audit = typeof params.stop_audit === 'string' ? `\n\n${params.stop_audit}` : '';
      // Q3a: a question for an expert carries the package for them, on the record.
      const expertPackage = typeof params.expert_package === 'string' && params.expert_package.trim() ? params.expert_package : '';
      // The approvals the question asks for, as the card offers them, each with the version asked of (L-488): the
      // question is over once they are given, or once their stage holds a later version. Only a head this step
      // knows is current is recorded: this stage's, after any status refresh, or one of a stage it saved nothing on.
      const asks: QuestionAsk[] = approvalsAskedFor(question, askableApprovals(ctx.template, ctx.state, ctx.context.manualChecks, (id) => Boolean(ctx.bundles[id]?.versions.at(-1)?.content.trim()))).flatMap((a) => {
        const stageId = ctx.template.stages.find((st) => st.exit_criteria.some((c) => c.id === a.id))?.id;
        if (!stageId) return [];
        const head = stageId === ctx.stage.id ? (refreshed ?? ctx.bundles[stageId]?.versions.at(-1)?.id) : saved.versionIds.length ? undefined : ctx.bundles[stageId]?.versions.at(-1)?.id;
        return [{ criterionId: a.id, stageId, ...(head ? { versionId: head } : {}) }];
      });
      return done(key, {
        status: 'succeeded', toolsUsed: expertPackage ? ['model'] : [],
        changes: saved.versionIds.length ? { version_ids: saved.versionIds, items_triaged: saved.rows.map((r) => r.id) } : {},
        output: `${question}${audit}${expertPackage ? `\n\nPrepared for an expert's review:\n\n${expertPackage}` : ''}`,
        stop: { status: 'awaiting_decision', reason: question },
        needs: {
          kind: 'answer_question', question, ...(expertPackage ? { expertPackage } : {}), ...(choices.length >= 2 ? { choices } : {}), ...(rows.length ? { rows } : {}),
          // The control Go named: an answer is read against that approval when it is one (L-480).
          ...(typeof params.control === 'string' && params.control.trim() ? { control: params.control.trim().slice(0, 300) } : {}),
          ...(asks.length ? { asks } : {}),
        },
      });
    }

    case 'complete': {
      // 6 Oct: "Objective met" while Summary still needed a recheck and a
      // finding was unresolved. Work open on any stage — other than this
      // stage's own approval, handled below — means the objective is not done.
      // Optional rows (a table that says it does not block finishing) do not
      // hold it up (C3, 8 Oct); a row carried forward that says a requirement
      // is unmet does (C2).
      // A folder rule and a note the user has not chosen between hold the finish too (L-280).
      const label = (id: string) => ctx.template.stages.find((s) => s.id === id)?.label ?? id;
      // Under "handle them for me" a routine approval given on an earlier version of a finished stage is Go's
      // to re-confirm, so `approvalsOnEarlierVersion` leaves it out. Only a repair re-confirmed one: when that
      // failed (L-470), nothing went back to it, and Go called the objective met while the stage read "awaiting
      // your approval" (L-471, 7 Dec hand pass, a copy of a client's Alder project: Check against brief approved
      // on v2, v3 current). It is re-confirmed here on the current text, and one that does not hold is open work.
      const reconfirmedHere: string[] = [];
      const notHeld: ApprovalOnEarlierVersion[] = [];
      if (ctx.project.routine_decisions === 'handle' && ctx.commitCriterion) {
        for (const a of approvalsOnEarlierVersion({ ...ctx.project, routine_decisions: 'ask' }, ctx.template, ctx.bundles)) {
          const stage = ctx.template.stages.find((s) => s.id === a.stageId);
          const c = stage?.exit_criteria.find((x) => x.id === a.criterionId);
          const head = ctx.bundles[a.stageId]?.versions.at(-1);
          if (!stage || !c || c.authority !== 'delegable' || !head || !isDone(ctx.state.stages[stage.id]?.status)) continue;
          const one = await reconfirmRoutine(ctx, stage, c, head.id, head.content);
          reconfirmedHere.push(one.line.replace('on the new version', `on ${a.label} v${a.current}`).replace('; I will revise toward it.', '.'));
          if (!one.committed) notHeld.push(a);
        }
      }
      // Every outcome below says what was re-confirmed first.
      const finish: typeof done = (k, partial) =>
        done(k, reconfirmedHere.length ? { ...partial, output: [...reconfirmedHere, partial.output ?? ''].filter(Boolean).join(' ') } : partial);
      // An approval given on an earlier text is open work too (L-362, 29 Nov, Sean's Copper Fern: Go's
      // log said v6 was explicitly approved and nothing was outstanding, while the approval was on v3).
      const reapprovals = [...approvalsOnEarlierVersion(ctx.project, ctx.template, ctx.bundles), ...notHeld];
      const open = outstandingWork(ctx.template, ctx.state, ctx.context, {
        inheritedMismatches: mismatchOutstanding(ctx.project.inherited, ctx.loadEvents ? await ctx.loadEvents() : [], label),
        approvalsOnEarlier: reapprovals,
      }).filter(
        (i) => !(i.kind === 'unmet_blocking' && i.stageId === ctx.stage.id) && blocksCompletion(i)
      );
      // All that is left is approvals: the user is asked to give one on the version now current, by name
      // and number, with its tick, never told the objective is met. One given on an earlier version, or one
      // still to be given on a stage whose work is otherwise done (L-472, 7 Dec hand pass, a copy of a
      // client's Alder project: Draft reopened with its approval taken back. The stop named the approval
      // but offered only "Carry on with the open work", and the planner, reading an old note that said it
      // was approved, called the objective met again on each press).
      const asks = open.map((i) => approvalsAskedBy(ctx.template, ctx.bundles, i));
      const first = asks[0]?.[0];
      // Only the last stage's own approval left: the objective is judged on this version first and the approval is
      // asked after it (below, L-489, a client's Birch Hall: asked, approved, then judged "partly" and asked again).
      const onlyThisLast = !ctx.stage.transitions.default_next && asks.length > 0 && asks.every((a) => a.length > 0 && a.every((x) => x.stageId === ctx.stage.id));
      if (ctx.deliverableDone && first && !onlyThisLast && asks.every((a) => a.length > 0)) {
        const all = asks.flat();
        const head = ctx.bundles[first.stageId]?.versions.at(-1);
        const stageName = ctx.template.stages.find((x) => x.id === first.stageId)?.label ?? first.label;
        const others = all.length > 1 ? ` Also awaiting approval: ${all.slice(1).map((x) => `${x.label} v${x.current}`).join(', ')}.` : '';
        const reason = first.version !== undefined
          ? `Awaiting your approval of ${stageName} v${first.current}: "${first.approval}" was given on v${first.version}, and v${first.current} is the version now current.${others}`
          : `Awaiting your approval of ${stageName} v${first.current}: "${first.approval}".${others}`;
        return finish(key, {
          status: 'succeeded', toolsUsed: [], changes: {},
          output: `${reason} I will not call the objective met until it is given on the current version.`,
          stop: { status: 'awaiting_decision', reason },
          needs: { kind: 'tick_criterion', stageId: first.stageId, criterionId: first.criterionId, label: first.approval, authority: 'reserved', ...(head ? { checkedVersionId: head.id } : {}) },
        });
      }
      if (ctx.deliverableDone && open.length > 0 && !onlyThisLast) {
        // Each item without its own full stop: "…after this stage used it.." (27 Nov pass).
        const list = open.map((i) => describeOutstanding(i).replace(/\.+$/, '')).join('; ');
        const reason = `The deliverable is written, but the work is not finished: ${list}.`;
        // 26 Nov, production pass (ops plan, after the crew rate changed): under "Handle them
        // for me" the run stopped to ask "Carry on with the open work?" when all that was open
        // was two rechecks Go does itself. Routine work is not the user's to start; it is said,
        // and the run goes on to it.
        // Once: the same check again straight after means carrying on did not reach the work.
        const last = ctx.digest?.recent_steps?.at(-1);
        const triedOnce = last?.action_key === 'declare_objective_complete' && (last.output ?? '').startsWith('The deliverable is written, but the work is not finished');
        if (ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle' && onlyGoWorkLeft(open, GO_DOES_UNDER_HANDLE) && !triedOnce) {
          const findings = open.some((i) => i.kind === 'open_findings');
          return finish(key, {
            status: 'succeeded', toolsUsed: [], changes: {},
            output: findings
              ? `${reason} I go on to decide the findings under your routine-decision policy, and put to you only any that are yours, before calling the objective met.`
              : `${reason} It is all work I do myself, so I carry on with it under your routine-decision policy before calling the objective met.`,
          });
        }
        return finish(key, {
          status: 'succeeded', toolsUsed: [], changes: {},
          output: `${reason} I will not call the objective met while any of it is open.`,
          stop: { status: 'awaiting_decision', reason },
          needs: { kind: 'objective_check', stageId: ctx.stage.id, finding: 'work_open', items: open.map(describeOutstanding), ...openRowsOf(ctx.template, open), ...carriedRowsOf(ctx.template, open) },
        });
      }
      // PM-25: the model's opinion is not enough — the deliverable has to exist.
      // 7 Oct: nor is the deliverable existing. A research log that says the
      // criterion is not met is a deliverable (email 13); whether the
      // objective is met is judged, quoted, and recorded.
      if (ctx.deliverableDone) {
        // The text the project delivers, read now: the export prints the same one (5 Nov).
        const chapters = deliverableStage(ctx.template);
        const doc = deliverableDocument(ctx.template, chapters ? await withCurrentLongForm(ctx.template, chapters, ctx.bundles) : ctx.bundles);
        const holder = doc?.stage;
        const content = doc?.text ?? '';
        // Met on this version already, and nothing changed since: the verdict
        // stands, without another model call (11 Oct).
        const head = doc?.version ?? undefined;
        const kept = holder && head
          ? stillMet(await listWorkflowEvents(ctx.project.id), ctx.project.facts ?? [], { stageId: holder.id, versionId: head.id })
          : null;
        // The stage check reads the version the objective is judged on, so the stage says both (L-507, a client's
        // Silver Alder: Recruiter handoff v5 was judged met by Go while its header said "v5 not checked yet").
        if (!kept && holder && head && ctx.recordStageEvaluation) {
          await stageCheckFirst(ctx, holder, head);
        }
        const { assessment, basis } = kept
          ? { assessment: kept, basis: kept.basis }
          : await judgeObjective(ctx, holder ?? null, content, undefined, undefined, doc ? { version: doc.version } : undefined, liveNaming(ctx, doc));
        // The check ran and was recorded: the record says so (10 Oct, email 3:
        // "'Analyzed or performed' and 'Tools' show dashes").
        const judged = kept
          ? { toolsUsed: [] as string[], changes: {} }
          : { toolsUsed: ['model'], changes: { event_types: ['objective_assessed'] } };
        // A fresh check is when tasks an earlier one recorded are looked at again (27 Nov).
        if (!kept) await retireStaleTasks(ctx);
        if (assessment.outcome === 'met') {
          if (!kept) await recordOpenActions(ctx, assessment.open_actions ?? [], holder?.id ?? ctx.stage.id, 'objective_check', head?.id);
          const checked = `${describeBasis(basis)}${kept ? ' (The check already made on this version; nothing has changed since, so it was not repeated.)' : ''}`;
          // Met is not finished (Sean, 10 Oct, email 2: "Finished: the objective is
          // verified as met" beside "2 done · 3 to go"). What the workflow still
          // holds is said, and the run waits for it rather than calling it done.
          // A stage the user reopened and has since approved on its current version, with every exit criterion
          // met, is finished: under "handle them for me" Go closes it as Apply and continue would (L-474, 7 Dec
          // hand pass, a client's Alder copy: Draft release packet reopened, its v4 approved by the user, and Go
          // said "still to do: Draft release packet. Carrying on" three times, with nothing it could carry on to).
          const closedHere = ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle'
            ? await closeApprovedReopened(ctx)
            : [];
          const allLeft = remainingStages(ctx.template, ctx.state);
          const left = { required: allLeft.required.filter((l) => !closedHere.includes(l)), optional: allLeft.optional.filter((l) => !closedHere.includes(l)) };
          const closedSaid = closedHere.length ? ` Closed ${closedHere.join(', ')}: you approved its current version after reopening it, and every requirement on it is met.` : '';
          if (left.required.length || left.optional.length) {
            const still = [
              left.required.length ? `still to do: ${left.required.join(', ')}` : '',
              left.optional.length ? `optional, can be skipped: ${left.optional.join(', ')}` : '',
            ].filter(Boolean).join('; ');
            // What is left may be only the user's own approval on this stage
            // ("I accept this output as finished"): then that is what is asked for.
            const mine = evaluateStage(ctx.template, ctx.stage.id, ctx.context).unmet.filter((c) => c.blocking);
            const onlyApproval =
              left.required.length === 1 && left.required[0] === (ctx.stage.short_label ?? ctx.stage.label) && !left.optional.length &&
              mine.length > 0 && mine.every((c) => c.manual);
            const reason = onlyApproval
              ? `The objective is met on ${basis.stage_label}${basis.version_number ? ` v${basis.version_number}` : ''}, but the workflow is not finished — your approval is left: "${mine[0].label}".`
              : `The objective is met on ${basis.stage_label}${basis.version_number ? ` v${basis.version_number}` : ''}, but the workflow is not finished — ${still}.`;
            // 11 Oct, production retest (survey brief): under "Handle them for me"
            // the run stopped twice to ask whether to carry on to stages with
            // nothing unmet. Finishing a stage that can be finished and moving
            // on is routine there; it is said, and the run goes on (the next
            // declare becomes the move, moveOnInsteadOfRejudging).
            const routine = ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle';
            // 12 Oct (Sean, Atlas): the approval left was one the template marks
            // routine, and the run still stopped for it. Under "handle them for
            // me" it is committed next (commit_delegated), checked first.
            if (routine && onlyApproval && mine.every((c) => c.authority === 'delegable')) {
              return finish(key, {
                ...judged, status: 'succeeded',
                output: `${reason} It is a routine approval, so I check it and commit it under your routine-decision policy next. Evidence: "${assessment.basis_quote}". ${checked}${closedSaid}${deferredNote(ctx)}`,
              });
            }
            // Only a stage the user reopened is left, and it is theirs until they approve it: there is nothing
            // to carry on to, so it is asked (L-474).
            const reopenedLabels = reopenedStages(ctx.template, ctx.state).map((s) => s.short_label ?? s.label);
            const onlyReopened = !left.optional.length && left.required.length > 0 && left.required.every((l) => reopenedLabels.includes(l));
            if (routine && !onlyApproval && !onlyReopened && evaluateStage(ctx.template, ctx.stage.id, ctx.context).canAdvance) {
              return finish(key, {
                ...judged, status: 'succeeded',
                output: `${reason} Carrying on under your routine-decision policy. Evidence: "${assessment.basis_quote}". ${checked}${closedSaid}${deferredNote(ctx)}`,
              });
            }
            return finish(key, {
              ...judged, status: 'succeeded',
              output: `${reason} Evidence: "${assessment.basis_quote}". ${checked}${closedSaid}${deferredNote(ctx)}`,
              stop: { status: 'awaiting_decision', reason },
              needs: onlyApproval
                ? { kind: 'tick_criterion' as const, stageId: ctx.stage.id, criterionId: mine[0].id, label: mine[0].label, ...(mine[0].hint ? { hint: mine[0].hint } : {}) }
                : {
                    // The card is about the stage the run is on: "Finish Summary", never "Carry on to Summary" on Summary.
                    kind: 'objective_check' as const, stageId: ctx.stage.id, finding: 'stages_left' as const,
                    items: [...left.required, ...left.optional.map((o) => `${o} (optional)`)],
                    next: left.required[0] ?? left.optional[0],
                    metOn: basis.stage_label,
                  },
            });
          }
          // Met, with the user's own approval of the deliverable still to give, a non-blocking one too (L-489, a
          // client's Birch Hall: "I accept this output as finished" was asked before the objective was judged, then
          // judged not met after it was given). Asked now, once, on the version just judged; finishing reuses this
          // verdict for the same version (`stillMet`).
          // The user's own: a routine one too while every approval waits for them ("Ask me"). Only one the stage
          // needs: an optional acceptance stays the user's to tick and does not stop a met run (main's E2E, 9 Dec;
          // agreed 11 Oct, "it stopped twice to ask whether to carry on"). Birch Hall's double ask is still gone:
          // the objective is judged before the planner can ask for it (`judgeObjectiveFirst`).
          const mineLeft = !ctx.stage.transitions.default_next
            ? evaluateStage(ctx.template, ctx.stage.id, ctx.context).unmet.filter((c) => c.manual && c.blocking && (c.authority !== 'delegable' || ctx.project.routine_decisions !== 'handle'))
            : [];
          if (mineLeft.length) {
            const ownHead = ctx.bundles[ctx.stage.id]?.versions.at(-1);
            const on = `${basis.stage_label}${basis.version_number ? ` v${basis.version_number}` : ''}`;
            const reason = `The objective is met on ${on}. Your approval is left: "${mineLeft[0].label}".`;
            return finish(key, {
              ...judged, status: 'succeeded',
              output: `${reason} Evidence: "${assessment.basis_quote}". ${checked}${closedSaid}${deferredNote(ctx)}`,
              stop: { status: 'awaiting_decision', reason },
              // The approval's own stage's version, which the tick is drawn for (L-488): not the deliverable's.
              needs: { kind: 'tick_criterion', stageId: ctx.stage.id, criterionId: mineLeft[0].id, label: mineLeft[0].label, authority: 'reserved', ...(ownHead ? { checkedVersionId: ownHead.id } : {}) },
            });
          }
          // Met on this text; an approval given on an earlier one still needs
          // saying, or "done" reads as approved (5 Nov).
          const earlier = approvalsOnEarlierVersion(ctx.project, ctx.template, ctx.bundles)
            .map((a) =>
              a.sections
                ? ` Your approval "${a.approval}" was given on ${a.label} v${a.version}; since then only ${a.sections.changed.join(', ')} changed, so approve that on v${a.current}. ${a.sections.unchanged.join(', ')} are word for word as you approved them and stay approved.`
                : ` Your approval "${a.approval}" was given on ${a.label} v${a.version}; the current version is v${a.current}, so re-confirm it if it should stand.${a.since?.length ? ` Changed since: ${a.since.slice(0, 3).join('; ')}.` : ''}`
            )
            .join('');
          return finish(key, {
            ...judged, status: 'succeeded',
            output: `The objective is met on ${basis.stage_label}${basis.version_number ? ` v${basis.version_number}` : ''}: "${assessment.basis_quote}". ${checked}${closedSaid}${deferredNote(ctx)}${earlier}`,
            stop: { status: 'completed', reason: `Objective met.${deferredNote(ctx)}${earlier}` },
          });
        }
        // 25 Oct (Sean, quantum gravity): an objective that is still open is
        // not a stop while there is a next task that can be done now. Under
        // "handle them for me" Go adds it as a stage and starts it (at most
        // three a run); otherwise it proposes it, with the button to add it.
        // Investigations only: a writing workflow's unmet objective is fixed in
        // its own stages ("Have Go fix it"), not by adding new ones.
        const proposedNext = mayAddStages(ctx.template) ? executableNext(assessment) : null;
        // A task that only redoes a stage with text is that stage's repair, not a new
        // stage (18 Nov, hand pass: "Trim board memo to one page" beside the memo).
        const written = new Set(Object.entries(ctx.bundles).filter(([, b]) => (b?.versions.length ?? 0) > 0).map(([id]) => id));
        const redone = proposedNext ? redoesStage(ctx.template, written, proposedNext.title, proposedNext.work ?? '') : null;
        const next = redone ? null : proposedNext;
        if (next) {
          const open = openWithNextLine(assessment, next);
          const routine = ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle';
          const added = routine ? addedByRun(ctx.loadEvents ? await ctx.loadEvents() : [], ctx.run.id) : 0;
          if (routine && added < MAX_ADDED_PER_RUN) {
            const { design: stage } = await addStage(ctx, next, `The objective is still open; the next task can be done now: ${next.title}.`);
            return finish(key, {
              ...judged, status: 'succeeded',
              changes: { event_types: [...(judged.changes.event_types ?? []), 'stage_added'] },
              output: `${open} Added it as a stage, "${stage.label}", and started it: ${next.work || stage.instruction}. ` +
                `${holder ? `${holder.label} is rechecked from its results. ` : ''}${describeBasis(basis)}`,
            });
          }
          const reason = routine
            ? `${open} This run has already added ${MAX_ADDED_PER_RUN} stages; adding another is yours.`
            : `${open} Add it as a stage?`;
          return finish(key, {
            ...judged, status: 'succeeded',
            output: `${reason} ${describeBasis(basis)}`,
            stop: { status: 'awaiting_decision', reason },
            needs: { kind: 'add_stage' as const, stageId: ctx.stage.id, title: next.title, stageKind: next.kind, work: next.work },
          });
        }
        // Not met: the cycle is finished, the objective is not. With a named
        // blocker the run is blocked on it; otherwise it is the user's call.
        const performed = assessment.performed.length ? ` Done: ${assessment.performed.join('; ')}.` : ' No computation or investigation was recorded as performed.';
        const proposed = assessment.proposed_next.length ? ` Proposed, not done: ${assessment.proposed_next.join('; ')}.` : '';
        const line = pausedLine(assessment);
        // A blocker the user can answer is asked, not only reported (13 Oct,
        // Sean, workshop): the answer is recorded as a fact and the judged
        // stage revised with it (`answer` in use-go-loop).
        let asks = [...new Set(assessment.blockers.map((b) => b.ask?.trim()).filter((a): a is string => !!a))];
        // A question about something outside the document is no reason to stop (8 Nov).
        if (asks.length && ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle') {
          const kept: string[] = [];
          for (const ask of asks) {
            const screen = touchesObjective(ask)
              ? null
              : await api.agentScreenQuestion({ inputs: inputsFrom(ctx.project), question: ask, stage_label: holder?.label ?? ctx.stage.label, earlier_stages: [], reserved_approvals: [], delegation: delegationSentences(ctx.project), model: ctx.project.model }, ctx.signal).catch(() => null);
            if (screen?.verdict === 'real_world_action') await recordOpenActions(ctx, [screen.action], holder?.id ?? ctx.stage.id, 'screen');
            // Go's own extra holds nothing up (15 Nov, Sean: a backup volunteer it had suggested).
            else if (screen?.verdict !== 'optional_suggestion') kept.push(ask);
          }
          if (kept.length !== asks.length) assessment.blockers = assessment.blockers.filter((b) => !b.ask?.trim() || kept.includes(b.ask.trim()));
          asks = kept;
        }
        // A next task that can be done now, on a workflow that keeps its stages, is a fix to
        // those stages: not blocked by what only other work needs (6 Nov, production: "Can't
        // continue", about a contradiction in the memo that Go could fix).
        const blocked = assessment.blockers.length > 0 && !asks.length && !executableNext(assessment);
        // What was found unmet, by name, and what each button does (11 Oct,
        // survey brief: a pause that named nothing and asked nothing).
        const failed = unmetItems(assessment);
        // Every item about one other stage (18 Nov: the memo's length, on a check of
        // the paper): the card, its "fix" and Go's own repair go to that stage.
        const owner = ownerOfAll(failed, unmetElsewhere(ctx.template, ctx.context.measured ?? {}, holder?.id, failed));
        const notAdded = redone && proposedNext ? ` "${proposedNext.title}" is a change to ${redone.label}, not new work, so it was not added as a stage.` : '';
        // Tried twice since the user last changed anything, and still not met:
        // another repair is not offered (5 Nov, five presses on one review note).
        const fixes = failed.length
          ? objectiveFixes({
              events: ctx.loadEvents ? await ctx.loadEvents() : [],
              versions: Object.values(ctx.bundles).flatMap((b) => b?.versions ?? []),
              facts: ctx.project.facts ?? [],
            })
          : 0;
        return finish(key, {
          ...judged, status: 'succeeded',
          output: `${line}${performed}${proposed}${notAdded} ${describeBasis(basis)}${assessment.model_note ? ` The check's own words: "${assessment.model_note}"` : ''}`,
          stop: { status: blocked ? 'blocked' : 'awaiting_decision', reason: asks.length ? `${line} ${asks.join(' ')}` : line },
          ...(blocked ? {} : asks.length ? { needs: { kind: 'answer_question' as const, question: `${line} ${asks.join(' ')}` } } : {
            needs: {
              kind: 'objective_check' as const, stageId: owner ?? holder?.id ?? ctx.stage.id,
              finding: fixes >= MAX_OBJECTIVE_FIXES ? 'repair_limit' as const : failed.length ? 'unmet' as const : 'no_evidence' as const, items: failed,
              ...(fixes >= MAX_OBJECTIVE_FIXES ? { tried: fixes } : {}),
            },
          }),
        });
      }
      // What the planner usually means by it mid-project is "nothing more for
      // me on this stage". When the stage is only waiting for the user's
      // approval, say that, with the button: on production an Autonomous run
      // reached Analysis, could not move past its one required approval, and
      // "declared the objective complete" twice instead of asking for it.
      const waiting = evaluateStage(ctx.template, ctx.stage.id, ctx.context).unmet.filter((c) => c.blocking);
      if (waiting.length > 0 && waiting.every((c) => c.manual)) {
        const c = waiting[0];
        const reason = `${ctx.stage.label} has nothing left that I can do by myself. It is waiting for your approval: "${c.label}".`;
        return finish(key, {
          status: 'succeeded', toolsUsed: [], changes: {}, output: reason,
          stop: { status: 'awaiting_decision', reason },
          needs: { kind: 'tick_criterion', stageId: ctx.stage.id, criterionId: c.id, label: c.label, ...(c.hint ? { hint: c.hint } : {}) },
        });
      }
      {
        // 15 Nov (Sean, workshop): this stopped the run with "Revision is written,
        // but the work is not finished: Revision is not written yet" — the
        // finding for open work on a written deliverable, used for an unwritten
        // one. What is left is said as what it is, and under "handle them for
        // me" the run carries on to it rather than stopping.
        const holder = deliverableStage(ctx.template);
        const where = holder ? holder.short_label ?? holder.label : 'The deliverable';
        // 16 Nov, hand pass: "still to write" named the stage the run was on,
        // already drafted, and offered "Carry on to" it. Only a stage with
        // nothing written is still to write; carrying on means the first of
        // those after this one.
        const unwritten = stillToWrite(ctx.template, ctx.state, ctx.bundles);
        const here = ctx.template.stages.findIndex((s) => s.id === ctx.stage.id);
        const ahead = unwritten.find((s) => ctx.template.stages.indexOf(s) > here) ?? unwritten[0];
        const left = remainingStages(ctx.template, ctx.state);
        const next = ahead ? ahead.short_label ?? ahead.label : left.required[0] ?? left.optional[0];
        const required = unwritten.filter((s) => s.required !== false).map((s) => s.short_label ?? s.label);
        const todo = required.length ? required : [where];
        const routine = ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle';
        if (next && routine) {
          return finish(key, {
            status: 'succeeded', toolsUsed: [], changes: {},
            output: `Not finished: ${where} is not written yet. Still to write: ${todo.join(', ')}. Carrying on with ${next}.`,
          });
        }
        return finish(key, {
          status: 'succeeded', toolsUsed: [], changes: {},
          output: `The model judged the objective met, but the work is not finished: still to write — ${todo.join('; ')}. ${where} is not written yet.`,
          stop: { status: 'awaiting_decision', reason: `The work is not finished: still to write — ${todo.join('; ')}. Nothing is judged finished before it is written.` },
          needs: { kind: 'objective_check', stageId: ctx.stage.id, finding: 'not_written', items: todo, ...(next ? { next } : {}) },
        });
      }
    }

    default:
      return done(key, { status: 'failed', output: `Unknown action "${key}".`, toolsUsed: [], changes: {} });
  }
}

/** The finish's heading for rows still deferred, and for those closed since (8 Dec hand pass). */
export const DEFERRED_HEAD = ' Deferred, not blocking (none says a requirement is unmet): ';
export const CLOSED_HEAD = ' Deferred earlier, now closed: ';

/**
 * The deferred rows that do not hold the finish up, by stage, with why each
 * was deferred and why it does not block (peer item, 10 Oct email 6.6).
 *
 * A row the user's answer settled, or one a later version no longer bears out, is closed: it is named under
 * its own heading, never as deferred (8 Dec hand pass, a test story: "Objective met. Deferred, not blocking …"
 * listed Continuity check i3 and Critique i3, each "settled by your answer", and nothing else).
 */
export function deferredNote(ctx: Pick<PerformContext, 'context' | 'template'>): string {
  const label = (id: string) => ctx.template.stages.find((s) => s.id === id)?.label ?? id;
  const entries = Object.entries(ctx.context.deferred ?? {}).flatMap(([id, rs]) => rs.map((r) => ({ id, r })));
  const line = ({ id, r }: (typeof entries)[number]) => `${label(id)}: "${r.row}"${
    r.settled
      ? ` — settled by your answer: "${r.settled.replace(/[.\s]+$/, '')}"`
      : r.superseded
      ? ` — ${r.superseded.charAt(0).toLowerCase()}${r.superseded.slice(1).replace(/[.\s]+$/, '')}`
      : r.reason ? ` — deferred because ${r.reason.replace(/[.\s]+$/, '')}` : ''
  }`;
  const list = (rows: string[]) => `${rows.slice(0, 8).join('; ')}${rows.length > 8 ? `; and ${rows.length - 8} more` : ''}.`;
  const open = entries.filter((e) => !e.r.settled && !e.r.superseded).map(line);
  const closed = entries.filter((e) => e.r.settled || e.r.superseded).map(line);
  return `${open.length ? `${DEFERRED_HEAD}${list(open)}` : ''}${closed.length ? `${CLOSED_HEAD}${list(closed)}` : ''}`;
}

/** What the objective check found unmet, by name: measured and carried-forward checks first, then the criteria. */
export function unmetItems(a: Pick<ObjectiveAssessment, 'unmet' | 'criteria'>): string[] {
  if (a.unmet?.length) return a.unmet;
  return (a.criteria ?? []).filter((c) => c.verdict === 'not_met').map((c) => (c.basis ? `${c.requirement} — ${c.basis}` : c.requirement));
}

/** The deliverable as text, for the objective check: the manuscript for a long-form stage, else the head version. */
async function deliverableText(ctx: Pick<PerformContext, 'bundles' | 'template'>, stageId: string): Promise<string> {
  const stage = ctx.template.stages.find((s) => s.id === stageId);
  if (stage?.renderer === 'long_form') {
    // The chapters as they stand, read now, and only those with text: the page's
    // copy lags the job queue, and an empty chapter is not a chapter to judge.
    const bundles = await withCurrentLongForm(ctx.template, stage, ctx.bundles);
    return formatManuscript(manuscriptArtifactFor(ctx.template, stage, bundles)?.long_form?.outline ?? [], Number.POSITIVE_INFINITY);
  }
  return ctx.bundles[stageId]?.versions.at(-1)?.content ?? '';
}

/**
 * A stage's evaluation with its measured criteria judged on the text just
 * saved rather than the text the context was read from (L-63). Only the
 * measured criteria change; every other requirement stands as evaluated.
 */
export function withFreshMeasurements(evaluation: StageEvaluation, measured: boolean, stillUnmet: readonly string[]): StageEvaluation {
  if (!measured) return evaluation;
  // The new text's measurements replace the old text's, failing ones included:
  // a repair that broke a limit the old text met is not complete (12 Oct, Diligence).
  const others = evaluation.unmet.filter((c) => !c.id.startsWith('measured.'));
  const fresh = stillUnmet.map((line, i) => ({ id: `measured.fresh.${i}`, label: line, satisfied: false, blocking: true, detail: line }));
  const unmet = [...others, ...fresh];
  return { ...evaluation, unmet, canAdvance: !unmet.some((c) => c.blocking) };
}

/**
 * The evaluation with the stage's approvals read against the version just saved (L-362). The
 * context was built before the save, when the approval was on the head: Go's repair of Copper
 * Fern's memo then marked it complete on the v1 approval (29 Nov). An approval that does not stand
 * for the new text is unmet, so the stage stays open, awaiting approval.
 */
export function withApprovalsOnVersion(
  evaluation: StageEvaluation,
  project: Parameters<typeof approvalsLeftBehind>[0],
  stage: StageDefinition,
  versions: Parameters<typeof approvalsLeftBehind>[2],
  version: { id: string; content: string; source_operation?: string }
): StageEvaluation {
  const all = versions.some((v) => v.id === version.id)
    ? versions
    : [...versions, { id: version.id, content: version.content, version_number: (versions.at(-1)?.version_number ?? 0) + 1, source_operation: version.source_operation ?? 'agent_revise' }];
  const behind = new Set(approvalsLeftBehind(project, stage, all, version));
  if (!behind.size) return evaluation;
  const criteria = evaluation.criteria.map((c) => (behind.has(c.id) ? { ...c, satisfied: false } : c));
  const unmet = criteria.filter((c) => !c.satisfied);
  return { ...evaluation, criteria, unmet, canAdvance: unmet.every((c) => !c.blocking) };
}

/**
 * How long one Go step may run before it is stopped (L-376): long enough for the slowest honest step
 * (a long text revised in parts, each call bounded by the backend's 760 s), short enough that a stall
 * ends. A step on a long text is given more.
 */
export function stepTimeLimitMs(actionKey: string, headChars: number): number {
  const writes = ['revise_stage', 'recheck_stage', 'apply_findings', 'return_to_stage', 'draft_stage', 'continue_writing', 'draft_sections', 'revise_sections'].includes(actionKey);
  if (!writes) return 12 * 60_000;
  return headChars >= 40_000 ? 30 * 60_000 : 20 * 60_000;
}

/** Two descriptions of work to go back for say the same (L-375): most of their words are shared. */
export function sameWork(a: string, b: string): boolean {
  const words = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared / Math.min(x.size, y.size) >= 0.6;
}

/** A stage's measured requirements that fail, as "Label — measured detail" (L-63). */
function unmetMeasurements(ctx: Pick<PerformContext, 'context'>, stageId: string, only: { limitsOnly?: boolean; evidenceOnly?: boolean } = {}): string[] {
  return (ctx.context.measured?.[stageId] ?? [])
    .filter((m) => !m.satisfied)
    .filter((m) => (only.limitsOnly ? m.id !== EVIDENCE_MEASUREMENT : only.evidenceOnly ? m.id === EVIDENCE_MEASUREMENT : true))
    .map((m) => `${m.label} — measured ${m.detail ?? 'not met'}`);
}

/** The measurement of results called calculated or verified (L-118): not a limit, so never met by cutting. */
const EVIDENCE_MEASUREMENT = 'measured.evidence';

/**
 * A repair that would have to drop headings to meet a limit asks the user,
 * one question per thing that needs them, each on its own numbered line
 * (31 Oct, Sean: "The stop reason is unreadable … list each block reason
 * separately, as a plain question"). The limit is the decision; a result
 * called verified without a source, if any, is asked about on its own line.
 */
export function cutToFitQuestions(input: { label: string; kept: string; limits: readonly string[]; dropped: readonly string[]; evidence: readonly string[] }): { question: string; questions: string[] } {
  const questions = [
    `${input.limits.length === 1 ? 'The limit' : 'The limits'} ${input.limits.join('; ')}. Meeting ${input.limits.length === 1 ? 'it' : 'them'} would drop ${input.dropped.join(', ')}. Should the limit change, or should ${input.label} be cut to fit even if those go?`,
    ...input.evidence.map((e) => {
      const what = e.replace(/^Results called calculated or verified have the evidence — measured\s*/, '').replace(/\s+— call each reasoned[\s\S]*$/, '');
      return `Separately, results are called calculated or verified with nothing behind them: ${what}. Should I cite what backs each one, or call them reasoned instead?`;
    }),
  ];
  const lead = `I have not saved a new version of ${input.label}; ${input.kept} stays as it is.`;
  const question = questions.length === 1 ? `${lead} ${questions[0]}` : `${lead} ${questions.length} things need you:\n${questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`;
  return { question, questions };
}

/** Each of a stage's measured requirements on new text, with its count: "Output: at most 200 words — 187 words". */
function measuredValues(ctx: Pick<PerformContext, 'project' | 'template'>, stage: StageDefinition, content: string): string[] {
  return measureStageContent(ctx.project, ctx.template, stage, content).map((m) => `${m.label} — ${m.value ?? (m.satisfied ? 'met' : m.detail ?? 'not met')}`);
}

/**
 * The part-scoped word limits a stage's text fails ("Executive update: at
 * most 100 words"), each with a heading of its own to revise — or nothing,
 * when anything else fails too and the whole text has to be revised.
 */
export function failingParts(ctx: Pick<PerformContext, 'project' | 'template'>, stage: StageDefinition, content: string): MeasurableRequirement[] {
  const measured = stageRequirements(ctx.project, ctx.template, stage).map(({ requirement, whole }) => ({ requirement, m: measure(requirement, content, whole) }));
  const failing = measured.filter(({ m }) => m && !m.satisfied);
  const parts = failing.filter(({ requirement: r }) => r.kind === 'words' && isPart(r) && sectionFor(content, r.subject) !== null);
  return parts.length && parts.length === failing.length ? parts.map(({ requirement }) => requirement) : [];
}

/**
 * The repaired parts from `generated` set into `head`, everything else as it
 * was in `head`. The model's "What changed:" line is kept in front, for the
 * version's record.
 */
export function onlyParts(head: string, generated: string, parts: readonly MeasurableRequirement[]): string {
  const { note, body } = splitChangeNote(generated);
  let out = head;
  for (const r of parts) out = replaceSection(out, body, r.subject) ?? out;
  return note ? `What changed: ${note}\n\n${out}` : out;
}

/**
 * A Go revision checked against the version it was made from (14 Oct): the
 * short lines it dropped without being asked are put back, unless they state a
 * value a fact has replaced; when the project says not to invent details, the
 * personal details it added are named. Each finding is a sentence for the
 * step's record.
 */
async function keptAndSupplied(
  ctx: PerformContext,
  head: string,
  content: string,
  asked: string,
  superseded: readonly SupersededValue[],
  /** The work itself changed since `head` (L-327): nothing of it is put back. */
  rewrite = false,
  /** The stage being revised: the versions it names for other stages are read against the saved ones. */
  stageId: string = ctx.stage.id,
  /** A fact or the brief changed since `head`: what it moved is not put back (L-403). */
  changed = false
): Promise<{ content: string; notes: string[] }> {
  if (!head.trim() || !content.trim()) return { content, notes: [] };
  const removed = notRemovedByUser(ctx.project.removed_text);
  // A line of the earlier version is read in that version: a figure it works
  // out there is its own, whatever value a fact replaced.
  // A note to the user at the end of the earlier version is not a line of it
  // to keep (4 Nov, Lakeside: each removal brought a note back).
  const kept = keepUnasked(splitUserNote(head).body, content, asked, (line) => leftoverValues(line, superseded, { derivedIn: head }).length === 0 && removed(line) && !isChangeNote(line), rewrite, changed);
  const notes: string[] = [];
  if (kept.restored.length) notes.push(`Kept ${describeLines(kept.restored)}, which the revision dropped without being asked.`);
  if (kept.reported.length) notes.push(`No longer there: ${describeLines(kept.reported, 2)}.`);
  if (noInventedDetails(ctx.project)) {
    const claims = await addedClaims({ before: head, after: kept.text, supplied: suppliedText(ctx.project), instruction: asked, model: ctx.project.model });
    if (claims.length) notes.push(`It adds details you did not supply: ${describeLines(claims.map((c) => c.quote), 3)} — take them out in the side chat, or tell me the real ones.`);
  }
  // A step it gives a named person that nobody gave them (28 Nov, Sean, Flint; L-334): "Maya is
  // the internal training lead" became "Owner: Maya — lead the 10 a.m. session", with the
  // facilitators still unengaged.
  const duties = await dutiesNobodyGave(ctx.project, 'the revision', head, kept.text, ctx.signal);
  if (duties.length) notes.push(`It gives people steps the material does not give them: ${describeLines(duties.map((c) => c.quote), 3)}. Check them before anyone acts on this version.`);
  // The versions it names for other stages, from the saved record (28 Nov, Larkspur; L-341).
  const refs = refreshVersionRefs(kept.text, versionConflicts(ctx.template, ctx.bundles, ctx.project, stageId, kept.text));
  if (refs.changed.length) notes.push(`Wrote the saved version numbers: ${refs.changed.join('; ')}.`);
  // A quote of a cited version is that version's words, copied in code (L-480).
  const target = ctx.template.stages.find((s) => s.id === stageId);
  const quoted = target && rendererHoldsItems(target.renderer) ? { text: refs.text, changed: [] as string[] } : fixCitedQuotes(refs.text, citedQuoteConflicts(ctx.template, ctx.bundles, stageId, refs.text));
  if (quoted.changed.length) notes.push(`Quoted word for word as cited: ${quoted.changed.join('; ')}.`);
  return { content: quoted.text, notes };
}

/**
 * The approvals given on the version a repair just replaced (L-117, 26 Oct;
 * Sean: an approval on an older version was shown, never asked again). Under
 * "Handle them for me" a routine one is checked against the new version and
 * committed on it, as any routine approval is; one that no longer holds is
 * said, and stays as given on its version. A reserved approval stays the
 * user's: said, never ticked again by Go. Each finding is a sentence for the
 * step's record.
 */
/**
 * Whether a routine approval holds on this text, read the same way wherever Go asks (L-470). An approval that only
 * restates "every finding is decided" is counted on the table's rows; a findings table is said to be one, so an
 * approval "once accepted fixes are applied" is judged on its decisions, never on prose the table does not have.
 * 7 Dec hand pass on a copy of a client's Alder project: re-confirming "I approve the check's conclusion that the
 * packet matches the brief once accepted fixes are applied" on Check against brief v3 asked without that, was "not
 * met" ("the stage text is only a list of eight accepted findings"), and the approval was left on v2 for good.
 */
export async function checkRoutineApproval(
  ctx: Pick<PerformContext, 'project' | 'signal'> & Partial<Pick<PerformContext, 'template' | 'bundles' | 'loadEvents'>>,
  stage: StageDefinition,
  criterion: Pick<ExitCriterion, 'label'>,
  text: string
): Promise<{ met: boolean; reason: string; counted?: true }> {
  const decided = restatesTriage(criterion.label) ? findingsAllDecided(stage, text) : null;
  // Counted on the table's rows, with no model call.
  if (decided) return { met: true, reason: `Every finding on ${stage.label} has a decision (${decided} of ${decided}), each recorded on its row with its reason.`, counted: true };
  // The record the approval rests on (L-505): the stage's versions, the approvals on record and the text it cites.
  const events = ctx.loadEvents ? await ctx.loadEvents().catch(() => [] as readonly WorkflowEvent[]) : [];
  // A version Go has just saved may not be in the page's stages yet: listed as the one this check reads.
  const head = ctx.bundles?.[stage.id]?.versions.at(-1);
  const reading = ctx.bundles && head && stage.renderer !== 'long_form' && head.content !== text
    ? withHead(ctx.bundles, stage.id, { ...head, id: `${head.id}:checking`, version_number: head.version_number + 1, created_at: new Date().toISOString(), source_operation: 'agent_revise', content: text })
    : ctx.bundles;
  const history = ctx.template && reading ? checkRecord(ctx.template, reading as Record<string, StageArtifactBundle>, events, stage.id, text) : [];
  return api.agentCheckCriterion(
    {
      inputs: inputsFrom(ctx.project), stage_label: stage.label, criterion: criterion.label, content: text,
      ...(ctx.template ? { measured: measuredLines(ctx.project, ctx.template, stage, text) } : {}),
      ...(history.length ? { history } : {}),
      findings_table: isTriageTable(itemSchemaFor(stage)), model: ctx.project.model,
    },
    ctx.signal
  );
}

/**
 * Close the stages the user reopened and has since approved on their current version, when every exit criterion
 * on them is met (L-474). Only those: a reopened stage the user has not approved since is still theirs to change.
 * Returns the labels closed, as `remainingStages` names them.
 */
async function closeApprovedReopened(ctx: PerformContext): Promise<string[]> {
  const candidates = reopenedStages(ctx.template, ctx.state).filter((s) => s.id !== ctx.stage.id);
  if (!candidates.length || !ctx.loadEvents) return [];
  const events = await ctx.loadEvents();
  const closed: string[] = [];
  for (const s of candidates) {
    const head = ctx.bundles[s.id]?.versions.at(-1);
    if (!head || !evaluateStage(ctx.template, s.id, ctx.context).canAdvance) continue;
    const reopenedAt = events.reduce((at, e, i) => (e.stage_id === s.id && e.type === 'stage_reopened' ? i : at), -1);
    const since = events.slice(reopenedAt + 1);
    const approvals = s.exit_criteria.filter((c) => c.check === 'manual');
    const approvedSince = approvals.length > 0 && approvals.every((c) =>
      since.some((e) => e.type === 'approval_given' && e.stage_id === s.id && e.payload?.criterion_id === c.id && e.payload?.version_id === head.id)
    );
    if (!approvedSince) continue;
    await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
      type: 'stage_marked_complete', stage_id: s.id, actor: 'system', agent_run_id: ctx.run.id,
      reason: `You approved v${head.version_number} after reopening it, and every requirement on it is met.`,
      payload: { evidence_version_id: head.id, closed_after_approval: true },
    });
    closed.push(s.short_label ?? s.label);
  }
  if (closed.length) await ctx.afterStageEvent();
  return closed;
}

/**
 * The approvals an open item waits on, when an approval is all it waits on: one given on an earlier
 * version, or the manual approvals a written stage has not been given. Anything else is not an approval
 * the user can give with a tick, and gives nothing (L-472).
 */
export function approvalsAskedBy(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle>,
  item: OutstandingItem
): { stageId: string; criterionId: string; label: string; approval: string; current: number; version?: number }[] {
  if (item.kind === 'approval_on_earlier_version') {
    return item.criterionId ? [{ stageId: item.stageId, criterionId: item.criterionId, label: item.label, approval: item.approval, current: item.current, version: item.version }] : [];
  }
  if (item.kind !== 'unmet_blocking') return [];
  const stage = template.stages.find((s) => s.id === item.stageId);
  const head = bundles[item.stageId]?.versions.at(-1);
  if (!stage || !head?.content.trim()) return [];
  const criteria = item.criteria.map((l) => stage.exit_criteria.find((c) => c.check === 'manual' && c.label === l));
  if (!criteria.length || criteria.some((c) => !c)) return [];
  return criteria.map((c) => ({ stageId: stage.id, criterionId: c!.id, label: stage.short_label || stage.label, approval: c!.label, current: head.version_number }));
}

/**
 * One routine approval given on an earlier version, checked on this one as the commit checks it and
 * committed on it when it holds. Under "handle them for me" only; the caller decides that.
 */
async function reconfirmRoutine(
  ctx: Pick<PerformContext, 'project' | 'run' | 'signal' | 'commitCriterion'> & Partial<Pick<PerformContext, 'template'>>,
  stage: StageDefinition,
  c: ExitCriterion,
  versionId: string,
  content: string
): Promise<{ committed: boolean; line: string }> {
  const check = await checkRoutineApproval(ctx, stage, c, content);
  if (!check.met) {
    return { committed: false, line: `"${c.label}" was approved on an earlier version and does not hold on this one — ${check.reason} It stays approved for that version only; I will revise toward it.` };
  }
  await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
    type: 'criterion_committed',
    stage_id: stage.id,
    actor: 'system',
    agent_run_id: ctx.run.id,
    reason: check.reason,
    payload: { criterion_id: c.id, policy: 'routine_decisions', evidence_version_id: versionId, reconfirmed: true },
  });
  await ctx.commitCriterion!(stage.id, c.id, versionId);
  return { committed: true, line: `"${c.label}" re-confirmed on the new version under your routine-decision policy — ${check.reason}` };
}

export async function reconfirmApprovals(
  ctx: Pick<PerformContext, 'project' | 'run' | 'signal' | 'commitCriterion'> & Partial<Pick<PerformContext, 'template'>>,
  stage: StageDefinition,
  versionId: string,
  content: string,
  /**
   * Routine approvals the repaired stage still lacks although no box shows
   * them ticked: they are checked and committed like any other (2 Nov, prod:
   * "This list matches the requirements I gave" was committed on v3, its box
   * was lost, and every recheck of Requirements "stayed reopened until" it —
   * two repairs that changed nothing, then "did not settle it").
   */
  unmetRoutine: readonly string[] = [],
  committed?: string[]
): Promise<string[]> {
  const ticked = ctx.project.manual_checks ?? {};
  const given = ctx.project.manual_check_versions ?? {};
  const stale = stage.exit_criteria.filter(
    (c) => c.check === 'manual' && ((ticked[c.id] && given[c.id] !== versionId) || (c.authority === 'delegable' && unmetRoutine.includes(c.id)))
  );
  if (!stale.length) return [];
  const lines: string[] = [];
  const yours = stale.filter((c) => c.authority !== 'delegable' || ctx.project.routine_decisions !== 'handle' || !ctx.commitCriterion);
  for (const c of stale.filter((x) => !yours.includes(x))) {
    const one = await reconfirmRoutine(ctx, stage, c, versionId, content);
    if (one.committed) committed?.push(c.id);
    lines.push(one.line);
  }
  if (yours.length) {
    const one = yours.length === 1;
    lines.push(`Your approval${one ? '' : 's'} ${yours.map((c) => `"${c.label}"`).join(', ')} ${one ? 'was' : 'were'} given on an earlier version of ${stage.label}; ${one ? 'it stands' : 'they stand'} for that version until you re-confirm in its checklist.`);
  }
  return lines;
}

/** The same requirements measured on new text, before it is saved. */
/**
 * A whole-text word limit missed by a wide margin may be one part's limit read as the whole's: what
 * Go could not establish is said, so the stop can be answered (Sean, 27 Nov, Cedar Street: 70 words
 * held against a 247-word checklist through five repairs).
 */
export function wholeLimitMayBeAPart(unmet: readonly string[]): boolean {
  return unmet.some((u) => {
    const m = /^The deliverable: at most (\d[\d,]*) words — measured (\d[\d,]*) words/.exec(u);
    return Boolean(m) && Number(m![2].replace(/,/g, '')) >= 2 * Number(m![1].replace(/,/g, ''));
  });
}

function unmetMeasurementsOf(ctx: Pick<PerformContext, 'project' | 'template'>, stage: StageDefinition, content: string): string[] {
  return measureStageContent(ctx.project, ctx.template, stage, content)
    .filter((m) => !m.satisfied)
    .map((m) => `${m.label} — measured ${m.detail ?? 'not met'}`);
}

/**
 * Repair a reopened manuscript stage (Drafting, Revision): the sections the
 * reason concerns are revised with it, each against its current saved record
 * (C9), then the stage is closed again when its own requirements hold (L-64,
 * 9 Oct). Until then a manuscript was "the user's editor" and a reopened one
 * stayed reopened.
 *
 * 17 Nov (Sean's book): every written section was rewritten, for a retitle the
 * chapters already carried, and each Resume queued the whole book again while
 * the last pass was still running: 26 sections, twelve times, about $63, and
 * the text did not change. Now a pass still running is waited for, never queued
 * again; the sections to rewrite are chosen first (`repairTargets`); and a
 * change already in the chapters closes the stage with nothing rewritten.
 */
async function recheckManuscript(
  ctx: PerformContext,
  key: string,
  target: StageDefinition,
  why: string,
  superseded: readonly SupersededValue[],
  /** When the change that reopened it was recorded: sections all written after it need nothing (L-512). */
  since?: string
): Promise<StepOutcome> {
  const holder = manuscriptArtifactFor(ctx.template, target, ctx.bundles);
  const fresh = holder ? await getArtifact(holder.id) : null;
  const outline = fresh?.long_form?.outline ?? [];
  // Each section's text before this step, to tell a pass that changed nothing.
  const textBefore = new Map(outline.map((s) => [s.id, (s.content ?? '').trim()]));
  if (!fresh || !writtenSections(outline).length) return refreshUnwrittenPlan(ctx, key, target, why);
  if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
  const append = ctx.appendStageVersion;
  const holderStageId = fresh.stage_id ?? target.id;
  const holderLabel = ctx.template.stages.find((s) => s.id === holderStageId)?.label ?? target.label;
  const jobs = await listProjectJobs(ctx.project.id).catch(() => []);
  const running = pendingJobs(jobs.filter((j) => j.payload?.artifact_id === fresh.id))
    .map((j) => String(j.payload?.section_id ?? ''))
    .filter(Boolean);

  // A numbered heading the reason quotes that only the joined text holds is said plainly, before anything else
  // (L-516): PromptMaster numbers the headings itself when it joins the sections, so no rewrite can remove it.
  // 12 Dec production pass on a Book: the model chose all three sections for "the headings carry no numbers", each
  // came back word for word the same, and Go said Drafting "was repaired" while it still read
  // "## 1. The Last Climb Up the Stairs". Asked again, the sections had been rewritten (unchanged) for another reason
  // after the requirement, and the stage closed as "written after the change" with the numbers still there.
  const numbered = numberedHeadingsQuoted(why, outline);
  if (numbered.length) {
    return done(key, {
      status: 'failed', toolsUsed: [], changes: {},
      output: `The saved text of ${target.label} still has ${numbered.map((q) => `"${q}"`).join(' and ')}. PromptMaster numbers the section headings itself when it joins the sections; the sections' own titles carry no numbers, so rewriting them cannot change this. Nothing was rewritten: whether the numbering stays is yours to decide (${why}).`,
    });
  }

  // Every written section was written after the change that reopened the stage (L-512, the client's Aster Queue on
  // 11 Dec: the chapters were drafted from the corrected evidence, and Drafting still read "reopened"). None of them
  // was written against the old text, so none is rewritten; the stage closes when its own requirements hold.
  const written = writtenSections(outline);
  const sinceAt = since ? Date.parse(since) : NaN;
  if (Number.isFinite(sinceAt) && !running.length && written.every(({ section }) => Date.parse(section.generated_at ?? '') > sinceAt)) {
    return closeRepairedManuscript(ctx, key, target, why, {
      status: 'succeeded', toolsUsed: [],
      changes: { checked_unchanged: true, rewritten_after: true, sections_written: [] },
      output: `Every written section of ${target.label} (${written.length}) was written after the change, so none was written against the old text and nothing was rewritten.`,
    });
  }

  let wrote: StepOutcome;
  let rewritten: string[];
  if (running.length) {
    // A pass an earlier step started is still being written: wait for it.
    rewritten = [...new Set(running)];
    wrote = await waitForSections(ctx, key, rewritten, 'Repaired', { artifactId: fresh.id, outline }, { timeoutMs: repairWaitMs(rewritten.length), stageId: target.id });
  } else {
    const pick = await repairTargets(ctx, outline, why, superseded);
    if (pick.kind === 'unknown') {
      return done(key, {
        status: 'failed', toolsUsed: ['model'], changes: {},
        output: `Could not tell which sections of ${target.label} the change concerns, so nothing was rewritten (${why}).`,
      });
    }
    if (pick.kind === 'already') {
      return closeRepairedManuscript(ctx, key, target, why, {
        status: 'succeeded', toolsUsed: ['model'],
        changes: { checked_unchanged: true, sections_written: [] },
        output: `Checked the chapters before rewriting any: ${pick.note || 'they already reflect this change'}. Nothing was rewritten.`,
      });
    }
    const events = await listWorkflowEvents(ctx.project.id);
    const ids = await enqueueRevisionJobs({
      project: ctx.project, artifactId: fresh.id, stageId: target.id, outline, mode: modeForStage(ctx.project, target),
      approvedOutlineVersionId: approvedOutlineVersionId(events),
      brief: {
        stageLabel: target.label,
        instruction: recheckInstruction(target.label, why, superseded, 'section'),
        findings: [{ source: 'Why it was reopened', text: why }],
        sources: [],
        repair: true,
        ...(ctx.template.outline_stage === 'derived' ? { records: sectionRecords(ctx.template, ctx.state, ctx.bundles) } : {}),
      },
      targets: pick.targets,
      stageHint: target.entry_prompt_hint,
      jobs,
      saveSnapshot: (v) => append(holderStageId, holderLabel, v, undefined, { writtenFor: target.id }),
    });
    rewritten = ids;
    wrote = await waitForSections(ctx, key, ids, 'Repaired', { artifactId: fresh.id, outline }, { timeoutMs: repairWaitMs(ids.length), stageId: target.id });
    if (wrote.status === 'succeeded') {
      const left = writtenSections(outline).length - ids.length;
      if (left > 0) wrote = { ...wrote, output: `${wrote.output} The other ${left} section${left === 1 ? ' was' : 's were'} left as they are: the change does not concern them.` };
    }
  }
  if (wrote.status !== 'succeeded') return wrote;
  await ctx.refresh?.();
  // "Repaired" is not taken on trust (8 Nov, production: "Repaired 14 sections"
  // twice, and the pension clause's section number never changed). What was
  // to change is looked for in what was written; if it isn't there the stage
  // stays reopened and the step says what didn't land.
  const notLanded = await chaptersNotLanded(ctx, fresh.id, target.label, why, superseded, rewritten);
  if (notLanded) return done(key, { ...wrote, status: 'failed', output: `${wrote.output} ${notLanded}` });
  // A pass whose every section came back word for word the same changed nothing, and says so: it is not a repair
  // (12 Dec production pass on a Book: "Repaired 3 sections" when all three were unchanged).
  if (await rewroteNothing(fresh.id, textBefore, rewritten)) {
    const n = rewritten.length;
    return closeRepairedManuscript(ctx, key, target, why, {
      ...wrote,
      changes: { ...wrote.changes, checked_unchanged: true, sections_written: [] },
      output: `Rewrote ${n === 1 ? 'the section' : `the ${n} sections`} the change concerns; ${n === 1 ? 'it' : 'each'} came back word for word the same, so nothing in ${target.label} changed.`,
    });
  }
  return closeRepairedManuscript(ctx, key, target, why, wrote);
}

/** Every section a pass rewrote reads now exactly as it did before the pass. Pure but for the read. */
export async function rewroteNothing(artifactId: string, before: ReadonlyMap<string, string>, rewritten: readonly string[]): Promise<boolean> {
  if (!rewritten.length) return false;
  const now = (await getArtifact(artifactId).catch(() => null))?.long_form?.outline ?? [];
  return rewritten.every((id) => {
    const is = now.find((s) => s.id === id);
    return before.has(id) && Boolean(is) && (is!.content ?? '').trim() === before.get(id);
  });
}

/**
 * The original a brief keeps unchanged for reviewer comments, reopened by a change (12 Dec production pass, a Cobalt
 * rebuild: recording the reviewer's comments as a fact reopened "Original reminder" to be rewritten, when the brief
 * says to "save the revised note alongside the unchanged original"). It is closed again on the version it has, with
 * no model call: what changed goes into the stages after it.
 */
async function keptAsOriginal(ctx: PerformContext, key: string, target: StageDefinition): Promise<StepOutcome | null> {
  const head = ctx.bundles[target.id]?.versions.at(-1);
  if (!head?.content?.trim()) return null;
  const hold = reviewerHold({
    brief: [ctx.project.objective, ctx.project.constraints],
    template: ctx.template,
    versions: (id) => ctx.bundles[id]?.versions ?? [],
    facts: ctx.project.facts ?? [],
  });
  if (!hold || hold.originalStageId !== target.id) return null;
  const evaluation = evaluateStage(ctx.template, target.id, ctx.context);
  const onlyApprovalLeft = !evaluation.canAdvance && evaluation.unmet.filter((c) => c.blocking).every((c) => c.manual);
  const actor = stageMoveActor(ctx.run.policy, ctx.approvedByUser);
  const reason = `Kept as written: your brief says "${hold.quote.slice(0, 300)}" v${head.version_number} stays the original; what changed goes into the stages after it.`;
  await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, onlyApprovalLeft
    ? { type: 'stage_advanced', stage_id: target.id, actor, agent_run_id: actor === 'system' ? ctx.run.id : null, reason, payload: { left_version_id: head.id, awaiting_approval: true, checked_unchanged: true, kept_original: true } }
    : { type: 'stage_marked_complete', stage_id: target.id, actor, agent_run_id: actor === 'system' ? ctx.run.id : null, reason, payload: { evidence_version_id: head.id, checked_unchanged: true, kept_original: true } });
  await ctx.afterStageEvent();
  return done(key, {
    status: 'succeeded',
    toolsUsed: [],
    changes: { checked_unchanged: true, stage_closed: true, event_types: [onlyApprovalLeft ? 'stage_advanced' : 'stage_marked_complete'] },
    output: `${target.label} v${head.version_number} was kept as the original, unchanged: your brief keeps it as written beside the revised version.`,
  });
}

/**
 * A reopened stage, checked against what changed before it is rewritten (17
 * Nov). Sean: "a small change [should] get a quick check of the two drafts it
 * affects, while a bigger change gets a deeper review". A save on an earlier
 * stage reopens every finished stage after it; here the change itself (the
 * earlier stage's text before and after) is put beside this stage's summary in
 * one small call (`assess-change`). Not relied on: the stage is marked complete
 * again on the version it already has, with nothing rewritten. Relied on, or
 * any doubt (no single earlier stage, a version not loaded, a failed call, a
 * gate that does not hold): null, and the stage is rewritten as before.
 */
async function keptAfterCheck(ctx: PerformContext, key: string, target: StageDefinition, why: string): Promise<StepOutcome | null> {
  const head = ctx.bundles[target.id]?.versions.at(-1);
  if (!head?.content?.trim()) return null;
  // What this stage was built on: the earlier stages as they stood when its current version was written.
  const changes = upstreamChanges(ctx.template, ctx.bundles, target.id, head.created_at);
  if (!changes?.length) return null;
  // Finished, or finished but for the user's approval (L-483): anything else is still being written, and is rewritten.
  const evaluation = evaluateStage(ctx.template, target.id, ctx.context);
  const goCommitsRoutine = ctx.project.routine_decisions === 'handle' && Boolean(ctx.commitCriterion);
  const onlyApprovalLeft = !evaluation.canAdvance && evaluation.unmet.filter((c) => c.blocking).every((c) => c.manual && (target.exit_criteria.find((x) => x.id === c.id)?.authority !== 'delegable' || !goCommitsRoutine));
  if (!evaluation.canAdvance && !onlyApprovalLeft) return null;
  // A check whose findings quote what the change took out is checked again (1 Dec second pass, Pine Bell).
  const rows = rendererHoldsItems(target.renderer) ? parseItems(head.content) ?? [] : [];
  if (rows.length && findingsQuoteChange(rows.map((r) => `${r.finding ?? ''} ${r.suggested_change ?? ''}`), changes)) return null;
  // A text that names a changed stage at its older version is rewritten, whatever a model would say (L-505).
  const namesOf = (id: string) => {
    const st = ctx.template.stages.find((x) => x.id === id);
    return st ? stageNames(st) : [];
  };
  if (citesEarlierVersion(head.content, changes, namesOf)) return null;
  const artifact = ctx.bundles[target.id]?.artifact;
  const figures = artifact?.key_figures?.figures ?? [];
  // Each earlier stage's change, side by side, within one request.
  const room = Math.max(3_000, Math.floor(12_000 / changes.length));
  const windows = changes.map((c) => ({ c, ...changeWindow(c.before.content, c.after.content, room) }));
  const one = changes.length === 1;
  const named = changes.map((c) => `"${c.label}"`).join(one ? '' : ' and ');
  let affected = true;
  try {
    const impact = await api.assessChange({
      // `field` takes the brief's own fields; an earlier stage is named in `label` (17 Nov:
      // the stage's name in `field` was refused, 422, and every stage was rewritten).
      field: 'earlier_stage',
      label: one ? `the earlier stage ${named}` : `the earlier stages ${named}`,
      before: one ? windows[0].before : windows.map((w) => `## ${w.c.label}\n${w.before}`).join('\n\n'),
      after: one ? windows[0].after : windows.map((w) => `## ${w.c.label}\n${w.after}`).join('\n\n'),
      stages: [{
        stage_id: target.id,
        label: target.label,
        summary: (artifact?.summary?.trim() || summariseStageContent(target, head.content)).slice(0, 2_000),
        figures: figures.slice(0, 60).map((f) => `${f.name}: ${f.value}`),
        computed: figures.some((f) => f.source === 'sandbox'),
        // What the stage is there to check (28 Nov, Flint; L-334): "Check that owners are named only
        // where the facts name them" was kept unchecked after owner rows were added before it.
        ...(target.entry_prompt_hint?.trim() ? { checks: target.entry_prompt_hint.trim().slice(0, 800) } : {}),
      }],
      model: ctx.project.model || undefined,
    });
    affected = impact.affected.some((a) => a.stage_id === target.id);
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    return null;
  }
  if (affected) return null;
  const actor = stageMoveActor(ctx.run.policy, ctx.approvedByUser);
  const what = changes.map((c) => `${c.label} (v${c.before.number} to v${c.after.number})`).join(' and ');
  if (onlyApprovalLeft) {
    // Kept as it is, still waiting for the user's approval of the same version: no new version, nothing re-asked.
    await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
      type: 'stage_advanced',
      stage_id: target.id,
      actor,
      agent_run_id: actor === 'system' ? ctx.run.id : null,
      reason: `Checked after a change: ${what} changed, and nothing in ${target.label} relied on what changed. Your approval is asked on v${head.version_number}, as before.`,
      payload: { left_version_id: head.id, repaired_after: why, awaiting_approval: true, checked_unchanged: true },
    });
    await ctx.afterStageEvent();
    return done(key, {
      status: 'succeeded',
      toolsUsed: ['model'],
      changes: { checked_unchanged: true, stage_closed: true, event_types: ['stage_advanced'] },
      output: `Checked ${target.label} against the change to ${what} before rewriting it: nothing in it relied on what changed, so v${head.version_number} was kept as it is. It still waits for your approval.`,
    });
  }
  await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
    type: 'stage_marked_complete',
    stage_id: target.id,
    actor,
    agent_run_id: actor === 'system' ? ctx.run.id : null,
    reason: `Checked after a change: ${what} changed, and nothing in ${target.label} relied on what changed.`,
    payload: { evidence_version_id: head.id, checked_unchanged: true, repaired_after: why, ...(actor === 'user' && ctx.approvedByUser ? { via: 'go_approve' } : {}) },
  });
  await ctx.afterStageEvent();
  return done(key, {
    status: 'succeeded',
    toolsUsed: ['model'],
    changes: { checked_unchanged: true, stage_closed: true, event_types: ['stage_marked_complete'] },
    output: `Checked ${target.label} against the change to ${what} before rewriting it: nothing in it relied on what changed, so v${head.version_number} was kept as it is and marked complete again.`,
  });
}

/**
 * Which sections a manuscript repair rewrites (17 Nov): those that still state
 * an old value, found in code, and those one small call says the reason
 * concerns. "Already made" when the call names none and nothing old is left;
 * "unknown" when there was no answer and nothing old to go on, which rewrites
 * nothing rather than everything.
 */
async function repairTargets(
  ctx: PerformContext,
  outline: readonly OutlineSection[],
  why: string,
  superseded: readonly SupersededValue[]
): Promise<{ kind: 'some'; targets: SectionTarget[] } | { kind: 'already'; note: string } | { kind: 'unknown' }> {
  const written = writtenSections(outline);
  const old = sectionsWithOldValues(outline, superseded);
  const terms = changeTerms(why, superseded);
  let res: Awaited<ReturnType<typeof api.agentSectionsToRepair>> | null = null;
  try {
    res = await api.agentSectionsToRepair(
      {
        reason: why.slice(0, 4_000),
        superseded: superseded.slice(0, 40).map((v) => ({ was: v.was.slice(0, 400), now: v.now.slice(0, 400) })),
        sections: written.slice(0, 200).map(({ section }) => ({ id: section.id, title: (section.title ?? '').slice(0, 400), excerpt: sectionExcerpt(section.content ?? '', terms) })),
        model: ctx.project.model || undefined,
      },
      ctx.signal
    );
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
  }
  const named = res?.checked && !res.already_done ? res.sections.map((s) => s.id) : [];
  const ids = new Set([...old, ...named]);
  if (ids.size) return { kind: 'some', targets: written.filter(({ section }) => ids.has(section.id)) };
  if (res?.checked) return { kind: 'already', note: (res.note ?? '').trim().replace(/[.\s]+$/, '') };
  return { kind: 'unknown' };
}

/**
 * Numbered headings a repair's reason quotes ("## 1. The night watch") that the saved manuscript holds only because
 * PromptMaster numbers the headings when it joins the sections (L-516): no section's own text has them.
 */
export function numberedHeadingsQuoted(why: string, outline: readonly OutlineSection[]): string[] {
  // Each quote mark with its own closing mark, so a 'single' quote inside a "double" one is read too.
  const quotes = [/"([^"]{6,200})"/g, /\u201c([^\u201c\u201d]{6,200})\u201d/g, /'([^']{6,200})'/g, /\u2018([^\u2018\u2019]{6,200})\u2019/g]
    .flatMap((re) => [...why.matchAll(re)].map((m) => m[1].trim()))
    .filter((q) => /^(#{1,6}\s*)?\d+\.\s+\S/.test(q));
  const joined = formatManuscript([...outline], Number.POSITIVE_INFINITY);
  const out: string[] = [];
  for (const q of quotes) {
    if (!joined.includes(q) || outline.some((s) => (s.content ?? '').includes(q)) || out.includes(q)) continue;
    out.push(q);
  }
  // A bare number quoted about the headings ("must now read without the "1.", "2.", "3." numbering", 12 Dec
  // production pass on a Book) names the joined text's heading with that number.
  if (/\bheadings?\b/i.test(why)) {
    const lines = joined.split('\n');
    for (const m of why.matchAll(/["\u201c'\u2018]\s*(?:#{1,6}\s*)?(\d+)\.\s*["\u201d'\u2019]/g)) {
      const line = lines.find((l) => new RegExp(`^#{1,6}\\s*${m[1]}\\.\\s+\\S`).test(l))?.trim();
      if (!line || outline.some((s) => (s.content ?? '').includes(line)) || out.includes(line)) continue;
      out.push(line);
    }
  }
  return out;
}

/** A repaired (or checked) manuscript's stage, closed again when its own requirements hold. */
async function closeRepairedManuscript(ctx: PerformContext, key: string, target: StageDefinition, why: string, wrote: Omit<StepOutcome, 'label'>): Promise<StepOutcome> {
  const evaluation = evaluateStage(ctx.template, target.id, ctx.context);
  const actor = stageMoveActor(ctx.run.policy, ctx.approvedByUser);
  // The chapters as the repair left them, not as this step found them: the
  // saved "full draft" held the text from before the repair (5 Nov).
  const evidence = evaluation.canAdvance
    ? await stageEvidence({ template: ctx.template, stage: target, bundles: await withCurrentLongForm(ctx.template, target, ctx.bundles), project: ctx.project, appendStageVersion: ctx.appendStageVersion })
    : undefined;
  if (evaluation.canAdvance && (evidence || actor === 'user')) {
    await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
      type: 'stage_marked_complete',
      stage_id: target.id,
      actor,
      agent_run_id: actor === 'system' ? ctx.run.id : null,
      reason: `${wrote.changes?.checked_unchanged ? 'Checked after a change' : 'Repaired after a change'}: ${why}`,
      payload: { ...(evidence ? { evidence_version_id: evidence } : {}), repaired_after: why, ...(wrote.changes?.checked_unchanged ? { checked_unchanged: true } : {}), ...(actor === 'user' && ctx.approvedByUser ? { via: 'go_approve' } : {}) },
    });
    await ctx.afterStageEvent();
  }
  const closed = evaluation.canAdvance && Boolean(evidence || actor === 'user');
  const verb = wrote.changes?.checked_unchanged ? 'was checked' : 'was repaired';
  // A check that closed the stage changed the project by that event: without it
  // in the record the step read as "reported success, but no change" (17 Nov).
  const events = closed ? [...(wrote.changes?.event_types ?? []), 'stage_marked_complete'] : wrote.changes?.event_types;
  return done(key, {
    ...wrote,
    changes: { ...wrote.changes, stage_closed: closed, ...(events?.length ? { event_types: events } : {}) },
    output: `${wrote.output} ${target.label} ${verb} (${why})${closed ? ' and marked complete again' : '; it stays reopened until its own requirements hold'}.`,
  });
}

/**
 * What the finished document says people still have to do, kept beside it as
 * open tasks (8 Nov; "the training-event document should finish with the
 * unresolved staffing action clearly recorded"). Best-effort: a task that can't
 * be saved never stops a finished document from counting as finished.
 *
 * `from`: an objective check's actions are sentences of the deliverable, so the
 * task follows the sentence (L-315); a screened question's action is the model's
 * own words, and keeps the date rule. A task already open or done is not added
 * again; one retired earlier may come back as a new row, the old one kept as history.
 */
async function recordOpenActions(
  ctx: PerformContext,
  actions: readonly string[],
  stageId: string,
  from: 'objective_check' | 'screen' = 'objective_check',
  versionId?: string | null
): Promise<void> {
  if (!actions.length) return;
  try {
    // One task per action (27 Nov, museum pass: "Dispatch carton B2" eleven times, in other words each
    // time). A check's sentence gives way only to another the check drew from the work, which follows
    // its sentence; a task in a model's words gives way to any, and a repeat of it is closed on the page.
    const have = (await listTasks(ctx.project.id)).filter((t) => t.status !== 'dismissed');
    for (const action of actions) {
      if (have.some((t) => taskKey(t.title) === taskKey(action))) continue;
      if (hasSameTask(from === 'objective_check' ? have.filter(checkBorn) : have, action)) continue;
      const created = await createTask(ctx.project.id, ctx.project.user_id, {
        title: taskWords(action).slice(0, 240),
        stage: stageId,
        origin: 'system',
        basis: { from, ...(versionId ? { version_id: versionId } : {}) },
        ...(versionId ? { origin_version_id: versionId } : {}),
      });
      have.push(created);
    }
    await ctx.refresh?.();
  } catch {
    // The document stands; the task list is a convenience beside it.
  }
}

/**
 * Closes the open tasks the work has moved past (L-315; L-293 for a task in a
 * model's own words), each with why. The page does the same whenever a stage
 * gets a new version; this makes sure it is done before a check records new ones.
 */
async function retireStaleTasks(ctx: PerformContext): Promise<void> {
  try {
    const { closed, created } = await retireMovedPastTasks({
      project: ctx.project,
      heads: stageHeads(ctx.template, ctx.bundles),
      events: ctx.loadEvents ? await ctx.loadEvents() : [],
      tasks: await listTasks(ctx.project.id),
      signal: ctx.signal,
    });
    if (closed.length || created.length) await ctx.refresh?.();
  } catch {
    // The task list is a convenience beside the document.
  }
}

/** Whether the reason a manuscript was reopened names corrections, rather than only that something upstream moved. */
/**
 * A repair's reason, within what the check accepts for a finding (19 Nov). A reason
 * over 1,000 characters was refused before the model, the check concluded nothing,
 * and the repair counted as landed: 11 refusals on manuscript projects since 17 Nov.
 */
export const FINDING_MAX = 1_000;
export function clipFinding(text: string): string {
  return text.length <= FINDING_MAX ? text : `${text.slice(0, FINDING_MAX - 1).trimEnd()}…`;
}

const NAMES_A_CORRECTION = /\b(?:correct(?:ed|ion|ions)?|replace|cite|fix|fixes|left this to me|the review accepted)\b/i;

/**
 * What a chapter repair should have changed and didn't, in one sentence, or
 * null. A superseded value still stated as current is found in code; a named
 * correction is confirmed against the text by quote.
 */
async function chaptersNotLanded(
  ctx: PerformContext,
  artifactId: string,
  label: string,
  why: string,
  superseded: readonly SupersededValue[],
  /** The sections this repair rewrote: a correction is looked for there, not in the whole book (17 Nov). */
  only?: readonly string[]
): Promise<string | null> {
  const chapters = (await getArtifact(artifactId))?.long_form?.outline ?? [];
  const whole = chapters.map((s) => s.content ?? '').join('\n\n');
  const still = chapters.flatMap((s) => namedLeftovers(leftoverMentions(s.content ?? '', superseded, { derivedIn: whole })).map((l) => `${s.title}: ${l.text}`));
  if (still.length) return `It still states old values, so ${label} stays reopened: ${still.slice(0, 4).join('; ')}.`;
  const looked = only?.length ? chapters.filter((s) => only.includes(s.id)).map((s) => `## ${s.title}\n\n${s.content ?? ''}`).join('\n\n') : whole;
  if (!NAMES_A_CORRECTION.test(why) || !looked.trim()) return null;
  try {
    const res = await api.agentCheckDeliverable(
      { inputs: inputsFrom(ctx.project), deliverable_label: label, content: looked, accepted: [{ id: 'correction', stage_label: 'Repair', finding: clipFinding(why), suggested_change: clipFinding(why) }], tables: [], model: ctx.project.model || undefined },
      ctx.signal
    );
    const miss = res.findings.find((f) => f.verdict === 'not_carried');
    return miss ? `The correction is not in the text yet, so ${label} stays reopened: ${miss.note || why.slice(0, 200)}${miss.quote ? ` — it still says "${miss.quote}"` : ''}.` : null;
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    // A check that could not run concludes nothing, here as everywhere.
    return null;
  }
}

/**
 * A reopened long-form stage with nothing written yet (L-511, the client's Aster Queue on 9 Dec: Validation changed
 * before drafting, and Go's repair of Drafting failed twice with "no written sections to repair", then stopped). There
 * is no text to rewrite: the chapter plan the stage holds is brought up to date with the change and saved, which
 * answers the reopening. A plan built from the stages (Research) is built again from them, in code; one a model wrote
 * is revised with the reason, every chapter kept. An approval of the old plan carries only under "handle them for me"
 * and only when the chapters are the same; otherwise the new plan is the user's to approve.
 */
async function refreshUnwrittenPlan(ctx: PerformContext, key: string, target: StageDefinition, why: string): Promise<StepOutcome> {
  const bundle = ctx.bundles[target.id];
  const head = bundle?.versions.at(-1);
  const doc = head ? parseOutlineDocument(head.content) : null;
  if (!bundle?.artifact || !head || !doc?.items.length) {
    return done(key, { status: 'failed', output: `${target.label} has no written sections and no plan of its own to update: there is nothing in it the change could have made wrong. Drafting it starts from the current plan.`, toolsUsed: [], changes: {} });
  }
  const derived = ctx.template.outline_stage === 'derived';
  let next: typeof doc;
  if (derived) {
    next = mergeRegeneratedOutline(doc, deriveOutlineItems(ctx.template, ctx.state, ctx.bundles, { form: defaultOutlineForm(ctx.template, ctx.project) }), []);
  } else {
    const governing = governingText(ctx.template.stages, target.id, headContents(ctx.bundles));
    const res = await api.reviseOutline({ inputs: inputsFrom(ctx.project), items: doc.items.map(({ id, title, abstract }) => ({ id, title, abstract })), reason: why, ...(governing ? { governing } : {}), model: ctx.project.model || undefined }, ctx.signal);
    if (res.restructure) {
      return done(key, { status: 'failed', toolsUsed: ['model'], changes: {}, output: `${target.label}'s plan needs a change Go leaves to you: ${res.restructure} Nothing was saved.` });
    }
    const byId = new Map(res.items.map((i) => [i.id, i]));
    next = { ...doc, items: doc.items.map((i) => ({ ...i, title: byId.get(i.id)?.title ?? i.title, abstract: byId.get(i.id)?.abstract ?? i.abstract })) };
  }
  const toolsUsed = derived ? [] : ['model'];
  const same = (a: typeof doc, b: typeof doc) => a.items.length === b.items.length && a.items.every((i, n) => i.id === b.items[n].id && i.title === b.items[n].title && i.abstract === b.items[n].abstract);
  if (!countNamedSections(next)) {
    return done(key, { status: 'failed', toolsUsed, changes: {}, output: `Rebuilding ${target.label}'s plan after the change left no named section, so the current plan was kept and nothing was saved.` });
  }
  if (same(doc, next)) {
    // The plan already reflects the change: the reopening is answered by saying so on the record, and nothing is saved.
    await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
      type: 'stage_version_saved', stage_id: target.id, actor: 'system', agent_run_id: ctx.run.id,
      reason: `Nothing written yet, and the plan already reflects the change: ${why}`.slice(0, 1_000),
      payload: { version_id: head.id, prior_version_id: head.id, affected: [], plan_unchanged: true },
    });
    await ctx.refresh?.();
    await ctx.afterStageEvent();
    return done(key, {
      status: 'succeeded', toolsUsed, changes: { checked_unchanged: true, event_types: ['stage_version_saved'] },
      output: `${target.label} has nothing written yet, and its plan (version ${head.version_number}) already reflects the change, so nothing was rewritten or saved (${why}).`,
    });
  }
  const created = await commitOutlineVersion(bundle.artifact, next, {
    sourceOperation: 'agent_revise',
    instruction: `Update the plan before anything is written: ${why}`.slice(0, 1_000),
    changeSummary: `Plan updated after a change, before any section was written: ${why}`.slice(0, 500),
    model: ctx.project.model,
    mode: modeForStage(ctx.project, target),
  });
  await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
    type: 'stage_version_saved', stage_id: target.id, actor: 'system', agent_run_id: ctx.run.id,
    payload: { version_id: created.id, version_number: created.version_number, prior_version_id: head.id, affected: [] },
  });
  const events = await listWorkflowEvents(ctx.project.id);
  const approved = approvedOutlineVersionId(events);
  const handled = ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle';
  const sameChapters = doc.items.length === next.items.length && doc.items.every((i, n) => i.id === next.items[n].id);
  let carried = false;
  if (approved && handled && sameChapters) {
    carried = await carryOutlineApproval({ projectId: ctx.project.id, userId: ctx.project.user_id, stageId: target.id, runId: ctx.run.id, version: created, carriedFrom: approved }).then(() => true, () => false);
    const holder = manuscriptArtifactFor(ctx.template, target, ctx.bundles);
    if (carried && holder) await materialiseOutlineInto(next, holder);
  }
  await ctx.refresh?.();
  await ctx.afterStageEvent();
  const titles = next.items.map((i, n) => `${n + 1}. ${i.title}`).join('; ');
  return done(key, {
    status: 'succeeded', toolsUsed, changes: { version_ids: [created.id], event_types: ['stage_version_saved', ...(carried ? ['outline_approved'] : [])] },
    output: `${target.label} had nothing written yet, so nothing was rewritten: its plan was ${derived ? 'built again from the stages before it' : 'updated'} after the change and saved as version ${created.version_number} (${titles}).${approved ? (carried ? ' Your approval of the plan carries to it: the chapters are the same.' : ' Approve the updated plan to draft against it.') : ''} (${why})`,
  });
}

/**
 * A reopened chapter plan, brought up to date with its chapters kept (7 Nov,
 * production: a sponsor's change updated six of seven stages, and the documents
 * were rewritten against the old plan). The user's approval carries to the new
 * version under "handle them for me". If the chapters themselves have to change,
 * that is the user's to decide.
 */
async function repairOutline(ctx: PerformContext, key: string, target: StageDefinition, why: string): Promise<StepOutcome> {
  const bundle = ctx.bundles[target.id];
  const head = bundle?.versions.at(-1);
  if (!bundle?.artifact || !head) return done(key, { status: 'failed', toolsUsed: [], changes: {}, output: `${target.label} has no saved plan to update.` });
  const doc = coerceOutlineDocument(JSON.parse(head.content));
  const items = doc.items.map(({ id, title, abstract }) => ({ id, title, abstract }));
  const governing = governingText(ctx.template.stages, target.id, headContents(ctx.bundles));
  const res = await api.reviseOutline({ inputs: inputsFrom(ctx.project), items, reason: why, ...(governing ? { governing } : {}), model: ctx.project.model || undefined }, ctx.signal);
  if (res.restructure) {
    return done(key, { status: 'failed', toolsUsed: ['model'], changes: {}, output: `${target.label} needs a change Go leaves to you: ${res.restructure} Nothing was saved.` });
  }
  const byId = new Map(res.items.map((i) => [i.id, i]));
  const next = { ...doc, items: doc.items.map((i) => ({ ...i, title: byId.get(i.id)?.title ?? i.title, abstract: byId.get(i.id)?.abstract ?? i.abstract })) };
  const created = await commitOutlineVersion(bundle.artifact, next, {
    sourceOperation: 'agent_revise',
    instruction: `Update the plan: ${why}`.slice(0, 1_000),
    changeSummary: `Updated after a change, with every chapter kept: ${why}`.slice(0, 500),
    model: ctx.project.model,
    mode: modeForStage(ctx.project, target),
  });
  const events = await listWorkflowEvents(ctx.project.id);
  const approved = approvedOutlineVersionId(events);
  const handled = ctx.run.policy === 'autonomous' && ctx.project.routine_decisions === 'handle';
  if (approved && handled) await carryOutlineApproval({ projectId: ctx.project.id, userId: ctx.project.user_id, stageId: target.id, runId: ctx.run.id, version: created, carriedFrom: approved });
  // The chapters take their headings and abstracts from the plan; what is written stays.
  const drafting = manuscriptArtifactFor(ctx.template, ctx.template.stages.find((s) => s.renderer === 'long_form') ?? target, ctx.bundles);
  if (drafting && approved && handled) await materialiseOutlineInto(next, drafting);
  await ctx.refresh?.();
  const closed = Boolean(approved && handled);
  if (closed) {
    await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
      type: 'stage_marked_complete', stage_id: target.id, actor: 'system', agent_run_id: ctx.run.id,
      reason: `Repaired after a change: ${why}`,
      payload: { evidence_version_id: created.id, repaired_after: why },
    });
    await ctx.afterStageEvent();
  }
  return done(key, {
    status: 'succeeded', toolsUsed: ['model'], changes: { version_ids: [created.id], stage_closed: closed },
    output: `Updated ${target.label} after the change, with all ${next.items.length} chapters and what is written under them kept — saved as version ${created.version_number}${closed ? '; your approval carries to it' : '; your approval is still needed'}.`,
  });
}

/**
 * Carry on the sections cut off at the length limit (8 Nov, production). Only
 * what is missing is written, so the stages after it are not reopened: they
 * read the same chapters, now with their endings.
 */
async function finishCutChapters(ctx: PerformContext, key: string, target: StageDefinition): Promise<StepOutcome> {
  const holder = manuscriptArtifactFor(ctx.template, target, ctx.bundles);
  const fresh = holder ? await getArtifact(holder.id) : null;
  const outline = fresh?.long_form?.outline ?? [];
  const events = await listWorkflowEvents(ctx.project.id);
  const cut = cutSections(outline, events);
  if (!fresh || !cut.length) return done(key, { status: 'failed', output: `${target.label} has no section cut off now.`, toolsUsed: [], changes: {} });
  if (!ctx.appendStageVersion) throw new Error('This view cannot save versions.');
  const append = ctx.appendStageVersion;
  const ids = await enqueueContinueJobs({
    project: ctx.project, artifactId: fresh.id, stageId: target.id, mode: modeForStage(ctx.project, target),
    approvedOutlineVersionId: approvedOutlineVersionId(events),
    targets: cut.map((s) => ({ id: s.id, index: outline.indexOf(s), revision: s.revision })),
    stageHint: target.entry_prompt_hint,
    jobs: await listProjectJobs(ctx.project.id).catch(() => []),
  });
  const wrote = await waitForSections(ctx, key, ids, 'Finished', { artifactId: fresh.id, outline });
  if (wrote.status !== 'succeeded') return wrote;
  await ctx.refresh?.();
  const after = await getArtifact(fresh.id);
  const still = cutSections(after?.long_form?.outline ?? [], await listWorkflowEvents(ctx.project.id));
  if (still.length) {
    return done(key, { ...wrote, status: 'failed', output: `${wrote.output} Still cut off: ${still.map((s) => s.title).join('; ')}.` });
  }
  // The saved full draft follows the chapters; nothing after it is reopened.
  await stageEvidence({
    template: ctx.template, stage: target, bundles: await withCurrentLongForm(ctx.template, target, ctx.bundles), project: ctx.project,
    appendStageVersion: (stageId, name, version) => append(stageId, name, version, undefined, { keepLaterStages: true }),
  });
  return done(key, { ...wrote, output: `${wrote.output} Every section of ${target.label} now ends on a complete sentence; nothing already written changed.` });
}

/** Rows that are a revision note ("What changed: …") rather than one of the stage's items. */
export function withoutRevisionNotes<T extends Record<string, unknown>>(items: T[] | null): T[] | null {
  if (!items) return items;
  return items.filter((item) => !Object.values(item).some((v) => typeof v === 'string' && /^\s*\**\s*What changed\s*:/i.test(v)));
}

/**
 * What a repair is told (6 Oct, Sean's acceptance criteria: "Valid figures
 * and calculations remain intact. Superseded recommendations are repaired
 * consistently"). The current facts and brief reach the model with the request.
 */
export function recheckInstruction(
  stageLabel: string,
  why: string,
  superseded: readonly SupersededValue[] = [],
  /** What is being repaired: a document, a table of rows, or one section of a manuscript. */
  form: 'prose' | 'table' | 'section' = 'prose'
): string {
  // The values the user's fact changes made untrue, each with what replaces
  // it. Until 8 Oct the brief named the old sentence but not the new value,
  // and "keep every figure that still holds" kept November 12 (TeamNotes).
  const changes = [...new Map(superseded.map((v) => [`${v.kind}:${v.value}`, v])).values()];
  const replace = changes.length
    ? ' CHANGED FACTS — these values are no longer true; replace every place the work states one as current, in every form it is written, with the current fact. ' +
      // 2 Nov (Sean, photography): the $400 left to spend after the new $800
      // reserve is not the old $400 reserve.
      'A different figure worked out from current values that happens to equal an old one is not the old value: keep it, with its working beside it. ' +
      // 14 Oct (Sean, SUMMIT): "replace every occurrence" emptied the change log.
      // 15 Oct (Sean, HARBOR): declined requests and embedded instructions were
      // filed under "Superseded history", then "Corrections".
      'Where the work records history — a change or decision log, a quotation of an earlier version — keep the earlier value there under its kind: superseded (it was in force and is now replaced; say by what), a correction (a reported figure fixed; it keeps its own reporting date), or declined (a request, proposal or embedded instruction never adopted — never call it superseded or a correction). Name an approver only where the facts name one for that item, and where they name none write "approver not specified": ' +
      changes.map((v) => `${describeValue(v)} (was: "${v.was}"; now: "${v.now}")`).join('; ') + '.'
    : '';
  return (
    `RECHECK AFTER A CHANGE. ${stageLabel} was reopened because: ${why}. ` +
    // 12 Oct (Meridian): "into line with the brief" read as "back to the
    // brief", and Go proposed restoring the rows the user had removed.
    'Bring it into line with the project as it now stands — the accepted facts and requirements, the instructions the user applied since the brief, the earlier stages, and the brief — the later word winning. ' +
    'Never undo what an instruction the user applied changed, removed or resolved, and keep every item\'s ID and meaning. ' +
    'Keep every figure, calculation and finding that still holds, exactly as written. ' +
    'Replace any conclusion or recommendation the change superseded, and re-test each option against the requirements as they are now: one that no longer qualifies is said to be excluded, and why. ' +
    // 28 Nov (Sean, Quartz; L-340): "It calls rider notice v4 'current' while also saying it doesn't
    // match the new launch slot. A returning user should see 'Outdated — no rider notice is usable
    // for the new slot.'"
    'Something the change made unusable with nothing yet to replace it — no wording, approval, slot or figure that fits the facts as they are now — is written "Outdated — no <item> is usable for <what changed>", never current or of record; keep its last version in the history, with what blocked it. ' +
    // 19 Nov (Sean, Inventory Selection): "The final package retained A's seven-week
    // implementation plan for possible reuse with another vendor, whose schedule could differ."
    'Work that was for an option now excluded (its plan, schedule or terms) is kept only as that option\'s, under its condition, or removed; never offer it for reuse with another option, whose own figures would differ. ' +
    // A table has no place for a note: on a production replay (9 Oct) the line
    // became the Experiment table's first "run", marked worked by hand.
    (form === 'table'
      ? 'This is a table: put no note in it. Every row stays one of the stage\'s own items; say what changed only in the rows it concerns.'
      : form === 'section'
        ? 'This is one section of the manuscript: return only its prose, with no note on what changed. If the reason does not concern this section, return it unchanged.'
        : 'Begin with one line, "What changed:", saying what was kept and what was replaced.') +
    replace
  );
}

/** A clause in a change note that claims a check: "a verified 240 words", "now within the limit". */
const CLAIM = /\b(verif(?:y|ied|ication)|within (?:the )?(?:\d+[- ]word )?limit|under (?:the )?limit|word count|\d+ words)\b/i;

/**
 * The model's "What changed:" line, without the checks it claims to have made,
 * and with the counts code made on the saved text (12 Oct; Sean, Diligence: a
 * repair said "verified sub-250-word summary" over a summary still too long).
 */
export function honestChangeNote(content: string, measured: readonly string[]): string {
  const m = /^(\s*\**What changed:?\**:?\s*)([^\n]*)/i.exec(content);
  if (!m) return content;
  const clauses = m[2].split(/(?<=[.;])\s+/).map((c) => c.trim()).filter(Boolean);
  const kept = clauses.filter((c) => !CLAIM.test(c));
  if (kept.length === clauses.length && !measured.length) return content;
  const said = kept.join(' ').replace(/;$/, '.').trim();
  const counted = measured.length ? `Measured in code: ${measured.join('; ')}.` : '';
  const line = [said && /[.!?]$/.test(said) ? said : said ? `${said}.` : '', counted].filter(Boolean).join(' ');
  return `${m[1].replace(/\s+$/, ' ')}${line}${content.slice(m[0].length)}`;
}

/**
 * A leading "What changed: …" line taken off the document: the line, and the
 * text without it. The repair is asked for the line so its record can say what
 * it did; the document itself carries no note about itself.
 */
export function splitChangeNote(content: string): { note: string | null; body: string } {
  const m = /^\s*\**What changed:?\**:?\s*([^\n]*)\n*/i.exec(content);
  const said = m ? m[1].replace(/\*+$/, '').trim() : '';
  const rest = m ? content.slice(m[0].length).replace(/^\s+/, '') : content;
  const { notes, body } = leadingNotes(rest);
  const note = [said, ...notes].filter(Boolean).join(' ');
  return { note: note || null, body: notes.length || m ? body : content };
}

/**
 * Revision notes written above the document's first heading instead of in a
 * "What changed:" line (18 Oct, pilot: "- The summary now includes the $6,000
 * … calculation" and three more bullets sat above "## Status summary").
 * Taken off only when every line before the heading is such a note, so an
 * opening paragraph that is part of the document stays.
 */
function leadingNotes(content: string): { notes: string[]; body: string } {
  const heading = /^#{1,6}\s/m.exec(content);
  if (!heading || heading.index === 0) return { notes: [], body: content };
  const lines = content.slice(0, heading.index).split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length || !lines.every(isChangeNote)) return { notes: [], body: content };
  return { notes: lines.map((l) => l.replace(/^(?:[-+*]|\d+[.)])\s+/, '')), body: content.slice(heading.index) };
}

/** How many times a cut-off draft is continued before it is saved as cut off. */
const CONTINUE_TRIES = 2;
/** Parts of a long text revised at once (31 Oct); more would crowd the provider's rate limit. */
const PART_CONCURRENCY = 3;

/**
 * A prose draft the model cut off at its token limit, continued from where it
 * stopped, up to `CONTINUE_TRIES` times (12 Oct; Sean, Diligence). Before
 * this, the draft was saved as current and its stage marked complete, ending
 * halfway through Q11. A table is not continued: its rows are JSON.
 */
async function finishCutDraft(
  ctx: PerformContext,
  inputs: ReturnType<typeof inputsFrom>,
  model: string | undefined,
  stage: StageDefinition,
  content: string,
  finishReason: string | null | undefined
): Promise<{ content: string; cut: boolean; continued: boolean; finishReason: string | null }> {
  if (finishReason !== 'length' || rendererHoldsItems(stage.renderer)) {
    return { content, cut: false, continued: false, finishReason: finishReason || null };
  }
  let text = content;
  let cut = true;
  for (let i = 0; i < CONTINUE_TRIES && cut; i += 1) {
    try {
      const res = await api.continueDocument(
        { inputs, incomplete_iteration: asIteration(text, 1, ctx.project.mode), iteration_number: 2, model },
        ctx.signal
      );
      const { iteration } = res;
      if (!iteration.output?.trim() || iteration.output.trim().length <= text.trim().length) break;
      text = iteration.output;
      // The model's own stop reason when the server sends it (31 Oct); the
      // evaluator's completeness read otherwise.
      cut = res.finish_reason ? res.finish_reason === 'length' : iteration.evaluation?.completeness?.status === 'incomplete';
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      break;
    }
  }
  return { content: text, cut, continued: text !== content, finishReason: cut ? 'length' : 'stop' };
}

/** Where a saved draft stops, so "cut off" names the place. */
function cutOffMessage(label: string, content: string): string {
  const last = content.trim().split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
  const at = last ? ` It stops at: “${last.length > 80 ? `${last.slice(0, 80)}…` : last}”.` : '';
  return `The new version of ${label} was cut off by the model's length limit and could not be completed.${at} It is saved so you can see it, but it is not marked complete; use "Continue writing", or ask Go to try again.`;
}

/**
 * Judge whether the objective is met by the given text, record the judgment as
 * `objective_assessed`, and return it (6–7 Oct). Used at the end of the work
 * and at the end of each round of ongoing work.
 */
/** Which saved version live chapters are, and what each review of them checked (L-478). */
function liveNaming(ctx: PerformContext, doc: DeliverableDocument | null): { note: string; reviews: ReviewCurrency[] } | undefined {
  if (!doc || doc.stage.renderer !== 'long_form') return undefined;
  return { note: manuscriptNaming(ctx.template, ctx.bundles, doc), reviews: reviewCurrency(ctx.template, ctx.bundles, doc.text) };
}

async function judgeObjective(
  ctx: PerformContext,
  holder: StageDefinition | null,
  content: string,
  labelOverride?: string,
  laterStage?: string,
  /** The saved version this text is, when the caller knows: for chapters, none may be. */
  saved?: { version: { id: string; version_number: number } | null },
  /** Which saved version live chapters are, and what each review of them checked (L-478). */
  naming?: { note: string; reviews: readonly ReviewCurrency[] }
) {
  // An outreach deliverable is the emails as Go reads them, with what the earlier-contact check
  // found, never the saved JSON (27 Nov pass: the check asked the user for their Sent mail).
  if (holder?.renderer === 'outreach' && holder.outreach) content = outreachExcerpt(ctx.template, holder, ctx.bundles);
  // What the user decided on this very text is read from the record, as the reader and the exports show it (L-366).
  // 7 Dec hand pass on a copy of a client's Alder project (L-469): the user approved Final release packet v5, whose
  // text said "Approval of this packet: Approval pending."; the check called it a contradiction of the approval, and
  // Go wrote v6 to say "Approved by the user" and asked for the approval again.
  const shownVersion = saved ? saved.version : holder ? ctx.bundles[holder.id]?.versions.at(-1) : undefined;
  if (holder && shownVersion) {
    content = withRecordedDecision(content, { stage: holder, versions: ctx.bundles[holder.id]?.versions ?? [], shown: { id: shownVersion.id, content }, project: ctx.project, declines: ctx.context.declined, template: ctx.template, stages: ctx.bundles });
  }
  const label = labelOverride ?? holder?.label ?? 'the deliverable';
  // What code counted and found met, with the count: the check may not count
  // again (11 Oct, survey brief: "the saved deliverable exceeds 200 words").
  const stageCounts = holder ? ctx.context.measured?.[holder.id] ?? [] : [];
  // Limits on each chapter or section, counted on this text, which a stage's own checks may not reach.
  const eachPart = holder ? eachPartMeasurements(ctx.project, content).filter((m) => !stageCounts.some((c) => c.id === m.id)) : [];
  const measured = [...stageCounts, ...eachPart].filter((m) => m.satisfied).map((m) => `${m.label} — ${m.value ?? 'met'}`);
  // Which text this is, by its saved name, and what each review checked, compared in code (L-478).
  if (naming?.note) measured.unshift(`Which text this is — ${naming.note}`);
  for (const r of naming?.reviews ?? []) if (r.same || r.coveredBy) measured.push(`What ${r.stage.label} checked — ${r.line}`);
  // A review of an earlier text is a check still owed only when no review has read the text now (8 Dec).
  const reviewsBehind = (naming?.reviews ?? []).filter((r) => !r.same && !r.coveredBy).map((r) => `${r.line} A review of the manuscript now is of ${r.live ? `${r.live.stage.label} v${r.live.version.version_number}` : 'the chapters as they are now'}, never of an earlier copy.`);
  // The hedged length of the whole text, counted, so "not verified" isn't left to an estimate (8 Nov).
  const lengthLine = holder ? describeLengthTarget(wholeLengthTarget(ctx.project, content)) : '';
  if (lengthLine) measured.push(`Length of the whole text — ${lengthLine}`);
  // The accepted findings and the text's own consistency, checked first: what
  // fails goes to the assessment as failed checks (1 Nov).
  // A label of its own means the text is a round's working, not the delivered document.
  const check = holder ? await checkDeliverable(ctx, holder, content, label, saved, labelOverride !== undefined) : null;
  // A section an approval names in an earlier version ("the OUTREACH message wording
  // as it appears in saved Output v2"), compared in code with this text (L-329).
  const approvals = [...currentFacts(ctx.project.facts).map((f) => f.statement), ctx.project.constraints ?? ''].filter(Boolean);
  const judgedVersion = saved ? saved.version : holder ? ctx.bundles[holder.id]?.versions.at(-1) : undefined;
  const compared = approvedComparisons(ctx.template, ctx.bundles, content, judgedVersion, approvals)
    .map((c) => ({ section: c.section, version: c.version, identical: c.identical, line: comparisonLine(c, holder?.short_label || holder?.label || label) }));
  const assessment = await api.agentAssessObjective(
    {
      inputs: inputsFrom(ctx.project),
      deliverable_label: label,
      content: content || '(empty)',
      steps: ctx.digest.recent_steps.map((s) => ({ action_key: s.action_key, execution_label: s.execution_label, output: s.output })),
      // The criterion the workflow was designed against, kept from the objective (7 Oct).
      success_criterion: ctx.template.execution?.success_criterion ?? '',
      failed_checks: [
        ...reviewsBehind,
        ...failedChecks(ctx),
        ...eachPart.filter((m) => !m.satisfied).map((m) => `${m.label} — measured ${m.detail ?? m.value ?? 'not met'}`),
        ...(check && !check.bounded && !check.failed ? check.issues : []),
      ].slice(0, 30),
      measured,
      // The saved versions, and the earlier ones the text cites (19 Oct, HARBOR).
      known_versions: knownVersions(ctx.template, ctx.bundles),
      // What the attached files hold is supplied, not missing (25 Oct, churn research).
      data_files: dataFileBriefs(ctx.project),
      // Versions the facts cite too: an approval names "Output v2" there, not in the text (L-329).
      history: referencedVersions(ctx.template, ctx.bundles, content, approvals.join('\n')),
      compared,
      later_stage: laterStage ?? '',
      model: ctx.project.model,
    },
    ctx.signal
  );
  // What the verdict rests on, recorded with it (10 Oct, emails 3, 5, 8).
  const head = saved ? saved.version : holder ? ctx.bundles[holder.id]?.versions.at(-1) : undefined;
  const criteria = assessment.criteria ?? [];
  // What it found unmet on another stage than the one it read (18 Nov): repaired there, not here.
  const elsewhere = unmetElsewhere(ctx.template, ctx.context.measured ?? {}, holder?.id, assessment.unmet ?? []);
  const basis: ObjectiveBasis = {
    stage_id: holder?.id ?? '',
    stage_label: labelOverride ?? holder?.short_label ?? label,
    version_id: head?.id ?? null,
    version_number: head?.version_number ?? null,
    measured,
    assessed: criteria.filter((c) => c.verdict !== 'not_checked'),
    not_checked: criteria.filter((c) => c.verdict === 'not_checked').map((c) => c.requirement),
    ...(check ? { check: describeCheck(check, labelOverride ?? holder?.short_label ?? label).trim() } : {}),
    ...(assessment.total_chars ? { read: { chars: assessment.read_chars ?? assessment.total_chars, total: assessment.total_chars } } : {}),
  };
  const payload = {
    outcome: assessment.outcome, reason: assessment.reason, basis_quote: assessment.basis_quote,
    blockers: assessment.blockers, performed: assessment.performed, proposed_next: assessment.proposed_next,
    criteria, basis,
    ...(assessment.limitations?.length ? { limitations: assessment.limitations } : {}),
    ...(check ? { deliverable_check: check } : {}),
    ...(assessment.ready_for_later_stage ? { ready_for_later_stage: true } : {}),
    ...(assessment.unmet?.length ? { unmet: assessment.unmet } : {}),
    ...(elsewhere.length ? { unmet_elsewhere: elsewhere } : {}),
    ...(assessment.model_note ? { model_note: assessment.model_note } : {}),
    // The next task, with what it needs: read back by the project's "still
    // open — next" line and Go's add-stage offer (26 Oct: it was never saved,
    // so neither ever showed on production).
    ...(assessment.next_task ? { next_task: assessment.next_task } : {}),
  };
  await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
    type: 'objective_assessed',
    stage_id: ctx.stage.id,
    actor: 'system',
    agent_run_id: ctx.run.id,
    reason: assessment.reason,
    payload,
  });
  await ctx.afterStageEvent();
  return { assessment, basis };
}

/**
 * The deliverable checked against the accepted findings and for contradictions
 * (`lib/agent/deliverable-check.ts`). A version already checked keeps its
 * result; after the run's repair rounds are used up the issues are limitations.
 * A check that cannot run concludes nothing and never blocks the assessment.
 */
async function checkDeliverable(
  ctx: PerformContext,
  holder: StageDefinition,
  content: string,
  label: string,
  saved?: { version: { id: string; version_number: number } | null },
  /** The text is what a round wrote, not the document: a length a change asks for is not counted on it. */
  working = false
): Promise<DeliverableCheckRecord | null> {
  if (!content.trim()) return null;
  const head = saved ? saved.version : ctx.bundles[holder.id]?.versions.at(-1);
  const events = ctx.loadEvents ? await ctx.loadEvents() : [];
  const kept = checkedVersion(events, head?.id ?? null);
  const rounds = roundsUsed(events, ctx.run.id, holder.id);
  const at = { version_id: head?.id ?? null, version_number: head?.version_number ?? null };
  if (kept) return { ...kept, ...at, bounded: Boolean(kept.issues.length) && rounds >= MAX_CHECK_ROUNDS };
  const rows = acceptedRowsBefore(ctx.template, ctx.bundles, holder.id, ctx.state);
  const noteQuotes = noteQuotesNotInText(content);
  const claim = noAccessClaim(content);
  // 12 Nov: a length is counted, never judged. The check is given the count,
  // and a change that asks for a length is decided by it before the call.
  const briefLimits = projectRequirements(ctx.project).flatMap((r) => (r.kind === 'words' && !r.per && r.max !== undefined ? [r.max] : []));
  const lengths = lengthRows(rows, content, working, briefLimits);
  const sent = markWrittenBefore(rows, ctx.project.facts).map((r) => (lengths.has(r.id) ? { ...r, length_decided: lengths.get(r.id)!.line } : r));
  const measured = [
    { label: `${label} — length`, value: `${countWords(content).toLocaleString('en-US')} words`, met: null, info: true },
    ...measuredLines(ctx.project, ctx.template, holder, content, label),
  ].slice(0, 24);
  try {
    const res = await api.agentCheckDeliverable(
      { inputs: inputsFrom(ctx.project), deliverable_label: label, content, accepted: sent, measured, tables: outcomeTablesBefore(ctx.template, ctx.bundles, holder.id), ...(noteQuotes.length ? { note_quotes: noteQuotes } : {}), model: ctx.project.model },
      ctx.signal
    );
    const issues = [...issuesFrom(res, rows, label, lengths), ...(claim ? [claim] : []), ...ownChecks(content, label)];
    const carried = res.findings.filter((f) => f.verdict === 'carried').length;
    const accepted = rows.length - res.findings.filter((f) => f.verdict === 'not_applicable').length;
    const part = res.total_chars && (res.read_chars ?? res.total_chars) < res.total_chars ? { read: { chars: res.read_chars ?? 0, total: res.total_chars } } : {};
    return { ...at, accepted, carried, issues, ...part, ...(issues.length && rounds >= MAX_CHECK_ROUNDS ? { bounded: true } : {}) };
  } catch {
    return { ...at, accepted: rows.length, carried: 0, issues: [...(claim ? [claim] : []), ...ownChecks(content, label)], failed: true };
  }
}

/** What code alone finds wrong in a finished text: sums that don't come out, the model's own working left in (8 Nov). */
function ownChecks(content: string, label: string): string[] {
  return [
    ...arithmeticSlips(content).map((slip) => `${label}: arithmetic: ${slip}`),
    ...strayWorkingText(content).map((line) => `${label}: the model's own working is still in the text: "${line}"`),
  ];
}

/**
 * Move on from the stage that closes a round to the stage after it, instead
 * of starting another round. Complete when its requirements are met, with the
 * head version as evidence; otherwise moved past and left open, as "Continue
 * anyway" does — an approval reserved to the user stays theirs.
 */
async function closeRound(ctx: PerformContext, key: string, close: RoundClose): Promise<StepOutcome> {
  const evaluation = evaluateStage(ctx.template, ctx.stage.id, ctx.context);
  const head = ctx.bundles[ctx.stage.id]?.versions.at(-1);
  const complete = evaluation.canAdvance && Boolean(head);
  if (complete && ctx.setStageSummary) {
    const summary = summariseStageContent(ctx.stage, stageContentForSummary(ctx.template, ctx.stage, ctx.bundles));
    if (summary) await ctx.setStageSummary(ctx.stage.id, summary).catch(() => undefined);
  }
  if (complete && ctx.setStageFigures) {
    const figures = await readStageFigures(ctx.project, ctx.stage, head, ctx.bundles[ctx.stage.id]?.artifact?.key_figures);
    if (figures) await ctx.setStageFigures(ctx.stage.id, figures).catch(() => undefined);
  }
  const type = complete ? 'stage_marked_complete' : 'stage_advanced';
  await appendWorkflowEvent(ctx.project.id, ctx.project.user_id, {
    type,
    stage_id: ctx.stage.id,
    to_stage_id: close.to,
    actor: 'system',
    agent_run_id: ctx.run.id,
    reason: close.reason,
    payload: {
      ...(complete ? { evidence_version_id: head!.id } : head ? { left_version_id: head.id } : {}),
      ...(close.rounds ? { rounds_closed: close.rounds } : {}),
    },
  });
  await ctx.afterStageEvent();
  const open = complete ? '' : ` ${ctx.stage.label} is left open: ${evaluation.unmet.map((c) => c.label).join('; ') || 'requirements not met'}.`;
  return done(key, {
    status: 'succeeded', toolsUsed: [], changes: { event_types: [type] },
    output: `${close.reason}${open}`,
  });
}

/** This round's work as one text: every stage from where the round starts to the one that closes it. */
async function roundContent(ctx: Pick<PerformContext, 'bundles' | 'template' | 'stage'>, fromStageId: string): Promise<string> {
  const ids = ctx.template.stages.map((s) => s.id);
  const start = ids.indexOf(fromStageId);
  const end = ids.indexOf(ctx.stage.id);
  const stages = ctx.template.stages.slice(Math.max(0, start), end + 1);
  const texts = await Promise.all(stages.map((s) => deliverableText(ctx, s.id)));
  return stages.map((s, i) => `## ${s.label}\n\n${texts[i]}`).join('\n\n');
}

/** What the latest check of the current draft says is wrong with it (`checkVerdict` in lib/workflow, shared with the stage bar). */
export function checkVerdict(ctx: Pick<PerformContext, 'latestEvaluation' | 'bundles' | 'stage'>): string | null {
  return sharedCheckVerdict(ctx.latestEvaluation, ctx.bundles[ctx.stage.id]?.versions.at(-1)?.id, ctx.stage);
}

/**
 * A revision that follows a derivation carries it, so the worked result
 * reaches the saved document (C4, 8 Oct) instead of staying in the run.
 */
export function withDerivation(instruction: string, derived?: { label: string; output: string }): string {
  if (!derived) return instruction;
  return `${instruction}\n\nAPPLY THIS WORK TO THE DOCUMENT. The "${derived.label}" step produced the result below; put it into this stage's text in full where it belongs — every step, equation and check — replacing what it corrects. Do not summarise it.\n--- BEGIN ${derived.label.toUpperCase()} RESULT ---\n${derived.output.slice(0, 20_000)}\n--- END ${derived.label.toUpperCase()} RESULT ---`.trim();
}

/**
 * What the project's own checks hold as still unmet, for the objective check
 * (C2): measured requirements that fail, and review rows carried forward that
 * say a requirement is unmet. The check may not call the objective met over them.
 */
export function failedChecks(ctx: Pick<PerformContext, 'context' | 'template'> & { project?: Pick<Project, 'objective' | 'constraints' | 'facts'> }): string[] {
  const label = (id: string) => ctx.template.stages.find((s) => s.id === id)?.label ?? id;
  const measured = Object.entries(ctx.context.measured ?? {}).flatMap(([id, ms]) =>
    ms.filter((m) => !m.satisfied).map((m) => `${label(id)}: ${m.label} — measured ${m.detail ?? 'not met'}`)
  );
  const carried = Object.entries(ctx.context.carriedForward ?? {}).flatMap(([id, rows]) =>
    rows.map((r) => `${label(id)}: carried forward unresolved — ${r}`)
  );
  // Q3b: work only people can do is not done until a human result is on record.
  const people = ctx.project ? unmetHumanRequirements(ctx.project).map((r) => `Needs people: "${r}" — no human result is on record, and no AI pass stands in for it`) : [];
  return [...measured, ...carried, ...people].slice(0, 30);
}

/** Save what a Go step's search found, citing the run (22 Oct). */
function keepWeb(ctx: PerformContext, res: WebUse, stage: StageDefinition) {
  return keepFound(ctx.project, res, { stageId: stage.id, agentRunId: ctx.run.id });
}

/** The same reasons, in any order. */
function sameKinds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((k) => b.includes(k));
}

/** Stages not finished, not skipped and with nothing written yet, in workflow order. */
export function stillToWrite(
  template: WorkflowTemplate,
  state: WorkflowState,
  bundles: Record<string, StageArtifactBundle>
): StageDefinition[] {
  return template.stages.filter((s) => {
    const status = state.stages[s.id]?.status;
    if (status === 'skipped' || isDone(status)) return false;
    return (bundles[s.id]?.versions?.length ?? 0) === 0;
  });
}
