'use client';

import { declineRipple, rippleKey } from '@/lib/workflow/decline-ripple';
import { ReviewRequests } from './review-requests';
import { createReviewRequest, listReviewRequests, revokeReviewRequest, type ReviewRequest } from '@/lib/supabase/reviews';
import { reviewerLabel, reviewLink, reviewsForStage, reviewState, waitingReview } from '@/lib/workflow/reviews';
import { ShareDialog } from './share-dialog';
import { versionDocument } from '@/lib/export/project-export';
import { heldStages, mismatchOutstanding } from '@/lib/folders/holds';
import { HeldStageNotice } from '@/components/folders/held-stage-notice';
import { MismatchChoice } from '@/components/folders/mismatch-choice';
import { useInheritedChecks } from './use-inherited-checks';
import { useRequirementsRecheck } from './use-requirements-recheck';
import { useReferenceChange } from './use-reference-change';
import { shownModeReason } from '@/lib/i18n/stage';
import { stageText, workflowName as workflowNameText, templateWord } from '@/lib/i18n/templates';
import { translate } from '@/lib/i18n/translate';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { tr } from '@/lib/i18n/store';
import { shownCheckText } from '@/lib/i18n/check-text';
import { shownGoWaiting } from '@/lib/i18n/stop-reasons';
import { WebFoundNotice } from './web-found-notice';
import { formOf, inFormWords } from '@/lib/workflow/work-form';
import { modeForStage, thinkingFor } from '@/lib/workflow/stage-mode';
import { inputsForStage } from '@/lib/workflow/stage-requests';
import type { RoleFields, RoleRecord } from '@/lib/workflow/chat-role';
import type { MessageKey } from '@/lib/i18n/messages/en';
import { newRecordId, sentSuperseded, sharedPayload, sharedVersions, undoPayload } from '@/lib/workflow/shared-versions';
import { SentRecord } from './sent-record';
import { SinceLastVisit } from './since-last-visit';
import { ownRolePatch, thinkingPatch, thinkingValue } from './thinking-select';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { StageHeader } from './stage-header';
import { StageRail } from './stage-rail';
import { StageRailAside } from './stage-rail-aside';
import { approvedVersions, ExitCriteriaChecklist } from './exit-criteria-checklist';
import { commitmentsToCheck } from '@/lib/workflow/not-applicable';
import { MORE_GROUPS, StageTransitionBar, type MoreAction } from './stage-transition-bar';
import { namedStageTables, targetStage } from '@/lib/workflow/other-stage-rows';
import { ConfirmOverwrite } from './renderers/stage-chrome';
import { CheckpointPanel } from './checkpoint-panel';
import { UpgradeBanner } from './upgrade-banner';
import { templateDiff } from '@/lib/workflow/upgrade';
import { ProjectCost } from './project-cost';
import { BlockForm, BlockedNotice, CompletionDialog, ManuscriptCutNotice, ObjectivePausedNotice } from './stage-status-panels';
import { LIMITATION_NOTE, statedLimitation } from '@/lib/agent/objective-fixes';
import { StageToolResult } from './stage-tool-result';
import { CRITIQUE_TOOLS, REWRITE_TOOLS, useStageTools } from './use-stage-tools';
import { FRAMING_KINDS, nextStageAction, type ReportedPanelStep } from '@/lib/workflow/next-action';
import { PREPARED_OPERATION } from '@/lib/projects/examples/cards';
import { askableApprovals, describeNeed, isClearedNote, unsettledRepairs } from '@/lib/agent/needs';
import { recordDecision } from '@/lib/supabase/recommendations';
import { deliverableReadiness, overallStatus, readinessBlocking } from '@/lib/workflow/readiness';
import { DeliverableReadiness } from './deliverable-readiness';
import { goIsWorking, useGoAlerts } from './agent/use-go-alerts';
import { addSectionsLabel, goPanelControls, stageControls, type StageControl } from '@/lib/workflow/stage-controls';
import { inputsChanged, stageInputs } from '@/lib/workflow/stage-inputs';
import { isApplyable } from '@/lib/workflow/recommend';
import { ProjectFinished } from './project-finished';
import { ProjectFinishedBanner } from './project-finished-banner';
import { useOutreachContext } from './use-outreach-context';
import { StageRenderer } from './renderers/stage-renderer';
import { useStageGeneration } from './use-stage-generation';
import { useStageEvaluation } from './use-stage-evaluation';
import { useGoLoop } from './use-go-loop';
import { GoPanel } from './agent/go-panel';
import { NextMoveCard } from './next-move-card';
import { StageEvaluationPanel } from './evaluation-panel';
import { CritiqueStyleControl } from './critique-style-control';
import { CritiqueActions } from './critique-actions';
import { groupFindings } from '@/lib/workflow/finding-groups';
import { figureChanges } from '@/lib/workflow/figure-changes';
import { governingText, headContents } from '@/lib/jobs/governing';
import { supersededFactValues } from '@/lib/workflow/facts';
import { CritiqueFollowUp } from './critique-follow-up';
import { RevisedPreview } from './revised-preview';
import { useApplyFindings } from './use-apply-findings';
import { generationRequest } from '@/lib/workflow/stage-requests';
import { findingFromPoint, pointsFromCommentary } from '@/lib/workflow/critique-points';
import { ExportMenu } from './export-menu';
import { FullDocumentReader } from './full-document-reader';
import { listWorkflowEvents } from '@/lib/supabase/workflow';
import { isQuickAnswer } from '@/lib/workflow/quick';
import { TakeFullProcess } from './take-full-process';
import { FinalCheckNote } from './final-check-note';
import { useFinalCheck } from './use-final-check';
import { ChatPanel } from './chat-panel';
import { RecommendationsPanel } from './recommendations-panel';
import { TasksPanel } from './tasks-panel';
import { ApplyPreview } from './apply-preview';
import { useRecommendations } from './use-recommendations';
import {
  deliverableStage,
  availableTransitions,
  approvalPending,
  evaluateStage,
  reopenedStages,
  getStage,
  nextSuggestedStage,
  progressCaptionText,
  progressSummary,
  projectState,
  type TransitionOption,
  completionSummary,
  blocksCompletion,
  describeOutstanding,
  openMajorFindings,
  outstandingBeyondCriteria,
  shownOutstanding,
  type OutstandingShow,
  type OutstandingItem,
  openFindingsByStage,
  reapprovalByStage,
  outstandingWork,
  rowsRequired,
  tickClosesStage,
} from '@/lib/workflow/engine';
import { checkVerdict } from '@/lib/workflow/check-verdict';
import { buildStageDigest, formatManuscript, manuscriptCut, summariseStageContent } from '@/lib/workflow/digest';
import { batchAwaited, leftToAssess, scaleForRequest, serializeAssessment, type AssessScale } from '@/lib/workflow/assess';
import { assessPaste } from '@/lib/workflow/assess-run';
import { assessKey, assessRunFor, claimAssess, releaseAssess, reportAssess, stopAssess, useAssessRun } from '@/lib/workflow/assess-lock';
import { keepFound, webAccessOf } from '@/lib/workflow/web-found';
import { goWaitingLine, latestObjectiveAssessment, objectiveNotRechecked, objectiveUnmet, executableNext } from '@/lib/workflow/objective';
import { listProjectFacts, recordFacts, retireFact, supersedeFact } from '@/lib/supabase/facts';
import { approvalOutranks, DECLINED, declinedByStage, declineFact, declineLine, declinePayload, declinesApproval, declinesOf } from '@/lib/workflow/declines';
import { approverFor } from '@/lib/workflow/pending-decisions';
import { asError, dbErrorTechnical } from '@/lib/supabase/errors';
import { stageBeingChecked, stageBeingWritten } from '@/lib/agent/doing';
import { writeDecision } from '@/lib/workflow/record-decision';
import { factsAlreadyRecorded, planFactRecording } from '@/lib/workflow/record-facts';
import { ProjectReferences } from './project-references';
import { ProjectThirdParty } from './project-third-party';
import { goSignedIn } from '@/lib/auth/sign-in';
import { ProjectReaderPane } from './project-reader-pane';
import { addReference } from '@/lib/supabase/references';
import { MAX_REFERENCES } from '@/lib/workflow/references';
import { ProjectFacts } from './project-facts';
import { buildChatContext, chatContentFor, stageStatusLine } from '@/lib/workflow/chat-context';
import { pageChanges, pageSnapshot, type PageSnapshot } from '@/lib/workflow/chat-changes';
import { nextQuestions, starterQuestions, type Say, type StarterInput } from '@/lib/workflow/chat-starters';
import { keepFinishedVersion, stageContentForSummary, stageEvidence, writtenBefore, writtenFrom } from '@/lib/workflow/evidence';
import { api } from '@/lib/api/client';
import { inputsFrom } from './use-stage-generation';
import { delegationSentences } from '@/lib/agent/delegation';
import type { EvaluationResult } from '@/types';
import { revisionBrief } from '@/lib/workflow/revision';
import { defaultOutlineForm, deriveOutlineItems, draftingStageId, formOfItems, outlineForms } from '@/lib/workflow/derived-outline';
import { OutlineStagePanel } from '@/components/outline/outline-stage-panel';
import { ProjectBrief, ProjectSetup, stageWantsSetup } from './project-setup';
import { ProjectData } from './project-data';
import { lookupAndVerify } from '@/lib/workflow/verify';
import { RefusedRevisions, refusedSince } from './refused-revisions';
import { BriefChangeNotice } from './brief-change-notice';
import { PendingChangeNotice } from './pending-change-notice';
import { NextActionBar } from './next-action-bar';
import { ProjectTimeline } from './project-timeline';
import { accentVariables, backgroundOfVersion, rootSurfaces, versionTintVariables } from '@/lib/appearance/colours';
import { goIsAsking, nextAction } from '@/lib/workflow/next-step';
import { holdPendingChange, pendingChanges, settlePendingChange, type PendingChange } from '@/lib/workflow/conflict-trail';
import { keptConflictsOf } from '@/lib/workflow/routine-conflicts';
import { FactsNextStep } from './facts-next-step';
import { ChangeImpactPanel } from './change-impact-panel';
import { withRunStages } from '@/lib/data/runs-for-request';
import { changeImpact, leftAsTheyAre, shownQuote, withLeftAsIs, type ImpactStage } from '@/lib/workflow/change-impact';
import type { SetAsideDecision } from '@/lib/workflow/approvals';
import { FactReconcileNotice } from './fact-change-list';
import { factChangesFromRevision, withMeaningChanges, type FactChange } from '@/lib/workflow/fact-reconcile';
import { useBriefChange } from './use-brief-change';
import { useTaskReconcile } from './use-task-reconcile';
import { StageStatusLine } from './stage-status-line';
import { OutdatedNote } from './outdated-note';
import { VersionConflictsNote } from './version-conflicts-note';
import { PendingCorrectionsNote } from './pending-corrections-note';
import { checkRecord } from '@/lib/workflow/check-record';
import type { RefusedApproval } from '@/lib/workflow/refused-approval';
import { checksOnStage } from '@/lib/workflow/checks-on-stage';
import { applyCorrections } from '@/lib/workflow/pending-corrections';
import { versionConflicts } from '@/lib/workflow/version-refs';
import { outdatedRecord } from '@/lib/workflow/outdated';
import { sectionsSinceApproval } from '@/lib/agent/approved-sections';
import { latestChangeGroup, latestUpdate } from '@/lib/workflow/latest-update';
import { stageStatusSummary } from '@/lib/workflow/stage-status';
import { recordHolds, upstreamAwaiting, upstreamWords, type UpstreamOpen } from '@/lib/workflow/record-status';
import { currentTasks, openSystemTasks } from '@/lib/workflow/task-reconcile';
import { openBriefChange, proposedChange, settledChange, SETTLED_SHOWN_MS, type ProposedChange } from '@/lib/workflow/brief-change';
import { replaceDocumentInContext, contextFromDocuments, documentInContext } from '@/lib/data/extract-text';
import { changedLines, factsFromReplacedLines } from '@/lib/data/replaced-lines';
import { ChatAttach } from './chat-attach';
import { INPUT_LIMITS } from '@/lib/projects/input-limits';
import { draftBindings } from '@/lib/outline/long-form';
import { approveOutline, loadOutline, materialiseOutlineInto, outlineStageFor } from '@/lib/outline/actions';
import type { OutlineDocument } from '@/types/outline';
import { carriedRows, carriedText, decideRow, effectiveRenderer, isTriaged, proposableStatuses, stageDrafts, itemSchemaFor, parseItems, rendererHoldsItems, serializeItems, type StageItem } from '@/lib/workflow/stage-artifact';
import { keptOpen, markSettled } from '@/lib/workflow/settled-rows';
import { describeSettled, settleMarks, userStatements, withMarks } from '@/lib/agent/settle';
import { answerItems, answeredKept, closedByAnswer, heldForOpenChoice, mergeQueue, restOfQueue, userQueue, type QueueEntry, type QueueItem } from '@/lib/agent/user-queue';
import { keptQuestions, leftForGo } from '@/lib/agent/account';
import { useQuestionGroups } from './agent/use-question-groups';
import type { QueueAnswer } from './agent/question-queue';
import { previewRowAction } from '@/lib/workflow/row-actions';
import { readStageFigures, type StageFigures } from '@/lib/workflow/figures';
import { FiguresOnRecord } from './figures-on-record';
import { WebSources } from './web-sources';
import type { ReplyAction } from '@/types';
import { buildStageContext, manuscriptSourceFor, measureStageContent } from '@/lib/workflow/context';
import { proposeSummary, proposeTargets } from '@/lib/workflow/proposals';
import { proposeStatuses } from '@/lib/workflow/propose';
import type { StageContext, StageDefinition, WorkflowTemplate, BlockKind } from '@/lib/workflow/types';
import { isDone } from '@/lib/workflow/types';
import { getLatestTemplate } from '@/lib/supabase/workflow';
import { recordErrorEvent, setUsageProject } from '@/lib/supabase/model-usage';
import { setRequestThinking } from '@/lib/api/thinking';
import { setRequestLanguage } from '@/lib/api/language';
import type { NewEvaluation, NewVersion } from '@/lib/supabase/versions';
import { getInputsUsed, readVersionsOf } from '@/lib/supabase/versions';
import { currentFacts } from '@/lib/workflow/facts';
import { approvalAnswersReplaced, REPLACED_BY_APPROVAL, approvalCovers } from '@/lib/workflow/approval-covers';
import { EventRecordedError, useProjectStore, type StageBundle } from '@/stores/project-store';
import { withRecordedDecision } from '@/lib/workflow/decision-status';
import { withVersionLinks } from '@/lib/workflow/version-refs';
import { viewedVersionLine } from '@/lib/workflow/timeline';
import type { ReferenceMaterial } from '@/lib/workflow/references';
import { withAppliedInstructions } from '@/lib/workflow/applied-instructions';
import { commitOutlineVersion, approvedOutlineVersionId, ensureOutlineArtifact } from '@/lib/supabase/outline';
import type { Artifact, ArtifactVersion, Evaluation, Project, ProjectPatch, RoutineDecisions } from '@/types/project';
import { useExperience } from '@/lib/projects/experience';
import { freshOrPage } from '@/lib/workflow/fresh-manuscript';
import { addedSignature, askedStagePurpose, askedStageReason, askedStageWork, designAddedStage, effectiveTemplate, mayAskForStage, placedFromReading, stagePlacementAskedFor, stageRequestTexts, startsNow } from '@/lib/workflow/added-stages';
import { approvalsToRead, approvalWording, leavesChoiceToGo, leftToGoSignature, reservedApprovalAsked, withApprovalsLeftToGo, LEFT_TO_GO } from '@/lib/workflow/left-to-go-approvals';
import { answeredText, answersReplacedBy, approvalsOnEarlierVersion, chosenFor, earlierDecision, replacedReason, withApprovals } from '@/lib/workflow/approvals';
import { approvalCheckRecord, approvalCheckNotes, checkHoldsApproval, heldByItsCheck, needsCheckBeforeApproval, ROWS_DECIDED } from '@/lib/workflow/approval-check';
import {
  asksForDecision, choosesAnOption, ChoiceRefused, decisionCandidates, decisionForAnswer, decisionTargets, decisionText, failingChoice, recordDecisionReason, unstopped,
  type PendingDecision,
} from '@/lib/workflow/decision-options';
import { itemLabels } from '@/lib/workflow/item-labels';
import { decisionAsFact, delegatedWhy, queueAnswerAsFact, rowAnswerAsFact } from '@/lib/workflow/answers';
import { approvalGivenInAnswer } from '@/lib/agent/answer-approval';
import { cachedDecisionOffer, readDecisionOffer, useDecisionOptions } from './agent/use-decision-options';
import { deliverableDocument, reviewCurrency } from '@/lib/workflow/deliverable';
import { recordStages } from '@/lib/workflow/record-set';
import type { MessageAttachment } from '@/lib/data/attachments';
import { isFailedEvaluation, lastCompletedCheck, reconfirmationOf } from '@/lib/workflow/evaluation-failure';
import { otherWorkFor } from '@/lib/agent/other-work';
import { meanwhile } from '@/lib/agent/meanwhile';
import { createClient as createBrowserClient } from '@/lib/supabase/client';
import { changeOutcomes } from '@/lib/workflow/change-outcomes';
import { changeSummary, decisionStillAwaited } from '@/lib/workflow/change-summary';
import { plainReason } from '@/lib/workflow/plain-reason';
import { approvalStandsOn } from '@/lib/workflow/approval-stands';
import { approvalBlocker, approvalBlockLabel, changeHolds, type ApprovalBlock } from '@/lib/workflow/approval-on-screen';

interface Props {
  project: Project;
  artifact: Artifact | null;
  versions: ArtifactVersion[];
  template: WorkflowTemplate;
  /** Every stage's artifact and version history, keyed by stage id. */
  stages?: Record<string, StageBundle>;
  /** Stored evaluations, keyed by the version they scored. */
  evaluations?: Record<string, Evaluation>;
  onPatchProject: (patch: ProjectPatch) => void;
  appendStageVersion?: (
    stageId: string,
    name: string,
    version: NewVersion,
    evaluation?: undefined,
    options?: { keepRecommendations?: readonly string[]; writtenFor?: string; keepLaterStages?: boolean }
  ) => Promise<unknown>;
  /**
   * Attach an evaluation to a stage version that already exists (FR-11).
   *
   * Optional for the same reason `appendStageVersion` is: the preview surface
   * renders this workspace with no store behind it, and an absent writer is
   * what makes the Evaluate control absent rather than broken.
   */
  recordStageEvaluation?: (
    stageId: string,
    versionId: string,
    evaluation: NewEvaluation
  ) => Promise<Evaluation>;
  restoreStageVersion?: (stageId: string, versionId: string) => Promise<void>;
  setStageSummary?: (stageId: string, summary: string) => Promise<void>;
  setStageFigures?: (stageId: string, figures: StageFigures) => Promise<void>;
  /**
   * Create a stage's artifact if it has none yet.
   *
   * A drafting stage generates nothing on entry, so nothing had ever created
   * its row — and approving an outline with nowhere to write it would leave
   * drafting reporting "0 of 0 sections" with an approval in the log saying
   * otherwise.
   */
  ensureStageArtifact?: (stageId: string, name: string) => Promise<Artifact>;
  /** Reload project state after the server changed it behind our back. */
  /** Reloads the project; the promise settles when the page holds the saved state, so a caller can await it. */
  onReload?: () => Promise<void> | void;
}

/** Per-viewer convenience only: whether this person last left the side chat open. */
const CHAT_OPEN_KEY = 'pm.sideChatOpen';
/** Where the side chat stops being a full-screen sheet and sits beside the work (Tailwind `lg`). */
const CHAT_RAIL_QUERY = '(min-width: 1024px)';

/**
 * Whether the side chat starts open. On a wide screen it is a rail beside the
 * work: open by default, and the user's last choice sticks. On a narrow one it
 * is a sheet over the stage, so it always starts closed — a choice remembered
 * on a desktop must not cover the work on a phone (19 Oct, production pass).
 */
export function initialChatOpen(remembered: string | null, wide: boolean): boolean {
  if (!wide) return false;
  return remembered === '0' ? false : true;
}

/** Per-viewer convenience only: how wide this person last dragged the side chat. */
const CHAT_WIDTH_KEY = 'pm.sideChatWidth';
export const CHAT_WIDTH = { min: 320, max: 640, initial: 400, step: 16 } as const;

/**
 * The side chat's width, from what was stored or dragged (25 Oct, client: on a
 * laptop the fixed rail left the answer and the work both crunched). Anything
 * unreadable is the default; anything else is held between the bounds.
 */
export function clampChatWidth(value: unknown): number {
  const n = typeof value === 'string' ? Number.parseInt(value, 10) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n)) return CHAT_WIDTH.initial;
  return Math.round(Math.min(CHAT_WIDTH.max, Math.max(CHAT_WIDTH.min, n)));
}

/** Versions saved by applying a check's findings, by Go or by the user's Apply. */
const APPLIED_SOURCES = new Set(['agent_apply', 'applied_findings']);

/** Scroll the page to the stage text's heading that names `name` (L-343). */
function scrollToHeading(name: string) {
  const want = name.toLowerCase();
  const el = [...document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')].find((h) => (h.textContent ?? '').toLowerCase().includes(want));
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function WorkflowWorkspace({
  project: projectProp,
  artifact,
  versions,
  template: pinnedTemplate,
  stages: bundles,
  evaluations,
  onPatchProject,
  appendStageVersion,
  recordStageEvaluation,
  restoreStageVersion,
  setStageSummary,
  setStageFigures,
  ensureStageArtifact,
  onReload,
}: Props) {
  const [experience] = useExperience();
  const simpleExperience = experience === 'simple';
  // Stages added while the project runs (25 Oct) are part of the template
  // every reader is given; the pinned version itself never changes.
  const storeEvents = useProjectStore((s) => s.events);
  const addedSig = addedSignature(storeEvents);
  // …and the approvals the user left to Go, by their brief or their answer (19 Nov).
  const leftSig = leftToGoSignature(storeEvents);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the added stages and approvals left to Go, not every event
  const template = useMemo(() => withApprovalsLeftToGo(effectiveTemplate(pinnedTemplate, storeEvents), storeEvents), [pinnedTemplate, addedSig, leftSig]);
  // Every request built from the project carries the instructions the user
  // applied, beside its facts (12 Oct, Atlas and Meridian).
  // …and the approvals they gave (25 Oct), so no stage or check calls them unresolved.
  // With the stages the user left as they were when they took up a change, so no writer or check undoes it (L-483).
  const project = useMemo(
    () => withRunStages(withLeftAsIs(withApprovals(withAppliedInstructions(projectProp, template, bundles, storeEvents ?? undefined), template, bundles, storeEvents), template, bundles, storeEvents), template),
    [projectProp, template, bundles, storeEvents]
  );
  // The interface's language (client, 21 Oct); the work's own language is the project's.
  const t = useT();
  const locale = useLocale();
  // The event log lives in the project store, with the artifacts it is read
  // alongside; writing goes through `appendEvent`, which re-reads the log, so
  // no surface can hold a copy the others have moved past.
  const events = useProjectStore((s) => s.events);
  const appendEvent = useProjectStore((s) => s.appendEvent);
  // The store reads the template to know what a save reopens (H1b).
  const setStoreTemplate = useProjectStore((s) => s.setTemplate);
  useEffect(() => {
    setStoreTemplate(template);
  }, [setStoreTemplate, template]);
  const refreshEvents = useProjectStore((s) => s.refreshEvents);
  const flushProject = useProjectStore((s) => s.flush);
  const [viewingStageId, setViewingStageId] = useState<string | null>(null);
  // Open by default: section 8 asks for the side chat to be part of the
  // workspace, and a panel behind a button that has to be found first is a
  // disconnected product path with an extra step.
  //
  // Except on a narrow screen, where "open" is a full-screen sheet over the
  // stage: a first visit on a phone landed on the chat, not the work (PM-08).
  // There it starts closed, and either way the user's last choice sticks.
  // A narrow screen always starts closed, and its toggles are not remembered:
  // the stored choice is the wide screen's.
  const [chatOpen, setChatOpenState] = useState(true);
  // 26 Nov (Sean: "Should the side chat button be moving so you don't have to
  // scroll up all the way"): while the button at the top is scrolled away, a copy
  // stays in the corner.
  const [chatToggleEl, chatToggleRef] = useState<HTMLButtonElement | null>(null);
  const [chatToggleInView, setChatToggleInView] = useState(true);
  useEffect(() => {
    if (!chatToggleEl || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver(([entry]) => setChatToggleInView(entry.isIntersecting), { threshold: 0 });
    seen.observe(chatToggleEl);
    return () => seen.disconnect();
  }, [chatToggleEl]);
  const chatWide = useRef(true);
  useEffect(() => {
    let remembered: string | null = null;
    try {
      remembered = window.localStorage.getItem(CHAT_OPEN_KEY);
    } catch {
      // Storage unavailable (private window, blocked site data): use the default.
    }
    chatWide.current = typeof window.matchMedia !== 'function' || window.matchMedia(CHAT_RAIL_QUERY).matches;
    setChatOpenState(initialChatOpen(remembered, chatWide.current));
  }, []);
  const setChatOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    setChatOpenState((open) => {
      const value = typeof next === 'function' ? next(open) : next;
      if (chatWide.current) {
        try {
          window.localStorage.setItem(CHAT_OPEN_KEY, value ? '1' : '0');
        } catch {
          // Not remembering is fine; the toggle still works.
        }
      }
      return value;
    });
  }, []);
  const [chatWidth, setChatWidthState] = useState<number>(CHAT_WIDTH.initial);
  useEffect(() => {
    try {
      setChatWidthState(clampChatWidth(window.localStorage.getItem(CHAT_WIDTH_KEY)));
    } catch {
      // Storage unavailable: the default width.
    }
  }, []);
  const setChatWidth = useCallback((next: number, remember: boolean) => {
    const value = clampChatWidth(next);
    setChatWidthState(value);
    if (remember) {
      try {
        window.localStorage.setItem(CHAT_WIDTH_KEY, String(value));
      } catch {
        // Not remembering is fine; the drag still worked.
      }
    }
  }, []);
  const startChatResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = chatWidth;
      // The chat sits at the end of the row: on the right, or on the left in a right-to-left page.
      const rtl = document.documentElement.dir === 'rtl';
      let last = startWidth;
      const move = (ev: PointerEvent) => {
        last = startWidth + (rtl ? ev.clientX - startX : startX - ev.clientX);
        setChatWidth(last, false);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        setChatWidth(last, true);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [chatWidth, setChatWidth]
  );
  // Another project read beside this one, in the side chat's slot (client
  // feedback, 21 Oct, email 4: "dual projects at the same time side-by-side").
  // Kept for this tab's session, per project.
  const readerKey = `pm.reader.${project.id}`;
  const [reader, setReaderState] = useState<{ id: string | null; open: boolean; tab: 'chat' | 'reader' }>({ id: null, open: false, tab: 'chat' });
  useEffect(() => {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(readerKey) ?? 'null') as typeof reader | null;
      if (saved && typeof saved === 'object') setReaderState({ id: saved.id ?? null, open: Boolean(saved.open), tab: saved.tab === 'reader' ? 'reader' : 'chat' });
    } catch {
      // Nothing remembered: start on the chat.
    }
  }, [readerKey]);
  const setReader = useCallback((next: typeof reader) => {
    setReaderState(next);
    try {
      window.sessionStorage.setItem(readerKey, JSON.stringify(next));
    } catch {
      // Not remembering is fine.
    }
  }, [readerKey]);
  // The copy a linked project is used as, shown first when the reader is opened from its card (L-368).
  const [readerCopy, setReaderCopy] = useState<ReferenceMaterial | null>(null);
  const openBeside = useCallback((id: string | null, copy?: ReferenceMaterial | null) => {
    setReaderCopy(copy ?? null);
    setReader({ id, open: true, tab: 'reader' });
    setChatOpen(true);
  }, [setReader, setChatOpen]);
  const [chatPrefill, setChatPrefill] = useState<{ text: string; nonce: number; mode?: 'discuss' | 'instruct' } | null>(null);
  const takePrefill = useCallback(() => setChatPrefill(null), []);
  const referenceRows = useProjectStore((s) => s.references);
  const reloadReferences = useProjectStore((s) => s.reloadReferences);
  // Phones get the chat only: the reader needs room beside the work.
  const [roomBeside, setRoomBeside] = useState(true);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(min-width: 768px)');
    setRoomBeside(query.matches);
    const onChange = () => setRoomBeside(query.matches);
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);
  const readingTab = roomBeside && reader.open && reader.tab === 'reader';
  const [busy, setBusy] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  // PM-06: unsaved edits in the renderer, so "Save changes" can lead.
  const [dirtyState, setDirtyState] = useState<{ dirty: boolean; save: () => Promise<void> } | null>(null);
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false);
  // PM-13/14: the block form and the finish summary.
  const [blocking, setBlocking] = useState(false);
  // A5: a newer published version of this project's workflow, if any.
  const [latestTemplate, setLatestTemplate] = useState<(WorkflowTemplate & { id: string }) | null>(null);
  const [upgradeDismissed, setUpgradeDismissed] = useState(false);
  const [goDockHost, setGoDockHost] = useState<HTMLDivElement | null>(null);
  const [upgrading, setUpgrading] = useState(false);
  // `from`: which Finish opened it. The dialog is drawn beside that button, so a
  // press on the acceptance box's Finish is answered where the user is looking.
  const [finishing, setFinishing] = useState<{ option: TransitionOption; note?: string; from?: 'checklist' | 'bar'; limitation?: string } | null>(null);
  // Finishing ends here: the dialog closes and the finished view, drawn at the
  // top, is brought into view — the user pressed Finish further down the page.
  const finishedRef = useRef<HTMLDivElement>(null);
  const statusSeen = useRef(project.status);
  useEffect(() => {
    if (project.status === 'finalized' && statusSeen.current !== 'finalized') {
      setFinishing(null);
      // A jump, not a glide: the page has changed state, and a smooth scroll
      // never runs in a tab that is not in front (seen on the prod pass, 26 Oct).
      finishedRef.current?.scrollIntoView?.({ block: 'start' });
    }
    statusSeen.current = project.status;
  }, [project.status]);
  // PM-14: the deliverable scored against the objective before finishing.
  const [objectiveCheck, setObjectiveCheck] = useState<{
    running: boolean;
    result: EvaluationResult | null;
    error: string | null;
  }>({ running: false, result: null, error: null });
  const objectiveCheckRef = useRef<EvaluationResult | null>(null);
  useEffect(() => {
    objectiveCheckRef.current = objectiveCheck.result;
  }, [objectiveCheck.result]);
  // Live section counts reported by the outline panel, which owns its own
  // unsaved draft (PM-01). Keyed by stage id.
  const [outlineCounts, setOutlineCounts] = useState<Record<string, number>>({});
  // The outline on screen while it is unsaved, keyed by stage id: what the side chat reads there (8 Dec).
  const [outlineDrafts, setOutlineDrafts] = useState<Record<string, OutlineDocument | null>>({});
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  /** The page as each stage's side chat last answered from (31 Oct, `chat-changes.ts`). */
  const chatSeen = useRef<Record<string, PageSnapshot>>({});
  // Below md the rail is not on the page; this is the drawer that replaces it.
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  // 17 Nov (Sean): a project made from the start screen opens with Go running (`?go=start`).
  const [autoStart] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('go') === 'start' && !project.example_key);
  // Go mode drafts stages itself; the entry auto-draft must not race it.
  const [goDriving, setGoDriving] = useState(autoStart);
  const [autoStarting, setAutoStarting] = useState(autoStart);

  /**
   * FR-18: attribute this project's usage rows.
   *
   * `apiFetch` is a generic transport with no idea which project a call belongs
   * to, and threading a project id through all ~25 API methods to tell it would
   * be a lot of churn for a telemetry field. The workspace knows, so it says so
   * once here — the same shape the project store already uses to scope itself.
   *
   * Cleared on unmount so a call made from outside a project (the project list,
   * smart setup) is not mislabelled with whichever project was open last.
   */
  useEffect(() => {
    setUsageProject(project.id);
    return () => setUsageProject(null);
  }, [project.id]);
  // Every call from this project thinks at its level (14 Oct call); off the page, Standard.
  useEffect(() => {
    setRequestThinking(project.thinking);
    return () => setRequestThinking('standard');
  }, [project.thinking]);
  // ...and the language its work is written in (client, 21 Oct).
  useEffect(() => {
    setRequestLanguage(project.language);
    return () => setRequestLanguage('en');
  }, [project.language]);

  // State is derived from the event log in exactly one place, so it cannot
  // drift from the record.
  // `project.stage` is only consulted while the log is empty. Every project
  // imported from /session is in exactly that position — a cursor recorded by
  // the import, and no events — so without it they all open on stage one with
  // their finished output filed one click away in the rail.
  const state = useMemo(
    () => projectState(template, events ?? [], project.stage),
    [template, events, project.stage]
  );

  // What the rail highlights vs what the user is reading: selecting a stage
  // browses it without moving the workflow cursor.
  const stageId = viewingStageId ?? state.current_stage_id;
  const stage = getStage(template, stageId);
  // 13 Oct (Sean, 12.1): a screenplay on the Book workflow says so, and the
  // stage's words follow the form ("sequence", not "chapter").
  const workForm = useMemo(() => formOf(project), [project]);
  const shownTemplateName = workflowNameText(locale, template.key, template.name);
  const workflowName = workForm && template.key === 'book' ? t('ws.workflowForm', { name: shownTemplateName, form: workForm.label }) : shownTemplateName;
  const isCurrent = stageId === state.current_stage_id;
  // A stage moved past with requirements still open can be worked on when
  // viewed: that is how its box gets ticked and the stage closed (PM-13,
  // Sean 28 Sep item 20 — Positioning stayed OPEN to the end because nothing
  // reachable could close it).
  const viewedState = state.stages[stageId];
  // …and a done stage reopened for editing (C5) is in progress again.
  const isEditable = isCurrent || viewedState?.status === 'in_progress';
  const reopenedHere = !isCurrent && viewedState?.status === 'in_progress' && !viewedState.left_open;
  // A skipped stage can be come back to as well as a done one (1 Oct, item 11).
  // …and one a change left awaiting a recheck, which had no button at all:
  // "Viewing only — nothing changes here" (1 Nov, Sean, tattoo memo).
  const viewedStale = !isCurrent && viewedState?.status === 'stale' && project.status !== 'finalized';
  const canReopen = !isCurrent && (isDone(viewedState?.status) || viewedState?.status === 'skipped' || viewedState?.status === 'stale') && project.status !== 'finalized';
  // 16 Oct (Sean): "when you click on something editable but you haven't
  // clicked reopen … it explains how to edit it". Shown on the first click
  // into a finished stage's work, until another stage is opened.
  const [finishedHint, setFinishedHint] = useState<string | null>(null);
  const showFinishedHint = finishedHint === stageId;
  // "Add a chapter or section" lands on the outline it opened.
  const outlinePanelRef = useRef<HTMLDivElement | null>(null);
  const [scrollToOutline, setScrollToOutline] = useState(false);
  useEffect(() => {
    if (!scrollToOutline || !outlinePanelRef.current) return;
    outlinePanelRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setScrollToOutline(false);
  }, [scrollToOutline, stageId]);
  // "Open Output" from the chat on a later stage lands on its Edit button.
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const [focusEdit, setFocusEdit] = useState(false);
  useEffect(() => {
    if (!focusEdit || !canReopen) return;
    editButtonRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    editButtonRef.current?.focus();
    setFocusEdit(false);
  }, [focusEdit, canReopen]);

  const stageBundles = useMemo(() => bundles ?? {}, [bundles]);
  // Whether any stage has a version: a preset applied now is a change to finished work (L-482).
  const hasAnyWork = useMemo(() => Object.values(stageBundles).some((b) => (b?.versions.length ?? 0) > 0), [stageBundles]);

  // Viewing resets per stage: a version pill selected on one stage means
  // nothing on the next — unless the timeline asked for a version there.
  const openVersionRef = useRef<string | null>(null);
  useEffect(() => setActiveVersionId(openVersionRef.current), [stageId]);

  const generation = useStageGeneration({
    project,
    template,
    state,
    stage,
    bundles: stageBundles,
    // Never start work on a stage the user is only looking at, and never
    // before the event log has loaded — the current stage is not yet known.
    enabled: Boolean(appendStageVersion) && isCurrent && events !== null && !goDriving,
    yieldToGo: goDriving,
    appendStageVersion: appendStageVersion ?? (async () => undefined),
  });

  // A one-stage project has no Go to check its draft: the final check runs when the draft is written (11 Nov).
  const finalCheck = useFinalCheck({
    project, template, state, stage, bundles: stageBundles,
    enabled: Boolean(appendStageVersion) && isCurrent && events !== null && project.status !== 'finalized' && !project.example_key,
    writing: generation.generating,
    appendStageVersion: appendStageVersion ?? (async () => undefined),
  });

  /**
   * FR-12's fourth drift axis: the outline the work is bound to.
   *
   * Read from the long-form artifact rather than re-derived, because that is
   * the outline drafting was materialised against — an outline recomputed here
   * could disagree with the one the sections were actually written to, and
   * then the evaluation would be scoring drift against a document that never
   * existed.
   */
  const approvedOutline = useMemo(() => {
    if (approvedOutlineVersionId(events ?? []) === null) return [];
    const draftingId = draftingStageId(template);
    const holder =
      (draftingId ? stageBundles[draftingId]?.artifact : null) ??
      (stage ? stageBundles[stage.id]?.artifact : null) ??
      artifact;
    return holder?.long_form?.outline ?? [];
  }, [events, template, stageBundles, stage, artifact]);

  const stageEvaluation = useStageEvaluation({
    project,
    template,
    state,
    stage,
    bundles: stageBundles,
    approvedOutline,
    // Same guard as drafting: never spend a call on a stage the user is only
    // looking at, and never before the event log says which stage that is. A stage
    // reopened or left open is worked here, not only looked at: Mark complete checks
    // its version first (L-409; 3 Dec second pass, Oak Hall: a reopened Draft labels
    // closed on an unchecked v2, because the check ran only on the current stage).
    enabled: Boolean(recordStageEvaluation) && isEditable && events !== null,
    recordStageEvaluation,
    events,
  });

  /**
   * The exit-criteria context, built once for every stage (lib/workflow/context.ts).
   *
   * Per-stage rather than per-viewed-stage: Go evaluates the stage the project
   * is on while the user may be browsing another, and both must see the same
   * facts.
   */
  const context: StageContext = useMemo(
    () =>
      buildStageContext({
        template,
        project,
        bundles: stageBundles,
        projectVersions: versions,
        events: events ?? [],
        outlineCounts,
      }),
    [project, versions, template, stageBundles, events, outlineCounts]
  );

  // PM-06: the step a panel-driven stage (outline, drafting, revision) is
  // waiting on. Keyed by stage, and a withdrawal only clears its own stage's
  // report, so an unmounting panel cannot wipe the next stage's step.
  const [panelSteps, setPanelSteps] = useState<Record<string, ReportedPanelStep>>({});
  const reportPanelStep = useCallback((stageId: string, step: ReportedPanelStep | null) => {
    setPanelSteps((prev) => {
      if (!step) {
        if (!(stageId in prev)) return prev;
        const next = { ...prev };
        delete next[stageId];
        return next;
      }
      return { ...prev, [stageId]: step };
    });
  }, []);

  const reportOutlineCount = useCallback(
    (count: number) => {
      if (!stage) return;
      setOutlineCounts((prev) => (prev[stage.id] === count ? prev : { ...prev, [stage.id]: count }));
    },
    [stage]
  );
  const reportOutlineDraft = useCallback(
    (draft: OutlineDocument | null) => {
      if (!stage) return;
      setOutlineDrafts((prev) => (prev[stage.id] === draft ? prev : { ...prev, [stage.id]: draft }));
    },
    [stage]
  );

  const evaluation = useMemo(
    () => evaluateStage(template, stageId, context),
    [template, stageId, context]
  );

  // What is still open anywhere in the project, and the part of it that is not
  // on this stage: "Ready to move on" says so too, rather than "nothing is
  // outstanding" beside a stage that needs a recheck (6 Oct).
  // The latest judgment of the objective (7 Oct): "not met" is outstanding
  // work, and the banner says what it waits for.
  const objectiveAssessment = useMemo(() => objectiveUnmet(events ?? [], project.facts ?? []), [events, project.facts]);
  // What the latest check of the current stage's draft holds against it — the
  // same verdict Go's move-on gate reads (18 Oct, Theory of Everything: the bar
  // said "Ready to move on" while Go refused to move on).
  const currentCheckSays = useMemo(() => {
    const current = getStage(template, state.current_stage_id);
    const headId = stageBundles[state.current_stage_id]?.versions.at(-1)?.id;
    return current ? checkVerdict(evaluations?.[headId ?? ''], headId, current) : null;
  }, [template, state.current_stage_id, stageBundles, evaluations]);
  // What the count says beyond stages (5 Nov): an approval on an earlier text, and a check overtaken by a change.
  const objectiveStale = useMemo(() => objectiveNotRechecked(events ?? [], project.facts ?? []), [events, project.facts]);
  const approvalsOnEarlier = useMemo(() => approvalsOnEarlierVersion(project, template, stageBundles), [project, template, stageBundles]);
  const outstanding = useMemo(
    () =>
      outstandingWork(template, state, context, {
        objectiveUnmet: objectiveAssessment ? { blockers: objectiveAssessment.blockers.map((b) => b.need), next: executableNext(objectiveAssessment)?.title ?? null } : null,
        checkSays: currentCheckSays ? { stageId: state.current_stage_id, says: currentCheckSays } : null,
        objectiveNotRechecked: objectiveStale,
        approvalsOnEarlier,
        // A folder rule and a note the user has not chosen between (L-280).
        inheritedMismatches: mismatchOutstanding(project.inherited, events ?? [], (id) => getStage(template, id)?.label ?? id),
      }),
    [template, state, context, objectiveAssessment, currentCheckSays, objectiveStale, approvalsOnEarlier, project.inherited, events]
  );
  const openFindings = useMemo(() => openFindingsByStage(outstanding), [outstanding]);
  // The last stage reads as finished while the objective is not (13 Oct, Sean,
  // workshop: "Summary appeared completed while the project remained open").
  const projectOpenOn = useMemo(() => {
    // …or while earlier work is out of date (8 Nov: a final tick beside a stale chapter plan).
    const staleEarlier = template.stages.some((s) => state.stages[s.id]?.status === 'stale');
    if ((!objectiveAssessment && !staleEarlier) || project.status === 'finalized') return null;
    const last = [...template.stages].reverse().find((s) => state.stages[s.id]?.status !== 'skipped');
    return last && isDone(state.stages[last.id]?.status) ? last.id : null;
  }, [objectiveAssessment, project.status, template, state]);
  const outstandingOther = useMemo(
    () => outstandingBeyondCriteria(outstanding, stageId).map(describeOutstanding),
    [outstanding, stageId]
  );

  // Stages whose current version's check says no plan can meet the requirements (L-413): no approval is
  // offered or counted for them until a version can be approved.
  const blockedStageIds = useMemo(() => new Set(template.stages.filter((s) => {
    const h = stageBundles[s.id]?.versions.at(-1);
    return h ? evaluations?.[h.id]?.completeness_status === 'blocked' : false;
  }).map((s) => s.id)), [template, stageBundles, evaluations]);

  // Open stages whose only required item left is the user's approval: said in
  // the header and on the rail, not only in the checklist (2 Oct, item 3).
  const approvalPendingIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of template.stages) {
      // A finished stage whose required approval is not on its current version waits for it too (30 Nov
      // production pass, Alder Dock: a repaired Loading Schedule never approved read "Complete").
      const status = state.stages[s.id]?.status;
      if (status !== 'in_progress' && !isDone(status)) continue;
      // Declined on an earlier version than it holds now: the current one waits for the user's decision (L-488, a
      // client's Oak Hall: v4 declined, Go wrote v5 and asked, and the summary counted the stage done).
      const head = stageBundles[s.id]?.versions.at(-1)?.version_number;
      const declinedEarlier = head !== undefined && Object.values(context.declined ?? {}).some((d) => d.stageId === s.id && d.versionNumber < head);
      if ((approvalPending(evaluateStage(template, s.id, context).criteria) || declinedEarlier) && !blockedStageIds.has(s.id)) ids.add(s.id);
    }
    return ids;
  }, [template, state, context, blockedStageIds, stageBundles]);

  // Stages in progress whose every requirement is met: ready to mark complete (L-481, the client's Regge project:
  // Objective was approved and read "In progress" with nothing saying it only needed marking complete).
  const readyIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of template.stages) {
      if (state.stages[s.id]?.status !== 'in_progress' || blockedStageIds.has(s.id)) continue;
      const ev = evaluateStage(template, s.id, context);
      if (ev.canAdvance && ev.criteria.length > 0 && !approvalPending(ev.criteria)) ids.add(s.id);
    }
    return ids;
  }, [template, state, context, blockedStageIds]);

  const nextSuggested = useMemo(
    () => nextSuggestedStage(template, state),
    [template, state]
  );

  // What holds up the finish beyond the current stage's own criteria: the last
  // stage reads "Override and finish" while it stands (18 Nov, Hidden Innovation).
  const blockingElsewhere = useMemo(
    () => outstandingBeyondCriteria(outstanding, state.current_stage_id).filter(blocksCompletion),
    [outstanding, state.current_stage_id]
  );
  const transitions = useMemo(
    () => availableTransitions(template, state, evaluation, { blockingElsewhere: blockingElsewhere.length }),
    [template, state, evaluation, blockingElsewhere.length]
  );

  // Done stages whose approval was given on an earlier text (L-273): the rail
  // marks them and the count keeps them apart from "done".
  const reapprove = useMemo(() => reapprovalByStage(outstanding), [outstanding]);
  // A stage opened by its id; the one the project is on is the page's own (null).
  const openStage = useCallback((id: string) => setViewingStageId(id === state.current_stage_id ? null : id), [state.current_stage_id]);
  // A stage opened at its approval, scrolled to and focused (L-377, 29 Nov, Sean's Copper Fern and Oak
  // Lantern: "Needs you → Open left the approval control below the fold. Scroll to and focus it.").
  // With `changesOf`, the comparison with the approved version is opened (L-394, Go's approval card).
  const [focusApprovalOn, setFocusApprovalOn] = useState<{ stage: string; changesOf?: string } | null>(null);
  const showApproval = useCallback((id: string, changesOf?: string) => {
    openStage(id);
    setFocusApprovalOn({ stage: id, changesOf });
  }, [openStage]);
  useEffect(() => {
    if (!focusApprovalOn || focusApprovalOn.stage !== stageId) return;
    const timer = window.setTimeout(() => {
      const changes = focusApprovalOn.changesOf
        ? document.querySelector<HTMLDetailsElement>(`[data-approval-changes="${CSS.escape(focusApprovalOn.changesOf)}"]`)
        : null;
      if (changes) {
        changes.open = true;
        changes.scrollIntoView({ behavior: 'smooth', block: 'start' });
        changes.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
        setFocusApprovalOn(null);
        return;
      }
      const targets = [...document.querySelectorAll<HTMLElement>('[data-approval-target]')];
      const el = targets.find((x) => x.querySelector('[data-reapprove-now]') || x.querySelector('input[type="checkbox"]:not(:checked)')) ?? targets[0];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const control = el.querySelector<HTMLElement>('[data-reapprove-now]') ?? el.querySelector<HTMLElement>('input[type="checkbox"]') ?? el;
        control.focus({ preventScroll: true });
      }
      setFocusApprovalOn(null);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [focusApprovalOn, stageId]);
  // Stages whose approval was declined on their current text (L-347): drawn "declined" on the rail.
  const declinedStages = useMemo(() => declinedByStage(context.declined ?? {}), [context.declined]);
  // Each stage's current version number, for a decline on an earlier one (L-488).
  const headNumbers = useMemo(
    () => Object.fromEntries(Object.entries(stageBundles).flatMap(([id, b]) => (b?.versions.length ? [[id, b.versions.at(-1)!.version_number]] : []))),
    [stageBundles]
  );
  // Review links sent from this project (28 Nov, L-348): read again whenever the log moves, since a
  // reviewer's answer arrives as an event.
  const [reviews, setReviews] = useState<ReviewRequest[]>([]);
  // Review links already recorded as given this session, so a second copy records nothing (L-496).
  const recordedReviewLinks = useRef(new Set<string>());
  // The stage's current version when each review was answered, from its event (L-496).
  const answeredWhile = useMemo(() => {
    const out: Record<string, number> = {};
    for (const e of events ?? []) {
      const p = e.payload as { review_id?: unknown; current_version_number?: unknown } | null;
      if (e.type === 'review_answered' && typeof p?.review_id === 'string' && typeof p.current_version_number === 'number') out[p.review_id] = p.current_version_number;
    }
    return out;
  }, [events]);
  const reloadReviews = useCallback(async () => {
    try {
      setReviews(await listReviewRequests(project.id));
    } catch {
      /* the panel shows what it last read */
    }
  }, [project.id]);
  const eventCount = events?.length ?? 0;
  useEffect(() => {
    void reloadReviews();
  }, [reloadReviews, eventCount]);
  // A stage left with only the user's approval is "awaiting approval", never done (L-406).
  const progress = useMemo(() => progressSummary(template, state, reapprove, approvalPendingIds), [template, state, reapprove, approvalPendingIds]);
  // "12 done · 1 left open · 0 to go" rather than "12 done · 1 to go" on a
  // finished project: a stage moved past is named for what it is.

  // 0-based position of the stage on screen. Read twice — by the stage header
  // and by the narrow-viewport bar — so it is derived once.
  const stageIndex = template.stages.findIndex((s) => s.id === stage?.id);

  const stageVersionList = useMemo(
    () => (stage ? stageBundles[stage.id]?.versions ?? [] : []),
    [stage, stageBundles]
  );
  const headVersion = useMemo(() => stageVersionList.at(-1) ?? null, [stageVersionList]);
  // An earlier version of this stage on screen (L-410): approving, and sending for review, wait for the current one.
  const viewedOlder = useMemo(() => {
    const shown = stageVersionList.find((v) => v.id === activeVersionId);
    return shown && headVersion && shown.id !== headVersion.id ? { shown: shown.version_number, current: headVersion.version_number } : null;
  }, [stageVersionList, activeVersionId, headVersion]);
  // What an approval asked for anywhere would be given from (L-437): the version on screen must be the one
  // it records, and a stage waiting for its recheck is approved only once its text is updated and checked.
  const onScreen = useMemo(
    () => (stage ? { stageId: stage.id, shown: (stageVersionList.find((v) => v.id === activeVersionId) ?? headVersion)?.version_number ?? null } : null),
    [stage, stageVersionList, activeVersionId, headVersion]
  );
  // The stage whose version Go is writing or checking now (L-460), set once Go's loop is read below.
  const goCheckingStageRef = useRef<string | null>(null);
  /** The stage Go's running step is writing, if any: its approval waits for the new version (L-489). */
  const goWritingStageRef = useRef<string | null>(null);
  const approvalBlockFor = useCallback(
    (where: { stageId?: string; criterionId?: string; versionId?: string }): ApprovalBlock | null => {
      const sid = where.stageId ?? template.stages.find((s) => s.exit_criteria.some((c) => c.id === where.criterionId))?.id;
      if (!sid) return null;
      const st = state.stages[sid];
      const staleReason = st?.status === 'stale' && project.status !== 'finalized' ? shownCheckText(locale, plainReason(st.stale?.reason)) : null;
      // The approval is recorded on the stage's current version. A control drawn for another one (a question Go
      // asked of v9 with v10 now current, a label drawn before the last save) records nothing (L-488), unless the
      // versions between kept its exact text.
      const versions = stageBundles[sid]?.versions ?? [];
      const head = versions.at(-1);
      const current = head?.version_number ?? 0;
      const named = where.versionId ? versions.find((v) => v.id === where.versionId) : undefined;
      const asked = where.versionId && head && where.versionId !== head.id && !approvalStandsOn(versions, where.versionId, head) ? named?.version_number ?? 0 : undefined;
      // A check of the stage is running, the page's or Go's: the approval waits for what it says (L-460).
      const checking = (stageEvaluation.evaluating && sid === stage?.id) || goCheckingStageRef.current === sid;
      // A change the user recorded and has not decided holds approvals from the first stage it names on (L-505).
      const changeWaiting = project.status === 'finalized' ? [] : changeHolds(template.stages, sid, context.changeWaiting);
      return approvalBlocker({ stageId: sid, current, staleReason, checking, goWriting: goWritingStageRef.current === sid, ...(asked !== undefined ? { asked } : {}), ...(changeWaiting.length ? { changeWaiting } : {}) }, onScreen);
    },
    [template, state, project.status, locale, stageBundles, onScreen, stageEvaluation.evaluating, stage?.id, context.changeWaiting]
  );
  const approvalBlockText = useCallback(
    (b: ApprovalBlock) =>
      approvalBlockLabel(b, (id) => {
        const s = template.stages.find((x) => x.id === id);
        return s ? stageText(locale, template.key, s, 'label') : id;
      }, t),
    [locale, template, t]
  );
  // The reader and the exports read the version chosen on the page, when it is an earlier one (L-382).
  const selectedForReader = useMemo(() => {
    const chosen = stageVersionList.find((v) => v.id === activeVersionId);
    if (!stage || !chosen || !headVersion || chosen.id === headVersion.id) return null;
    return { stageLabel: stage.label, version: chosen.version_number, current: headVersion.version_number, stageId: stage.id };
  }, [stage, stageVersionList, activeVersionId, headVersion]);
  // The whole project, every version of every stage: the full record exports this whatever is open (L-415).
  // Version links are full addresses, so a copy, a Word file or a Markdown file opens them from outside (L-449).
  // What each version read of the earlier stages, so the handoff and print name the version it was made from (L-493).
  const [reads, setReads] = useState<Record<string, { stage: string; id: string; number: number }[]>>({});
  // The last ten of each stage: the current one and any recent one chosen in the reader, in one bounded query.
  const readIds = useMemo(() => Object.values(bundles ?? {}).flatMap((b) => (b?.versions ?? []).slice(-10).map((v) => v.id)).sort().join(','), [bundles]);
  useEffect(() => {
    if (!readIds) return;
    Promise.resolve().then(() => readVersionsOf(readIds.split(','))).then(setReads).catch(() => setReads({}));
  }, [readIds]);
  const exportBase = useMemo(
    () => ({ project, template, state, events: events ?? [], stages: bundles ?? {}, evaluations: evaluations ?? {}, origin: typeof window === 'undefined' ? undefined : window.location.origin, reads }),
    [project, template, state, events, bundles, evaluations, reads]
  );
  const readerBundle = useMemo(() => {
    const base = exportBase;
    if (!selectedForReader || !stage) return base;
    const own = base.stages[stage.id];
    if (!own) return base;
    return { ...base, stages: { ...base.stages, [stage.id]: { ...own, versions: own.versions.filter((v) => v.version_number <= selectedForReader.version), latest_version: own.versions.at(-1)?.version_number } } };
  }, [exportBase, selectedForReader, stage]);
  // Each stage's current version number, for links to saved versions (L-381).
  const currentVersions = useMemo(
    () => Object.fromEntries(Object.entries(stageBundles).flatMap(([id, b]) => (b?.versions.length ? [[id, b.versions.at(-1)!.version_number]] : []))) as Record<string, number>,
    [stageBundles]
  );
  // A link to a saved version (`?stage=…&v=…`, L-381) opens that stage at that version, once. The request is
  // kept until the stage and that version are on the page, and applied after the resets a stage or head change
  // makes (1 Dec production pass: "open v2" in a printed record opened the stage at its current v4).
  const linkedVersion = useRef<{ stageId: string; version: number } | null | undefined>(undefined);
  useEffect(() => {
    if (linkedVersion.current !== undefined || typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    const wantStage = q.get('stage');
    const wantV = Number(q.get('v'));
    linkedVersion.current = wantStage && wantV && template.stages.some((s) => s.id === wantStage) ? { stageId: wantStage, version: wantV } : null;
    if (linkedVersion.current && wantStage !== stageId) setViewingStageId(wantStage === state.current_stage_id ? null : wantStage);
  }, [template, stageId, state.current_stage_id]);
  // An earlier version on the page says its own approval, never the current one's (L-377, 29 Nov, Sean's
  // Copper Fern: "Opening historical v1 showed the v1 text beside the stage's v3 approval status").
  const viewedLine = useMemo(() => {
    const viewed = stageVersionList.find((v) => v.id === activeVersionId);
    if (!viewed || !headVersion || viewed.id === headVersion.id) return null;
    const ticked = Object.entries(project.manual_check_versions ?? {}).filter(([id]) => project.manual_checks?.[id]).map(([, v]) => v as string);
    return viewedVersionLine({ viewed, current: headVersion, events: events ?? [], tickedOn: ticked, currentAwaits: Boolean(reapprove[stageId]) || approvalPendingIds.has(stageId), stages: template.stages });
  }, [stageVersionList, activeVersionId, headVersion, project.manual_check_versions, project.manual_checks, events, reapprove, stageId, approvalPendingIds]);
  // Which version people already received (26 Nov, L-289).
  const sharedByStage = useMemo(() => sharedVersions(events ?? []), [events]);
  const sentBehind = useMemo(
    () =>
      sentSuperseded({
        events: events ?? [],
        stageOrder: template.stages.map((st) => st.id),
        versions: Object.fromEntries(Object.entries(stageBundles).map(([id, b]) => [id, b?.versions ?? []])),
      }),
    [events, template.stages, stageBundles]
  );
  // Each stage's version as the project is finished, kept on the finish (L-289).
  const finishedVersions = useCallback(
    () =>
      Object.fromEntries(
        template.stages.flatMap((st) => {
          const v = stageBundles[st.id]?.versions.at(-1);
          return v ? [[st.id, { id: v.id, number: v.version_number }]] : [];
        })
      ),
    [template.stages, stageBundles]
  );
  // After an export: "Sent this? Record it", on the stage the document comes from.
  const [askSentOn, setAskSentOn] = useState<string | null>(null);
  // Share or hand off (L-484): the stage and purpose the dialog is open for.
  const [shareOn, setShareOn] = useState<{ stageId: string; purpose: 'deliver' | 'correct' } | null>(null);
  // 25 Oct (Sean: "It would help if the screen automatically brought the user
  // to newly generated content"): a new version on the stage on screen is
  // brought into view — not while the user is typing, and not on opening.
  const seenHead = useRef<string | null>(null);
  useEffect(() => {
    const key = stage && headVersion ? `${stage.id}:${headVersion.id}` : null;
    const prev = seenHead.current;
    seenHead.current = key;
    if (!key || !prev || prev === key || prev.split(':')[0] !== key.split(':')[0]) return;
    const typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (typing) return;
    document.querySelector<HTMLElement>(`[data-stage-work="${stage!.id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [stage, headVersion]);
  // A new version on this stage is what the page shows next, not an older
  // pill left selected (13 Oct, Sean's PINE pack: Go read the new 98-word
  // version while the page still showed the 159-word one).
  // The stage's head changes with the stage too: a version the timeline asked for is shown, once.
  useEffect(() => {
    setActiveVersionId(openVersionRef.current);
    openVersionRef.current = null;
  }, [headVersion?.id]);
  // The version a link asked for, once its stage and versions are on the page (after the resets above).
  useEffect(() => {
    const want = linkedVersion.current;
    if (!want || want.stageId !== stageId) return;
    const version = stageVersionList.find((v) => v.version_number === want.version);
    if (!version) return;
    linkedVersion.current = null;
    setActiveVersionId(version.id);
  }, [stageId, stageVersionList]);
  const shownEvaluation = evaluations?.[activeVersionId ?? headVersion?.id ?? ''];
  // Whether this user may simulate a failed check: asked once, of a route that checks ADMIN_USER_IDS (4 Nov).
  const [canSimulate, setCanSimulate] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { data } = await createBrowserClient().auth.getSession();
        const token = data.session?.access_token;
        if (!token) return;
        const res = await fetch('/api/admin/can-simulate', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (live && res.ok) setCanSimulate(Boolean((await res.json())?.allowed));
      } catch {
        // No switch, then: it is a test aid, never part of the work.
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  // The last check that ran, on an earlier version, while this one has none that did (4 Nov).
  const earlierEvaluation = lastCompletedCheck(stageVersionList, evaluations, activeVersionId ?? headVersion?.id);
  // The version shown was re-confirmed by Go after a change, though the full check last ran earlier (L-317):
  // said as such, so "not checked yet" is not read beside a stage marked complete.
  const reconfirmedShown = useMemo(
    () => reconfirmationOf(events ?? [], stageId, activeVersionId ?? headVersion?.id, stageVersionList),
    [events, stageId, activeVersionId, headVersion?.id, stageVersionList]
  );

  // A stage's unsaved edits belong to that stage.
  useEffect(() => {
    setDirtyState(null);
    setConfirmingRegenerate(false);
  }, [stage?.id]);

  const manualIds = useMemo(
    () => new Set((stage?.exit_criteria ?? []).filter((c) => c.check === 'manual').map((c) => c.id)),
    [stage]
  );

  const handleTransition = useCallback(
    async (
      option: TransitionOption,
      note?: string,
      /**
       * The accepted recommendation this move acted on (FR-02).
       *
       * Only set when the user pressed Accept on a `stage_transition`
       * recommendation. Pressing Advance on the transition bar leaves it null,
       * which is correct: nothing proposed that move, and recording a proposal
       * that did not happen would be worse than recording none.
       */
      proposalId?: string,
      /** Finishing early: what was still open, kept on the finish as its caveats. */
      caveats?: OutstandingItem[]
    ) => {
      if (!stage || busy) return;
      setBusy(true);
      setTransitionError(null);
      // Once the move itself is written, a later failure is not "nothing was
      // changed": saying so invited a retry that recorded the move twice.
      let recorded = false;
      try {
        // Finishing early touches no stage: the stage stays as it is, open
        // work stays open, and the finish says what was not done (26 Oct).
        if (option.kind === 'finish' && option.early) {
          const fresh = await appendEvent({
            type: 'project_finalized',
            stage_id: stage.id,
            reason: note || 'Finished early with what I had.',
            payload: { early: true, caveats: caveats ?? [], versions: finishedVersions() },
          });
          recorded = true;
          setViewingStageId(null);
          onPatchProject({ status: 'finalized', stage: projectState(template, fresh).current_stage_id });
          return;
        }
        // PM-13: moving on with the stage's requirements met completes it;
        // moving on without them ("Continue anyway") leaves it open. The
        // legacy stage_completed is no longer written.
        const type =
          option.kind === 'skip'
            ? 'stage_skipped'
            : option.kind === 'return'
              ? 'stage_returned'
              : evaluation.canAdvance
                ? 'stage_marked_complete'
                : 'stage_advanced';

        // The stage's own head version is the evidence of completion; the
        // database checks it belongs to this stage (20260927000000).
        // The head version — or, for a long-form stage, a snapshot of the
        // finished manuscript saved now (A2). One function for every path
        // that completes a stage.
        const evidenceId =
          type === 'stage_marked_complete'
            ? await stageEvidence({ template, stage, bundles: stageBundles, project, appendStageVersion })
            : undefined;

        // Record what this stage concluded before leaving it. Later stages
        // generate against this summary, so writing it at completion — rather
        // than recomputing at every call — means a subsequent edit upstream
        // cannot silently rewrite the context a downstream draft was given.
        if ((type === 'stage_marked_complete' || type === 'stage_advanced') && setStageSummary) {
          const summary = summariseStageContent(stage, stageContentForSummary(template, stage, stageBundles));
          if (summary) await setStageSummary(stage.id, summary).catch(() => {});
        }
        // ...and the figures it established, so later stages quote them
        // instead of working them out again (1 Oct, item 32). Read from the
        // stage's own text; never a reason the move fails.
        if (type === 'stage_marked_complete' && setStageFigures) {
          const figures = await readStageFigures(project, stage, stageBundles[stage.id]?.versions.at(-1), stageBundles[stage.id]?.artifact?.key_figures);
          if (figures) await setStageFigures(stage.id, figures).catch(() => {});
        }

        let fresh = await appendEvent({
          type,
          stage_id: stage.id,
          to_stage_id: option.toStageId ?? undefined,
          reason: note,
          proposal_id: proposalId ?? null,
          ...(evidenceId ? { payload: { evidence_version_id: evidenceId } } : {}),
          // What the stage held when it was left open, so that closing it
          // later on something else can flag the stages after it.
          ...(type === 'stage_advanced' && stageBundles[stage.id]?.versions.at(-1)
            ? { payload: { left_version_id: stageBundles[stage.id]!.versions.at(-1)!.id } }
            : {}),
        }).catch((e) => {
          if (e instanceof EventRecordedError) recorded = true;
          throw e;
        });
        recorded = true;

        // PM-14: finishing the project is its own event, separate from the
        // last stage — the project can be finished with stages left open.
        if (option.kind === 'finish') {
          const checked = objectiveCheckRef.current;
          fresh = await appendEvent({
            type: 'project_finalized',
            stage_id: stage.id,
            reason: note,
            // What the deliverable scored against the objective when the user
            // finished, if they asked. The record of "finished" says how well.
            payload: {
              // Which version of each stage the finished work is (26 Nov, L-289).
              versions: finishedVersions(),
              // Approvals still to give, so the list can say it was closed with them pending (L-377).
              ...((() => {
                const open = userQueue({ template, state, outstanding, bundles: stageBundles, manualChecks: context.manualChecks, routine: project.routine_decisions, blocked: blockedStageIds }).filter((q) => q.kind === 'approval');
                return open.length ? { open_approvals: open.map((q) => `${q.stageLabel}: ${q.text}`.slice(0, 300)) } : {};
              })()),
              ...(checked
                ? {
                    objective_check: {
                      alignment: checked.alignment.score,
                      clarity: checked.clarity.score,
                      drift: checked.drift.score,
                      completeness: checked.completeness?.status ?? null,
                    },
                  }
                : {}),
            },
          });
        }

        setViewingStageId(null);

        // projects.stage is a denormalised cursor for the list view; the event
        // log stays the record.
        const moved = projectState(template, fresh).current_stage_id;
        // Finishing the last stage finishes the project (PM-03). It used to
        // record the stage and change nothing else, so the page looked exactly
        // as it did before the click and the button seemed dead.
        if (option.kind === 'finish') onPatchProject({ status: 'finalized', stage: moved });
        else if (moved !== project.stage) onPatchProject({ stage: moved });
      } catch (e) {
        if (recorded) {
          setTransitionError(
            option.kind === 'finish' && !(e instanceof EventRecordedError)
              ? t('wsa.recordedNotFinished')
              : t('wsa.recordedNoCatchUp')
          );
          onReload?.();
          return;
        }
        // Was swallowed: the bar did not await this, so a failed insert became
        // an unhandled rejection and the click looked like it did nothing.
        setTransitionError(
          e instanceof Error && e.message
            ? t('wsa.failedRetryWhy', { message: e.message })
            : t('wsa.failedRetry')
        );
      } finally {
        setBusy(false);
      }
    },
    [stage, busy, project, template, onPatchProject, setStageSummary, setStageFigures, stageBundles, evaluation, appendEvent, appendStageVersion, onReload, t, finishedVersions, context.manualChecks, outstanding, state, blockedStageIds]
  );

  /** PM-13: mark the current stage blocked, or lift the block. */
  const setBlocked = useCallback(
    async (block: { kind: BlockKind; kinds?: BlockKind[]; reason: string } | null) => {
      if (!stage) return;
      setTransitionError(null);
      try {
        await appendEvent(block
          ? {
              type: 'stage_blocked', stage_id: stage.id, reason: block.reason,
              payload: {
                block_kind: block.kind,
                ...(block.kinds && block.kinds.length > 1 ? { block_kinds: block.kinds } : {}),
                inputs_at_block: stageInputs(project, stageBundles[stage.id]?.versions.at(-1)?.id),
              },
            }
          : { type: 'stage_unblocked', stage_id: stage.id });
        setBlocking(false);
      } catch (e) {
        setTransitionError(e instanceof Error && e.message ? t('wsa.failedWhy', { message: e.message }) : t('wsa.failed'));
      }
    },
    [stage, appendEvent, project, stageBundles, t]
  );

  /**
   * PM-13: finish a stage without leaving it — or finish one that was left
   * open earlier. Continue already completes a stage whose requirements are
   * met; this is the same event with no move, for the user who wants to record
   * "done" and stay, or come back and close a stage they moved past.
   */
  /** C5: a done stage, back to in progress without moving the cursor. */
  const reopenStage = useCallback(async () => {
    if (!stage) return;
    setTransitionError(null);
    try {
      await appendEvent({ type: 'stage_reopened', stage_id: stage.id });
    } catch (e) {
      setTransitionError(e instanceof Error && e.message ? t('wsa.failedWhy', { message: e.message }) : t('wsa.failed'));
    }
  }, [stage, appendEvent, t]);

  // What a user's close of a stage records beside its version: the later stages already written from it
  // (`read_by`, L-409) and the drafts in progress written before it, which it reopens (`written_before`).
  const closingPayload = useCallback((id: string, evidenceId: string | undefined) => {
    if (!evidenceId) return {};
    const readBy = writtenFrom(template, stageBundles, id, evidenceId);
    const before = writtenBefore(template, stageBundles, state, id, evidenceId);
    return { payload: { evidence_version_id: evidenceId, ...(readBy.length ? { read_by: readBy } : {}), ...(before.length ? { written_before: before } : {}) } };
  }, [template, stageBundles, state]);

  // The version a stage is closed on is checked first when nothing has checked it (L-409, a client's
  // Ticket Stamp: Manuscript was finished on v4 and went on saying "Checked v1 · v4 not yet checked"):
  // by Mark complete, and by the tick that closes a stage left open (3 Dec second pass).
  // An approval the check of its version held (L-428): checking, or what the check said.
  const [heldApproval, setHeldApproval] = useState<{ criterionId: string; version: number; checking?: boolean; says?: string; upstream?: UpstreamOpen[]; overCheck?: boolean } | null>(null);
  // The last approval press that recorded nothing, for the control that was pressed to say why (L-506).
  const [refusedApproval, setRefusedApproval] = useState<RefusedApproval | null>(null);
  useEffect(() => setHeldApproval(null), [stageId]);

  const checkHeadFirst = useCallback(async () => {
    if (!stage) return;
    const shown = stageBundles[stage.id]?.versions.at(-1);
    const e = shown ? evaluations?.[shown.id] : undefined;
    // Not a review or an assessment: its rows' decisions are what closes it, and a check reads a deferred row
    // as missing work (3 Dec second pass, Ticket Stamp: "Four of the ten rows are marked deferred"), as Go's
    // own check of a repair already knows (L-409).
    const byRows = stage.renderer === 'review' || stage.renderer === 'assess';
    if (shown?.content.trim() && (!e || isFailedEvaluation(e)) && stage.renderer !== 'long_form' && stage.renderer !== 'outline' && !byRows && stageEvaluation.evaluate) {
      await stageEvaluation.evaluate().catch(() => undefined);
    }
  }, [stage, stageBundles, evaluations, stageEvaluation]);

  const markComplete = useCallback(async (evidence?: string) => {
    if (!stage) return;
    setTransitionError(null);
    try {
      if (!evidence) await checkHeadFirst();
      // The version just approved, when there is one: the page's copy hasn't caught up with it (8 Nov).
      const evidenceId = evidence ?? await stageEvidence({ template, stage, bundles: stageBundles, project, appendStageVersion });
      await appendEvent({ type: 'stage_marked_complete', stage_id: stage.id, ...closingPayload(stage.id, evidenceId) });
    } catch (e) {
      setTransitionError(e instanceof Error && e.message ? t('wsa.failedWhy', { message: e.message }) : t('wsa.failed'));
    }
  }, [stage, template, stageBundles, project, appendStageVersion, appendEvent, t, checkHeadFirst, closingPayload]);

  useEffect(() => {
    let live = true;
    getLatestTemplate(template.key)
      .then((latest) => {
        if (live) setLatestTemplate(latest && latest.version > template.version ? latest : null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [template.key, template.version]);

  const upgradeTemplate = useCallback(async () => {
    if (!latestTemplate || !stage) return;
    setUpgrading(true);
    setTransitionError(null);
    try {
      // The event first: the log records the re-pin, and a failed patch after
      // it leaves an honest trail rather than a silent change.
      await appendEvent({
        type: 'template_upgraded',
        stage_id: stage.id,
        payload: {
          from_template_id: project.workflow_template_id,
          from_version: template.version,
          to_template_id: latestTemplate.id,
          to_version: latestTemplate.version,
        },
      });
      onPatchProject({ workflow_template_id: latestTemplate.id });
    } catch (e) {
      setTransitionError(e instanceof Error && e.message ? t('wsa.upgradeWhy', { message: e.message }) : t('wsa.upgrade'));
    } finally {
      setUpgrading(false);
    }
  }, [latestTemplate, stage, project.workflow_template_id, template.version, onPatchProject, appendEvent, t]);

  const reopenProject = useCallback(async () => {
    if (!stage) return;
    try {
      await appendEvent({ type: 'project_reopened', stage_id: stage.id });
    } finally {
      onPatchProject({ status: 'active' });
    }
  }, [stage, onPatchProject, appendEvent]);

  /**
   * The recommendations surface — FR-13, FR-09, FR-01.
   *
   * Takes the pure exit-criteria `evaluation` (which is what guarantees a
   * workflow recommendation on every stage) and the stored model evaluation
   * (which supplies the contextual half where one has been paid for). Browsing
   * an earlier stage disables it for the same reason it disables generation and
   * evaluation: acting on a stage you are only looking at is never what was
   * meant.
   */
  const reloadRecommendations = useProjectStore((s) => s.reloadRecommendations);
  // Changes waiting on a "which takes priority?" answer, shown on every stage (16 Oct, NORTHSTAR-2).
  const recommendationRows = useProjectStore((s) => s.recommendations);
  const upsertRecommendation = useProjectStore((s) => s.upsertRecommendation);
  const heldChanges = useMemo(() => pendingChanges(recommendationRows), [recommendationRows]);
  const [resumeChange, setResumeChange] = useState<PendingChange | null>(null);
  const [pendingShown, setPendingShown] = useState<string | null>(null);
  const takeResume = useCallback(() => setResumeChange(null), []);
  /**
   * L-93: "Apply it anyway" on a Go step that kept the record under the
   * routine-decision policy. The change is held like any change waiting on a
   * priority answer, and the usual question opens in the side chat on its stage.
   */
  const applyAnyway = useCallback(
    (step: { stage_id: string | null; params?: Record<string, unknown> | null }) => {
      const kept = keptConflictsOf(step.params);
      if (!kept || !step.stage_id) return;
      const stageId = step.stage_id;
      void holdPendingChange({
        projectId: project.id, userId: project.user_id, stageId,
        stageLabel: template.stages.find((s) => s.id === stageId)?.label ?? stageId,
        instruction: kept.instruction,
        conflicts: kept.conflicts.map((c) => ({ ...c, from_request: false })),
      }).then((row) => {
        upsertRecommendation(row);
        const held = pendingChanges([row])[0];
        if (!held) return;
        setViewingStageId(stageId === state.current_stage_id ? null : stageId);
        setChatOpen(true);
        setResumeChange(held);
      }, () => undefined);
    },
    [project.id, project.user_id, template.stages, upsertRecommendation, state.current_stage_id, setChatOpen]
  );
  const tools = useStageTools({
    project, stage: stage ?? null, headVersion, appendStageVersion, onRecorded: reloadRecommendations,
    // A long-form stage's text lives in its chapters, not in a version.
    fallbackContent: stage?.renderer === 'long_form' ? stageContentForSummary(template, stage, stageBundles) : '',
  });
  // PM-22: every "apply" after a critique goes through one path.
  // A table stage is revised as rows by the generator that drafted it; sent
  // through the text revision it came back as prose and the table was lost.
  const tableRevision = useMemo(
    () =>
      stage && rendererHoldsItems(stage.renderer)
        ? {
            stage,
            // The chapters as saved, not this page's copy (25 Oct).
            request: async (instruction: string) =>
              generationRequest(project, template, state, await freshOrPage(template, stage, stageBundles, project.id), stage, headVersion?.content ?? '', instruction),
          }
        : undefined,
    [stage, project, template, state, stageBundles, headVersion]
  );
  // The reviser reads what the stage's writer read (6 Dec, L-452).
  const applyDigest = useCallback(
    () => (stage ? buildStageDigest(template, state, project, stageBundles, stage.id) : undefined),
    [stage, template, state, project, stageBundles]
  );
  const applyFindings = useApplyFindings({ project, stage, headVersion, appendStageVersion, table: tableRevision, digest: applyDigest });
  // --- side-chat answers as a few actions (1 Oct, items 13, 15, 34) -------------
  const headItems = useMemo(() => parseItems(headVersion?.content) ?? [], [headVersion]);
  const suggestReplyActions = useCallback(
    async (question: string, reply: string, signal: AbortSignal, role?: RoleFields) => {
      if (!stage) return [];
      const schema = itemSchemaFor(stage);
      const res = await api.suggestActions(
        {
          // The role the reply was thought in, else the stage's own (L-481).
          inputs: { ...inputsForStage(project, stage), ...(role ?? {}) },
          stage_label: stage.label,
          other_stages: template.stages.filter((s) => s.id !== stage.id).map((s) => s.label),
          // Another list or review stage the user's own question names: its rows may be proposed (L-481).
          other_tables: namedStageTables(template.stages, stage.id, question, (id) => stageBundles[id]?.versions.at(-1)?.content),
          question,
          reply,
          table: rendererHoldsItems(stage.renderer)
            ? {
                item_label: schema.itemLabel,
                fields: schema.fields.map((f) => ({ key: f.key, label: f.label })),
                // Only what a change proposed from the chat may set: not a tool's
                // status, and not one that says something was actually carried out.
                statuses: proposableStatuses(schema)
                  .map((s) => ({ value: s.value, label: s.label, requires_reason: Boolean(s.requiresReason) })),
                rows: headItems.map((item) =>
                  Object.fromEntries(Object.entries(item).filter(([k, v]) => typeof v === 'string' && k !== 'status_source')) as Record<string, string>
                ),
              }
            : null,
          model: project.model,
        },
        signal
      );
      return res.actions;
    },
    [stage, project, headItems, template.stages, stageBundles]
  );
  const previewReplyRows = useCallback(
    (action: ReplyAction) => {
      const other = targetStage(template.stages, action);
      if (other) return previewRowAction(parseItems(stageBundles[other.id]?.versions.at(-1)?.content) ?? [], { ...action, kind: 'add_rows' }, itemSchemaFor(other)).changes;
      return stage ? previewRowAction(headItems, action, itemSchemaFor(stage)).changes : [];
    },
    [stage, headItems, template.stages, stageBundles]
  );
  const runReplyAction = useCallback(
    // `from` names where the action came from when it is not the side chat: a Challenge, a Reframe, a Self-audit.
    async (action: ReplyAction, from?: string, role?: RoleRecord) => {
      if (!stage || !appendStageVersion) return;
      if (action.kind === 'record_facts') {
        // The facts the user gave in the chat become the project's record,
        // with where they came from (6 Oct, email 4). The change check then
        // reopens what relied on the facts as they were. What is already on
        // record is not recorded again, and a new value supersedes the fact it
        // replaces (Sean, 14 Oct, SUMMIT: eight facts stored three times).
        const ref = { stage_id: stage.id, via: from ?? 'side chat' };
        const plan = planFactRecording(action.facts ?? [], project.facts);
        await recordFacts(
          project,
          plan.insert.map((f) => ({ statement: f.statement, subject: f.subject || null, kind: f.kind ?? 'fact', source_kind: 'chat' as const, source_ref: f.reported ? { ...ref, reported: true } : ref }))
        );
        for (const { old, fact } of plan.supersede) await supersedeFact(project, old, fact.statement, ref, 'chat');
        await onReload?.();
        return;
      }
      if (action.kind === 'revise') {
        // One finding, the ordinary apply path: previewed before it is saved.
        await applyFindings.apply(
          [{ id: `chat-${Date.now()}`, category: from ?? 'Side chat', summary: action.label, suggested_change: action.instruction ?? '' }],
          { showFirst: true, source: from ?? 'the side chat' }
        );
        return;
      }
      if (action.kind === 'add_rows_to') {
        // Rows for another stage the user named, added undecided to its current list as a new version (L-481).
        const other = targetStage(template.stages, action);
        if (!other) throw new Error(tr('wserr.noChange'));
        const { items: rows, changes: added } = previewRowAction(parseItems(stageBundles[other.id]?.versions.at(-1)?.content) ?? [], { ...action, kind: 'add_rows' }, itemSchemaFor(other));
        if (!added.length) throw new Error(tr('wserr.noChange'));
        await appendStageVersion(other.id, other.label, {
          content: serializeItems(rows),
          source_operation: 'chat_rows',
          instruction: action.label,
          model: project.model,
          mode: project.mode,
          change_summary: `From ${from ?? 'the side chat'} on ${stage.label}: ${action.label} (${added.length} new row${added.length === 1 ? '' : 's'}).`,
          ...(role ? { role } : {}),
        });
        return;
      }
      const { items, changes } = previewRowAction(headItems, action, itemSchemaFor(stage));
      if (!changes.length) throw new Error(tr('wserr.noChange'));
      await appendStageVersion(stage.id, stage.label, {
        content: serializeItems(items),
        source_operation: 'chat_rows',
        instruction: action.label,
        model: project.model,
        mode: project.mode,
        change_summary: `From ${from ?? 'the side chat'}: ${action.label} (${changes.length} row${changes.length === 1 ? '' : 's'}).`,
        ...(role ? { role } : {}),
      });
    },
    [stage, appendStageVersion, applyFindings, headItems, project, onReload, template.stages, stageBundles]
  );

  const critiquePoints = useMemo(
    () => (tools.commentary ? pointsFromCommentary(tools.commentary.text) : []),
    [tools.commentary]
  );

  const recommendations = useRecommendations({
    project,
    template,
    stage,
    stageEvaluation: evaluation,
    blocked: Boolean(stage && state.stages[stage.id]?.status === 'blocked'),
    headVersion,
    storedEvaluation: shownEvaluation,
    modelRecommendation: stageEvaluation.recommendation,
    onModelRecommendationConsumed: stageEvaluation.dismissRecommendation,
    appendStageVersion,
    /**
     * Accepting a "move on to X" recommendation performs the move, and the
     * event records which proposal it acted on.
     *
     * This is the one path in the product where a model's suggestion leads to
     * a change of application state, so it is the path FR-02 is about. It uses
     * the ordinary transition machinery — same event type, same summary write,
     * same cursor patch — and adds only the citation, because a proposal-driven
     * advance is not a different kind of advance.
     */
    onAcceptTransition: async (proposalId: string) => {
      const move = transitions.find((t) => t.kind === 'advance' || t.kind === 'finish');
      if (move) await handleTransition(move, undefined, proposalId);
    },
    table: tableRevision,
    digest: applyDigest,
    enabled: isCurrent && events !== null,
    elsewhere: outstandingOther,
  });

  // Stages the user skipped: no record of theirs holds a later one up (L-490).
  const skippedStageIds = useMemo(() => new Set(Object.entries(state.stages).filter(([, st]) => st?.status === 'skipped').map(([id]) => id)), [state.stages]);
  const handleToggleManual = useCallback(
    async (id: string, checked: boolean, reason?: string, onStageId?: string, versionId?: string, opts?: { overCheck?: boolean; decision?: boolean; keptStepIds?: string[]; upstreamAnyway?: boolean }): Promise<boolean> => {
      // The stage the approval belongs to. Go's card can ask for one while
      // another stage is on the page, and the tick used to be stamped with the
      // viewed stage's version (12 Nov).
      // A criterion ticked with no stage named belongs to its own stage, not to whichever one is open (L-437).
      const at = onStageId ?? template.stages.find((s) => s.exit_criteria.some((c) => c.id === id))?.id ?? stageId;
      // Nothing is approved that is not on screen as the version it records, that waits for its recheck
      // (L-437, a client's Maple Annex: Go's pinned "Approve and resume" approved v3 while v2 was read), or
      // whose check is running (L-460).
      // Every refusal below is kept for the control that was pressed (L-506): Go's card asks from any stage.
      const refuse = (why: string, anyway: RefusedApproval['anyway'] = null, version?: { id: string; version_number: number }) => {
        if (checked) setRefusedApproval({ stageId: at, criterionId: id, versionId: version?.id ?? null, version: version?.version_number ?? null, why: why.replace(/\.$/, ''), anyway });
        return false;
      };
      if (checked) {
        const block = approvalBlockFor({ stageId: at, versionId });
        if (block) {
          setTransitionError(t('ap.notOnScreen', { what: approvalBlockText(block) }));
          return refuse(approvalBlockText(block), null, stageBundles[at]?.versions.at(-1));
        }
      }
      // Always the current version: the gate above refused a press drawn for any other (L-488).
      const versions = stageBundles[at]?.versions ?? [];
      const target = versions.at(-1);
      const targetStage = getStage(template, at);
      const evaluationOf = (vid: string) => useProjectStore.getState().evaluations?.[vid] ?? evaluations?.[vid];
      // An approval is given on a version a check has read (L-428 for a restore; L-460 for every version, a
      // client's Maple fixture: Apply made Final handoff v6 and it was approved, unchecked, eight seconds
      // later). Ticked with no check of that version, the check runs first; what it finds holds the approval
      // until the user gives it anyway, on purpose. A chosen option is the decision, not the text's approval.
      if (checked && target && targetStage && target.content.trim() && !ROWS_DECIDED.has(targetStage.renderer) && !opts?.overCheck && !opts?.decision && needsCheckBeforeApproval(evaluationOf(target.id), target)) {
        // Only the current version of the stage on screen can be checked from here.
        if (at !== stageId || target.id !== versions.at(-1)?.id || !stageEvaluation.evaluate) {
          setTransitionError(t('ap.notOnScreen', { what: t('ap.checkFirst', { n: target.version_number }) }));
          return refuse(t('ap.checkFirst', { n: target.version_number }), null, target);
        }
        setHeldApproval({ criterionId: id, version: target.version_number, checking: true });
        await stageEvaluation.evaluate().catch(() => undefined);
        const says = checkHoldsApproval(evaluationOf(target.id), targetStage, target.id);
        if (says) {
          setHeldApproval({ criterionId: id, version: target.version_number, says });
          return refuse(t('ap.refusedCheck', { n: target.version_number, says }), 'check', target);
        }
        setHeldApproval(null);
      } else if (checked && target && targetStage) {
        // Checked already, and the check found problems: given only on purpose, whichever control asked (7 Dec
        // production pass: Go's "Approve and resume" on Final handoff v8 was saved "over its check" with no choice
        // shown; the box holds the same way, with Fix it first / Approve anyway).
        const says = heldByItsCheck(evaluationOf(target.id), targetStage, target, opts);
        if (says) {
          setHeldApproval({ criterionId: id, version: target.version_number, says });
          if (at === stageId) showApproval(at);
          return refuse(t('ap.refusedCheck', { n: target.version_number, says }), 'check', target);
        }
      }
      // An earlier record it rests on still awaits approval (L-490, a client's Alder Park: Final release packet v4 was
      // approved while Draft release packet v3 waited, and nothing said so). Held, as a check's findings hold it: Fix
      // it first, or Approve anyway, recorded with what was still open. A chosen option is the decision, not the text's.
      const upstreamOpen = checked && target && !opts?.decision
        ? upstreamAwaiting(template, at, stageBundles, useProjectStore.getState().project ?? project, skippedStageIds)
        : [];
      if (upstreamOpen.length && !opts?.upstreamAnyway) {
        setHeldApproval({ criterionId: id, version: target!.version_number, upstream: upstreamOpen, ...(opts?.overCheck ? { overCheck: true } : {}) });
        if (at === stageId) showApproval(at);
        else setTransitionError(t('cl.heldUpstream', { n: target!.version_number, records: upstreamWords(upstreamOpen).join(', ') }));
        return refuse(t('ap.refusedUpstream', { n: target!.version_number, records: upstreamWords(upstreamOpen).join(', ') }), 'upstream', target);
      }
      // From the store's latest copy, as commitCriterion does: a tick built on
      // this render's \`project\` wiped an approval Go had committed since (2 Nov,
      // prod: "This list matches the requirements I gave" vanished after three
      // later ticks, and Requirements could never close again).
      const latest = useProjectStore.getState().project ?? project;
      const manual_checks = { ...(latest.manual_checks ?? {}), [id]: checked };
      // Which version the approval was given on (19 Oct): the one asked about when Go's question named
      // it (L-363), else the current one. The text is left exactly as approved (L-364, 29 Nov, Sean's
      // Silver Fen: a status-only version moved his v1 approval onto v2); views show the decision
      // from the record where the record says it is pending (`withRecordedDecision`).
      const head = target?.id;
      const others = Object.fromEntries(Object.entries(latest.manual_check_versions ?? {}).filter(([k]) => k !== id));
      // Who approved which version, and when, kept for good (L-377), with the check it rests on or the
      // exception it is given under (L-461). Written first and awaited: the database refuses an approval
      // with neither, and a refused approval is not ticked (it was patched first and the event left to fail
      // unseen).
      if (checked && head && target) {
        const criterion = targetStage?.exit_criteria.find((c) => c.id === id);
        const record = targetStage ? approvalCheckRecord({ evaluation: evaluationOf(head), version: target, stage: targetStage, overCheck: opts?.overCheck, decision: opts?.decision }) : null;
        if (!record) {
          setTransitionError(t('ap.notOnScreen', { what: t('ap.checkFirst', { n: target.version_number }) }));
          return refuse(t('ap.checkFirst', { n: target.version_number }), null, target);
        }
        // The earlier records this approval approves, at the versions the approved version read (L-480).
        const covers = criterion ? approvalCovers(template, at, criterion.label, (await getInputsUsed(head).catch(() => null))?.read_versions) : [];
        try {
          await appendEvent({
            type: 'approval_given', stage_id: at, actor: 'user',
            payload: { criterion_id: id, version_id: head, version_number: target.version_number, label: (criterion?.label ?? '').slice(0, 300), ...record, ...(reason ? { note: reason.slice(0, 300) } : {}), ...(covers.length ? { covers } : {}), ...(opts?.keptStepIds?.length ? { kept_step_ids: opts.keptStepIds } : {}), ...(upstreamOpen.length ? { upstream_open: upstreamOpen.map(({ stage_id, version_number }) => ({ stage_id, version_number })) } : {}) },
          });
        } catch (e) {
          const message = asError(e, t('wsa.failed')).message;
          setTransitionError(t('ap.notOnScreen', { what: message.replace(/\.$/, '') }));
          // A newer version this page had not seen (10 Dec, Oak Hall: saved in another tab): read the stage again, so
          // the controls speak of the version the database refused for.
          if (/is no longer current/.test(message)) void onReload?.();
          return refuse(message, null, target);
        }
        // An earlier answer that gave this approval in words is replaced by it, not left to outrank it (L-480).
        // The store keeps the facts beside the project, not on it (8 Dec hand pass: read from the stored project,
        // there were none, and an approving answer on a Willow rebuild stayed live after the approval it gave).
        const facts = useProjectStore.getState().facts.length ? useProjectStore.getState().facts : (project.facts ?? []);
        const replaced = approvalAnswersReplaced(currentFacts(facts), template, id, (sid) => (stageBundles[sid]?.versions.length ?? 0) > 0);
        if (replaced.length) {
          void Promise.all(replaced.map((f) => retireFact(f, `${REPLACED_BY_APPROVAL}${targetStage?.label ?? at} v${target.version_number}.`).catch(() => undefined))).then(() => onReload?.());
        }
      }
      onPatchProject({ manual_checks, manual_check_versions: checked && head ? { ...others, [id]: head } : others });
      if (checked) setRefusedApproval((r) => (r?.criterionId === id ? null : r));
      // Approved with a major finding open: the reason goes on the decision trail.
      if (checked && reason) {
        void recordDecision(project.id, project.user_id, {
          decision_type: 'finalize', version_id: head ?? null, rationale: reason,
          metadata: { approval: id, open_major_findings: openMajorFindings(outstanding).map((r) => r.id) },
        }).catch(() => undefined);
      }

      // Ticking the last required box on a stage that was left open closes
      // it. The tick is the user's declaration, so the event is theirs
      // (actor 'user'); the cursor stays where it is. The patch is flushed
      // first so a reload never shows a completed stage with an unticked box.
      // Only for the stage on the page: its context is the one in hand. Another
      // stage's approval is Go's to act on when it resumes.
      if (at !== stageId) return true;
      if (!checked || !tickClosesStage(template, state, stageId, { ...context, manualChecks: manual_checks })) return true;
      setTransitionError(null);
      try {
        await flushProject();
        // Approved on a version nothing has checked: checked before the stage closes on it.
        await checkHeadFirst();
        const evidenceId = stage
          ? await stageEvidence({ template, stage, bundles: stageBundles, project, appendStageVersion })
          : undefined;
        await appendEvent({ type: 'stage_marked_complete', stage_id: stageId, ...closingPayload(stageId, evidenceId) });
      } catch (e) {
        setTransitionError(e instanceof Error && e.message ? t('wsa.notClosedWhy', { message: e.message }) : t('wsa.notClosed'));
      }
      return true;
    },
    [project, onPatchProject, template, state, stageId, stage, context, flushProject, stageBundles, appendEvent, appendStageVersion, t, outstanding, checkHeadFirst, closingPayload, stageEvaluation, evaluations, approvalBlockFor, approvalBlockText, onReload, skippedStageIds]
  );

  // "Routine decisions" (5 Oct). Written through before the event, because the
  // database re-reads the column on every commit Go makes under it.
  const setRoutineDecisions = useCallback(
    async (value: RoutineDecisions) => {
      onPatchProject({ routine_decisions: value });
      try {
        await flushProject();
        await appendEvent({ type: 'routine_policy_changed', stage_id: stageId, payload: { routine_decisions: value } });
      } catch (e) {
        setTransitionError(e instanceof Error && e.message ? t('wsa.routineWhy', { message: e.message }) : t('wsa.routine'));
      }
    },
    [onPatchProject, flushProject, appendEvent, stageId, t]
  );

  // "Web access" (20 Oct): the project's switch, written through before the
  // event, so a search that follows reads it on; only the user turns it.
  const setWebAccess = useCallback(
    async (value: 'on' | 'off') => {
      onPatchProject({ web_access: value });
      try {
        await flushProject();
        await appendEvent({ type: 'web_access_changed', stage_id: stageId, payload: { web_access: value } });
      } catch (e) {
        setTransitionError(e instanceof Error && e.message ? t('wsa.webWhy', { message: e.message }) : t('wsa.web'));
      }
    },
    [onPatchProject, flushProject, appendEvent, stageId, t]
  );

  // Approvals committed under the routine-decision policy on this stage, while
  // still ticked: what the check found, for the checklist (5 Oct).
  // Which version it was given on, when that is not the one shown (L-317: an approval reason written on
  // v3 read as the verdict on v4, which had two newer sources).
  const committedByPolicy = useMemo(() => {
    const out: Record<string, string> = {};
    const head = stageBundles[stageId]?.versions.at(-1);
    const numberOf = (id: unknown) => stageBundles[stageId]?.versions.find((v) => v.id === id)?.version_number;
    for (const e of events ?? []) {
      // An approval the user gave later is theirs, and says nothing of Go's commit (L-473, 7 Dec hand pass: the
      // user ticked Draft v4 and the box read "Committed under your routine-decision policy").
      if (e.type === 'approval_given' && e.stage_id === stageId && e.payload?.criterion_id) {
        delete out[String(e.payload.criterion_id)];
        continue;
      }
      const id = e.type === 'criterion_committed' && e.stage_id === stageId ? String(e.payload?.criterion_id ?? '') : '';
      if (!id || !project.manual_checks?.[id]) continue;
      const given = numberOf(e.payload?.evidence_version_id);
      const stale = head && given !== undefined && e.payload?.evidence_version_id !== head.id;
      out[id] = `${e.reason ?? ''}${stale ? ` ${t('cl.committedOn', { given, current: head.version_number })}` : ''}`;
    }
    return out;
  }, [events, stageId, project.manual_checks, stageBundles, t]);
  // A saved change to the brief reopens only what relied on it (5 Oct).
  // The stage a side-chat revision was applied to already carries the setup change that came with it (18 Nov).
  const revisedWith = useRef<{ stageId: string; at: number } | null>(null);
  // A decision whose option a fact change concerns is taken back (L-272): the
  // tick is written through before the event that reopens its stage.
  const setDecisionAside = useCallback(
    async (d: { factId: string; criterionId: string; stageId: string; because: string }) => {
      await handleToggleManual(d.criterionId, false, undefined, d.stageId);
      await flushProject();
      // The decision's fact goes into the history: read as current, a review asked
      // about the old choice after the user had made a new one (22 Nov, production pass).
      await retireFact(d.factId, `Set aside: it was made when the record said "${d.because}", which changed.`).catch(() => undefined);
      // Read again now: Go's next repair reads the store's facts, and the event only refreshes the log.
      await onReload?.();
    },
    [handleToggleManual, flushProject, onReload]
  );
  // Filled by the hook: sets a previewed change's decision aside without reading it as another change (L-483).
  const setAsideNow = useRef<((d: SetAsideDecision) => Promise<void>) | null>(null);
  const judgingChange = useBriefChange({
    project, template, state, bundles: stageBundles, stageId, appendEvent,
    enabled: project.status !== 'finalized' && events !== null, revisedWith,
    onDecisionSetAside: setDecisionAside, events, setAsideNow,
  });
  // A linked project updated from its original reopens what used the old copy (L-326).
  const referenceUpdated = useReferenceChange({ project, template, state, bundles: stageBundles, stageId, appendEvent });
  // A fact read against the folders' rules, and the stages a mismatch holds (L-280).
  useInheritedChecks({
    project, template, events, stageId: state.current_stage_id, appendEvent,
    enabled: project.status !== 'finalized' && !project.example_key && events !== null,
    onReload,
  });
  // Finished work written under folder rules that changed since: judged once per set of rules (L-281).
  useRequirementsRecheck({
    project, template, state, bundles: stageBundles, events, stageId: state.current_stage_id, appendEvent, refreshEvents,
    enabled: project.status !== 'finalized' && !project.example_key && events !== null,
  });
  // A task the work has moved past is closed with why, whoever saved the version (L-315).
  const upsertTask = useProjectStore((s) => s.upsertTask);
  useTaskReconcile({
    project, template, bundles: stageBundles, events: events ?? undefined, tasks: recommendations.tasks, upsertTask,
    enabled: events !== null && !project.example_key,
  });
  // What is still to do, one reading for every view of it: the panel, the finished screen, the status (L-315).
  const taskView = useMemo(() => currentTasks(recommendations.tasks, state), [recommendations.tasks, state]);
  // Written, checked, approved and still open in the world, when they differ (L-321).
  // The chapters now and the saved version that holds them, for a review's "Addressed in …" (L-479).
  const manuscriptNow = useMemo(() => {
    if (!stage || stage.renderer !== 'review') return null;
    const doc = deliverableDocument(template, stageBundles);
    if (!doc || doc.stage.renderer !== 'long_form') return null;
    const named = doc.version ? { stage: doc.stage, version: doc.version } : doc.named ?? null;
    return { stageId: named?.stage.id ?? doc.stage.id, n: named?.version.version_number ?? null, text: doc.text };
  }, [stage, template, stageBundles]);
  // Which draft a review of the chapters checked, and whether the chapters are still that text (L-478).
  const reviewChecked = useMemo(() => {
    if (!stage || stage.renderer !== 'review') return null;
    const doc = deliverableDocument(template, stageBundles);
    if (!doc || doc.stage.renderer !== 'long_form') return null;
    return reviewCurrency(template, stageBundles, doc.text).find((r) => r.stage.id === stage.id) ?? null;
  }, [stage, template, stageBundles]);
  const stageStatus = useMemo(
    () =>
      stage
        ? stageStatusSummary({
            stage, versions: stageVersionList,
            checkedVersionIds: new Set(Object.entries(evaluations ?? {}).filter(([, e]) => !isFailedEvaluation(e)).map(([id]) => id)),
            events: events ?? [], manualChecks: project.manual_checks, manualCheckVersions: project.manual_check_versions, actionable: taskView.actionable,
            // Which sections changed since the approval, and which stand (L-342).
            sections: (() => {
              const ids = stage.exit_criteria
                .filter((c) => c.check === 'manual' && c.authority !== 'delegable' && project.manual_checks?.[c.id])
                .map((c) => project.manual_check_versions?.[c.id])
                .filter((id): id is string => typeof id === 'string');
              return ids.length ? sectionsSinceApproval(stageVersionList, ids) : undefined;
            })(),
            // Every decline on record, also one a newer version has since moved past: "declined v5 · written v6" (L-348).
            declined: [...declinesOf(events ?? []).values()].filter((d) => d.stageId === stage.id && !approvalOutranks(d, project, stageVersionList)),
            // An approval of the user's that rests on no passing check of its version is said as that (L-461).
            checkNotes: approvalCheckNotes([stage], events ?? [], evaluations ?? {}, project.manual_check_versions, project.manual_checks, { [stage.id]: stageVersionList }),
            stages: template.stages,
            // Earlier records still awaiting approval (L-490).
            upstream: upstreamWords(upstreamAwaiting(template, stage.id, stageBundles, project, skippedStageIds)),
            // A correction accepted and not applied, or the user's change not taken up (L-505).
            holds: project.status === 'finalized' ? [] : recordHolds(stage.id, context.pendingCorrections, context.changeWaiting),
          })
        : null,
    [stage, stageVersionList, evaluations, events, project, taskView.actionable, context.declined, template, stageBundles, skippedStageIds, context.pendingCorrections, context.changeWaiting]
  );
  // Out of date, and what governs now (L-340): on the record itself, waiting or finished.
  const outdatedHere = useMemo(
    () => (stage ? outdatedRecord({ template, state, bundles: stageBundles, facts: project.facts, stageId: stage.id }) : null),
    [stage, template, state, stageBundles, project.facts]
  );
  // Versions any record names that the saved stages contradict, shown on open (L-341): this stage's first.
  const conflictsNow = useMemo(() => {
    const all = template.stages.filter((st) => !rendererHoldsItems(st.renderer)).flatMap((st) => versionConflicts(template, stageBundles, project, st.id));
    return stage ? [...all.filter((c) => c.stageId === stage.id), ...all.filter((c) => c.stageId !== stage.id)] : all;
  }, [template, stageBundles, project, stage]);
  const briefChange = useMemo(() => openBriefChange(events ?? [], state), [events, state]);
  const heldHereNow = useMemo(() => heldStages(project.inherited, events).get(stageId), [project.inherited, events, stageId]);
  // A commitments sign-off on a version that proposes none is recorded as not
  // applying to that version, with the words that show it (18 Nov, Sean,
  // Executive Search). Each version is looked at once; a failure leaves the
  // sign-off to the user.
  const commitmentsAsked = useRef(new Set<string>());
  useEffect(() => {
    if (!events || project.status === 'finalized' || project.example_key) return;
    for (const c of commitmentsToCheck(template, stageBundles, events, project.manual_checks ?? {})) {
      const key = `${c.criterionId}@${c.versionId}`;
      if (commitmentsAsked.current.has(key)) continue;
      commitmentsAsked.current.add(key);
      const inputs = inputsFrom(project);
      const supplied = [inputs.objective, inputs.constraints, inputs.context].filter(Boolean).join('\n\n');
      void api
        .agentCheckCommitments({ criterion: c.criterion, stage_label: c.stageLabel, content: c.content.slice(0, 400_000), supplied: supplied.slice(0, 200_000) })
        .then((r) =>
          appendEvent({
            type: 'criterion_not_applicable', stage_id: c.stageId, actor: 'system',
            reason: r.proposes ? 'This version may propose a new commitment: the sign-off stays yours.' : 'This version proposes no new commitment.',
            payload: { criterion_id: c.criterionId, version_id: c.versionId, quote: r.proposes ? '' : r.quote, applies: r.proposes },
          })
        )
        .catch(() => commitmentsAsked.current.delete(key));
    }
  }, [events, stageBundles, template, project, appendEvent]);
  // A reserved approval the brief's own words hand to Go, under "handle them for me"
  // (19 Nov, Sean, Equipment Replacement). Read once per brief; a hand-over is
  // recorded with the user's sentence that makes it, and they can take it back.
  const briefRead = useRef(new Set<string>());
  useEffect(() => {
    if (!events || project.status === 'finalized' || project.example_key || project.routine_decisions !== 'handle') return;
    const approvals = approvalsToRead(template, events, project.manual_checks ?? {});
    if (!approvals.length) return;
    const key = `${template.key}@${template.version}|${project.objective ?? ''}|${project.constraints ?? ''}|${(project.context ?? '').length}|${approvals.map((a) => a.id).join(',')}`;
    if (briefRead.current.has(key)) return;
    briefRead.current.add(key);
    const stageOf = new Map(template.stages.flatMap((st) => st.exit_criteria.map((c) => [c.id, st.id] as const)));
    void api
      .agentApprovalDelegated({ inputs: inputsFrom(project), approvals, delegation: delegationSentences(project) })
      .then(async (r) => {
        for (const a of r.approvals) {
          const at = stageOf.get(a.id);
          if (!at) continue;
          await appendEvent({
            type: LEFT_TO_GO, stage_id: at, actor: 'system',
            reason: 'Your brief leaves this to Go.',
            payload: { criterion_id: a.id, quote: a.quote, source: 'brief' },
          });
        }
      })
      .catch(() => briefRead.current.delete(key));
  }, [events, template, project, appendEvent]);
  // What was attached in the side chat, until the next message carries it (5 Nov).
  const forNextMessage = useRef<MessageAttachment[]>([]);
  // Where a dropped or pasted file lands (15 Nov): the side chat, or the stage column's data panel.
  const chatZone = useRef<HTMLDivElement | null>(null);
  const mainZone = useRef<HTMLElement | null>(null);
  // What a fact recorded from the chat may affect: offered, nothing reopened (5 Nov).
  const offeredChange = useMemo(() => proposedChange(events ?? []), [events]);
  const offeredImpact = useMemo(
    () => (offeredChange ? changeImpact({ template, state, bundles: stageBundles, project, shared: sharedByStage, entries: offeredChange.affected, was: offeredChange.was, now: offeredChange.now }) : null),
    [offeredChange, template, state, stageBundles, project, sharedByStage]
  );
  // The stages the user left as they were, still standing: said on the stage itself (L-483).
  const leftAsIs = useMemo(() => leftAsTheyAre(events ?? [], stageBundles), [events, stageBundles]);
  // The last step of the sequence, "Updated and checked", until dismissed.
  const [settledDismissed, setSettledDismissed] = useState<string | null>(null);
  const settled = useMemo(() => {
    const found = settledChange(events ?? [], state, Date.now());
    return found && found.event.created_at !== settledDismissed ? found : null;
  }, [events, state, settledDismissed]);
  // What became of each stage the change reopened: its version, who made it, what its check found (4 Nov).
  const settledOutcomes = useMemo(
    () =>
      settled
        ? changeOutcomes(
            settled.stageIds,
            settled.event.created_at,
            template.stages,
            (id) => stageBundles[id]?.versions ?? [],
            evaluations,
            (id) => context.openRows?.[id]?.length ?? 0,
            new Set((events ?? []).filter((e) => e.type === 'stage_marked_complete' && e.actor === 'system' && typeof e.payload?.evidence_version_id === 'string').map((e) => e.payload!.evidence_version_id as string))
          )
        : [],
    [settled, template, stageBundles, evaluations, context, events]
  );

  // A version the user saved themselves that states values the facts do not
  // (10 Oct, Sean: restoring the Wednesday draft left the facts on Thursday).
  const [factReconcile, setFactReconcile] = useState<{ stageId: string; how: string; changes: FactChange[] } | null>(null);
  const offerFactUpdates = useCallback(
    (how: string, before: string, after: string) => {
      if (!stage) return;
      const changes = factChangesFromRevision({ facts: project.facts, instruction: '', before, after });
      setFactReconcile(changes.length ? { stageId: stage.id, how, changes } : null);
      // A change of meaning is found by a small AI check and added when it comes back (L-72).
      const stageId = stage.id;
      void withMeaningChanges(changes, { facts: project.facts, instruction: '', before, after, model: project.model }, (req) => api.revisionFacts(req)).then(
        (all) => all.length > changes.length && setFactReconcile({ stageId, how, changes: all })
      );
    },
    [stage, project.facts, project.model]
  );

  const saveContent = useCallback(
    async (content: string) => {
      if (!stage || !appendStageVersion) return;
      const before = headVersion?.content ?? '';
      await appendStageVersion(stage.id, stage.label, {
        content,
        source_operation: 'stage_edit',
        model: project.model,
        mode: project.mode,
        change_summary: 'Edited by hand.',
      });
      offerFactUpdates('Your edit', before, content);
    },
    [stage, appendStageVersion, project.model, project.mode, headVersion?.content, offerFactUpdates]
  );

  // 12 Nov: a finding the user deferred with a note is read against that note
  // once it is saved. On the training plan the note was the answer ("There are
  // no additional absences to account for"), and the row went on counting as
  // unmet. When the note answers the finding, the row is marked settled, with
  // "Keep it open instead" beside it, and the note becomes a fact of the
  // project so every later stage reads it. A note that only postpones changes
  // nothing. Best effort: a failed read leaves the row as the user saved it.
  const readOwnNotes = useCallback(
    async (before: readonly StageItem[], after: readonly StageItem[]) => {
      if (!stage || !appendStageVersion || effectiveRenderer(stage) !== 'review') return;
      const schema = itemSchemaFor(stage);
      const was = new Map(before.map((r) => [r.id, r]));
      const mine = carriedRows(after, schema, !rowsRequired(stage)).filter((r) => {
        const old = was.get(r.id);
        return r.status_source === 'user' && (r.reason ?? '').trim() && !keptOpen(r) && (old?.status !== r.status || (old?.reason ?? '') !== (r.reason ?? ''));
      });
      if (!mine.length) return;
      const label = stage.short_label || stage.label;
      const items = mine.slice(0, 12).map((r) => ({ id: `${stage.id}::${r.id}`, stage: label, text: carriedText(r).slice(0, 2_400), note: (r.reason ?? '').trim().slice(0, 1_400) }));
      const { statements, factOf } = userStatements(project.facts);
      const verdict = await api.agentSettles({ inputs: inputsFrom(project), items, statements, model: project.model }).catch(() => null);
      const marks = settleMarks(verdict?.settled, items, factOf);
      const content = withMarks(serializeItems([...after]), stage.id, marks);
      if (!content) return;
      await appendStageVersion(stage.id, stage.label, {
        content, source_operation: 'stage_edit', model: project.model, mode: project.mode,
        change_summary: describeSettled(marks, () => label), base_content: serializeItems([...after]),
      });
      // The note is the user's answer: on record as a fact, once.
      const have = new Set((project.facts ?? []).filter((f) => !f.retired_at).map((f) => f.statement));
      const facts = marks
        .filter((m) => m.source === 'note')
        .map((m) => {
          const row = mine.find((r) => r.id === m.rowId);
          return row ? rowAnswerAsFact(carriedText(row), label, (row.reason ?? '').trim(), { stage_id: stage.id, row_id: row.id }) : null;
        })
        .filter((f): f is NonNullable<typeof f> => Boolean(f) && !have.has(f!.statement));
      if (facts.length) await recordFacts(project, facts);
      setActiveVersionId(null);
      await onReload?.();
    },
    [stage, appendStageVersion, project, onReload]
  );

  const saveItems = useCallback(
    async (items: StageItem[]) => {
      const before = parseItems(headVersion?.content) ?? [];
      await saveContent(serializeItems(items));
      void readOwnNotes(before, items).catch(() => undefined);
    },
    [saveContent, readOwnNotes, headVersion?.content]
  );

  // Look the rows up in OpenAlex (1 Oct, item 12). The rows come back
  // unsaved; the user reads what was found and saves.
  const lookupItems = useCallback(
    async (items: StageItem[]) => {
      const schema = itemSchemaFor(stage!);
      // Found, then read: what PromptMaster can check itself, it checks (5 Oct).
      const result = await lookupAndVerify(project, items, schema);
      if (!result) return { items, message: 'There is nothing named to look up yet.' };
      return { items: result.items, message: `${result.message} Review, then save.` };
    },
    [stage, project]
  );

  const proposeItems = useCallback(
    async (items: StageItem[]) => {
      const schema = itemSchemaFor(stage!);
      const asked = proposeTargets(items, schema).length;
      const result = await proposeStatuses({ project, items, schema });
      return { items: result.items, message: proposeSummary(result.applied.length, asked) };
    },
    [stage, project]
  );

  // An Assess stage's batch (25 Oct): judged on the scale, then saved as the
  // table with the new rows appended. The rows are the record; nothing else moves.
  // 15 Nov (Sean): a paste of any size is judged a batch at a time, each batch
  // saved as it lands, and what could not be reached is kept for "Assess the remaining N".
  // Any Assess stage's paste, judged and saved on that stage: the one on screen,
  // or a reopened one Apply and continue is about to close (16 Nov).
  // 26 Nov (L-284): one judge per stage at a time, the page or Go, and the run's
  // progress kept outside the renderer (`assess-lock`). Stopped when the page goes.
  const pageAssessKeys = useRef(new Set<string>());
  useEffect(() => {
    const keys = pageAssessKeys.current;
    return () => {
      for (const key of keys) stopAssess(key);
    };
  }, []);
  const assessFor = useCallback(
    async (
      target: StageDefinition,
      startHead: string,
      { text, scale, existing, batch }: { text: string; scale: AssessScale; existing: StageItem[]; batch?: string }
    ) => {
      if (!appendStageVersion) throw new Error(t('assess.failedUnknown'));
      const key = assessKey(project.id, target.id);
      const controller = new AbortController();
      if (!claimAssess(key, 'page', controller)) {
        throw new Error(assessRunFor(key)?.by === 'go' ? t('assess.busyGo') : t('assess.busyPage'));
      }
      pageAssessKeys.current.add(key);
      let head = startHead;
      let model = project.model;
      let lastId: string | undefined;
      try {
        const run = await assessPaste({
          text,
          existing,
          batch,
          signal: controller.signal,
          onProgress: (judged, left) => reportAssess(key, 'page', judged, left),
          call: async (chunk, already, opts) => {
            const res = await api.assessBatch(
              {
                inputs: inputsFrom(project),
                digest: buildStageDigest(template, state, project, stageBundles, target.id),
                scale: scaleForRequest(scale),
                text: chunk,
                stage_hint: target.entry_prompt_hint ?? '',
                already,
                ...(opts?.rejudge ? { rejudge: true } : {}),
                model: project.model,
                web_access: webAccessOf(project),
              },
              controller.signal
            );
            await keepFound(project, res, { stageId: target.id });
            model = res.model_used || model;
            return res;
          },
          save: async (items, pending, added) => {
            const content = serializeAssessment(scale, items, pending);
            if (content === head) return;
            const created = await appendStageVersion(target.id, target.label, {
              content,
              source_operation: 'assess_batch',
              model,
              mode: project.mode,
              change_summary: `Assessed ${added} item${added === 1 ? '' : 's'}.${pending ? ` ${pending.count || 'Some'} more kept to assess.` : ''}`,
              base_content: head,
            });
            if (created && typeof created === 'object' && 'id' in created) lastId = String((created as { id: unknown }).id);
            head = content;
          },
        });
        return { run, lastId };
      } finally {
        releaseAssess(key, 'page');
        pageAssessKeys.current.delete(key);
      }
    },
    [appendStageVersion, project, template, state, stageBundles, t]
  );

  const assessBatch = useCallback(
    async (args: { text: string; scale: AssessScale; existing: StageItem[]; batch?: string }) => {
      if (!stage) throw new Error(t('assess.failedUnknown'));
      const { run } = await assessFor(stage, headVersion?.content ?? '', args);
      setActiveVersionId(null);
      const said: string[] = run.webQueries.map((query) => t('assess.searched', { query }));
      if (run.stopped) said.unshift(run.added ? t('assess.stoppedSaved', { n: run.added }) : t('assess.stoppedNone'));
      else said.unshift(run.added ? t('assess.added', { n: run.added }) : t('assess.none'));
      if (run.alreadyIn) said.push(t('assess.alreadyIn', { n: run.alreadyIn }));
      if (run.ungraded) said.push(t('assess.ungraded', { n: run.ungraded }));
      if (run.cut && run.pending) said.push(t('assess.cutKept'));
      else if (run.pending) said.push(run.pending.count ? t('assess.pendingKept', { count: run.pending.count }) : t('assess.pendingKeptSome'));
      return { said: said.join(' '), keepText: run.stopped && !run.added && !run.pending };
    },
    [stage, assessFor, headVersion?.content, t]
  );
  const assessRunKey = stage?.renderer === 'assess' ? assessKey(project.id, stage.id) : null;
  // The Outreach parts and their save, for an outreach stage's renderer (26 Nov).
  const outreachContext = useOutreachContext({ template, bundles: stageBundles, project, appendStageVersion });
  const assessRun = useAssessRun(assessRunKey);
  const stopAssessRun = useCallback(() => {
    if (assessRunKey) stopAssess(assessRunKey);
  }, [assessRunKey]);

  const restore = useCallback(
    async (versionId: string) => {
      if (!stage || !restoreStageVersion) return;
      const before = headVersion?.content ?? '';
      const restored = stageVersionList.find((v) => v.id === versionId);
      await restoreStageVersion(stage.id, versionId);
      setActiveVersionId(null);
      if (restored) offerFactUpdates(`The version you restored (v${restored.version_number})`, before, restored.content);
    },
    [stage, restoreStageVersion, headVersion?.content, stageVersionList, offerFactUpdates]
  );

  /**
   * The artifact this stage writes into.
   *
   * The project-level `artifact` is only a legitimate answer for a project whose
   * one artifact has no stage at all — the single-output shape. A thirteen-stage
   * project's `artifact` is whichever row happened to sort first, so falling
   * back to it on a stage that has no artifact yet would materialise a drafting
   * outline onto the research question's row.
   */
  const stageArtifact =
    (stage ? stageBundles[stage.id]?.artifact : null) ??
    (artifact && !artifact.stage_id ? artifact : null);

  const startingForm = useMemo(() => defaultOutlineForm(template, project), [template, project]);
  const deriveOutline = useCallback(
    (form?: 'full' | 'compact') => deriveOutlineItems(template, state, stageBundles, { form: form ?? startingForm }),
    [template, state, stageBundles, startingForm]
  );
  const forms = useMemo(() => outlineForms(template), [template]);
  const formOfOutline = useCallback((items: { id: string }[]) => formOfItems(template, items), [template]);

  /**
   * The stage an approved outline is written *for* — the one that will draft it.
   *
   * For a derived outline this is the stage the panel already sits on, so the
   * two coincide. For Book's explicit Outline stage it is a later stage
   * entirely, and writing `long_form` onto the outline stage's own artifact
   * would leave drafting reporting "0 of 0 sections" with an approval sitting
   * in the event log saying otherwise.
   */
  const draftingStage = useMemo(() => {
    const id = draftingStageId(template);
    return id ? getStage(template, id) : null;
  }, [template]);

  const materialiseOutline = useCallback(
    async (_version: ArtifactVersion, doc: OutlineDocument) => {
      // The approved outline lives in artifact_versions; drafting reads
      // artifacts.long_form. Approving has to cross that gap, and the merge
      // keeps every section already written — approving a revised outline must
      // not cost prose that has been generated and paid for.
      const destination = draftingStage ?? stage;
      if (!destination) throw new Error(tr('wserr.noDrafting'));

      // Only an artifact filed under the drafting stage. The project-level
      // row (no stage) is never the manuscript of a staged workflow, and before
      // a reload the stage's bundle can still be empty. A derived outline keeps
      // the manuscript on its own outline row, so that is where it goes.
      const existing = stageBundles[destination.id]?.artifact ?? null;
      const derivedHere = outlineStageFor(template)?.id === destination.id;
      const target =
        existing ??
        (derivedHere
          ? await ensureOutlineArtifact(project.id, project.user_id, destination.id)
          : ensureStageArtifact
            ? await ensureStageArtifact(destination.id, destination.label)
            : null);
      if (!target) throw new Error(tr('wserr.noPlace'));

      await materialiseOutlineInto(doc, target);
      onReload?.();
    },
    [draftingStage, stage, stageBundles, template, project.id, project.user_id, ensureStageArtifact, onReload]
  );

  // --- Go mode (B4, PM-17 … PM-20) ------------------------------------------------
  // After a stage event the run caused, the log is re-read and the list-view
  // cursor follows it, exactly as a transition-bar click does.
  const reloadAfterAgent = useCallback(async () => {
    const fresh = await refreshEvents();
    setViewingStageId(null);
    const moved = projectState(template, fresh).current_stage_id;
    if (moved !== project.stage) onPatchProject({ stage: moved });
  }, [refreshEvents, project.stage, template, onPatchProject]);

  const deliverableDone = useMemo(
    () => completionSummary(template, state, context).deliverableDone,
    [template, state, context]
  );

  // The buttons on the current stage's page, for Go to name (2 Oct, item 10).
  // Filled in further down, once the stage bar's own actions are built.
  const controlsRef = useRef<StageControl[] | null>(null);

  // Go's answer path records a decline the way the stage's Decline does (L-347); defined below.
  const declineRef = useRef<((criterionId: string, stageId: string, by: string, note: string) => Promise<void>) | null>(null);
  // And an approval given there, as the checklist's Approve gives it (Cobalt hand pass, 29 Nov).
  const approveRef = useRef<((criterionId: string, stageId: string, note: string, versionId?: string) => Promise<void>) | null>(null);
  const decideRef = useRef<((criterionId: string, stageId: string, choice: string) => Promise<void>) | null>(null);
  // What the page says instead of approving from Go's question (L-437/L-438), read before the answer is recorded.
  const refusalRef = useRef<((criterionId: string, stageId: string, versionId?: string) => string | null) | null>(null);
  /** The last answer refused for the version on screen: it no longer says so once another version is open (L-458). */
  const lastRefusal = useRef<string | null>(null);
  const go = useGoLoop({
    project,
    template,
    state,
    changeJudging: judgingChange,
    declineApproval: (criterionId, onStageId, by, note) => declineRef.current?.(criterionId, onStageId, by, note) ?? Promise.resolve(),
    approveApproval: (criterionId, onStageId, note, versionId) => approveRef.current?.(criterionId, onStageId, note, versionId) ?? Promise.resolve(),
    decideApproval: (criterionId, onStageId, choice) => decideRef.current?.(criterionId, onStageId, choice) ?? Promise.resolve(),
    approvalRefusal: (criterionId, onStageId, versionId) => refusalRef.current?.(criterionId, onStageId, versionId) ?? null,
    // Go works the stage the project is on, never one the user is browsing.
    stage: getStage(template, state.current_stage_id),
    unsavedRows: stage && stage.renderer === 'review' && dirtyState?.dirty ? { stageId: stage.id, save: dirtyState.save } : null,
    bundles: stageBundles,
    context,
    stageEvaluation: evaluateStage(template, state.current_stage_id, context),
    latestEvaluation: evaluations?.[stageBundles[state.current_stage_id]?.versions.at(-1)?.id ?? ''] ?? null,
    approvedOutline,
    deliverableDone,
    enabled: Boolean(appendStageVersion) && events !== null,
    appendStageVersion,
    recordStageEvaluation,
    setStageSummary,
    setStageFigures,
    reloadEvents: reloadAfterAgent,
    // A routine approval Go committed under the policy (5 Oct): the box is
    // ticked from the latest checks, and saved before the next move reads it.
    // The version it was checked against is the one approved (L-117): until
    // 26 Oct none was recorded, so Go's approvals read as "version unknown".
    commitCriterion: async (stageId: string, criterionId: string, versionId?: string) => {
      const current = useProjectStore.getState().project;
      const latest = current?.manual_checks ?? project.manual_checks ?? {};
      const on = versionId ?? useProjectStore.getState().stages[stageId]?.versions.at(-1)?.id;
      const versions = current?.manual_check_versions ?? project.manual_check_versions ?? {};
      onPatchProject({ manual_checks: { ...latest, [criterionId]: true }, ...(on ? { manual_check_versions: { ...versions, [criterionId]: on } } : {}) });
      await flushProject();
    },
    // Q2e (9 Oct, production replay): Go went back and rewrote Method while
    // "I approve this analysis plan" stayed ticked from the plan it replaced.
    // Going back clears the reserved approvals of the stage it goes back to.
    reopenApprovals: async (criterionIds: string[]) => {
      const latest = useProjectStore.getState().project?.manual_checks ?? project.manual_checks ?? {};
      const cleared = Object.fromEntries(Object.entries(latest).filter(([id]) => !criterionIds.includes(id)));
      if (Object.keys(cleared).length === Object.keys(latest).length) return;
      onPatchProject({ manual_checks: cleared });
      await flushProject();
    },
    events: events ?? [],
    loadEvents: () => listWorkflowEvents(project.id),
    onRefresh: onReload,
    getControls: () => controlsRef.current,
  });
  // A refused answer said "You are reading v1": once another version or stage is open, that is no longer so (7 Dec
  // hand pass, L-458). Only that notice is cleared; any other error of Go's stays until dismissed.
  const shownKey = onScreen ? `${onScreen.stageId}:${onScreen.shown ?? ''}` : '';
  const { error: goError, dismissError: dismissGoError } = go;
  useEffect(() => {
    if (goError && lastRefusal.current && goError === lastRefusal.current) dismissGoError();
    lastRefusal.current = null;
    // Only a change of what is on screen clears it, never the refusal itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownKey]);
  // Read by every approval control through `approvalBlockFor` (L-460).
  goCheckingStageRef.current = stageBeingChecked(go.steps.at(-1));
  goWritingStageRef.current = stageBeingWritten(go.steps.at(-1));

  /**
   * 13 Oct (Sean, email 1): "return to a stage, supply changes, and run Go
   * again". The reopened stage is closed on its new version when its
   * requirements hold — which reopens the work after it for a recheck — or
   * handed to Go to finish with the user's changes kept; then Go carries on
   * from where the project is, rechecking what the change affected first.
   *
   * Every reopened stage, not only the one open on screen (21 Oct, production:
   * Output was reopened and changed, Apply and continue was pressed on Summary,
   * and Output stayed "Reopened" after Go had finished).
   */
  /** The user takes the offered change up: the stages it names are reopened, with why, and Go updates them. */
  const takeOfferedChange = useCallback(async (offer: ProposedChange, chosen?: readonly ImpactStage[], left?: readonly ImpactStage[]) => {
    setTransitionError(null);
    try {
      const take = chosen ?? offer.affected;
      // A decision that rested on the old value is set aside only for a stage the user chose to update (L-483).
      for (const d of offer.setAside ?? []) {
        if (take.some((a) => a.stage_id === d.stageId)) await setAsideNow.current?.(d).catch(() => undefined);
      }
      const kept = (left ?? []).map((a) => ({
        stage_id: a.stage_id, reason: a.reason,
        ...(a.quote ? { quote: a.quote } : {}), ...(a.version_id ? { version_id: a.version_id } : {}), ...(a.version_number ? { version_number: a.version_number } : {}),
      }));
      await appendEvent({
        type: 'brief_changed', stage_id: offer.stageId, reason: kept.length ? 'Update the stages chosen; leave the rest as they are' : 'Update the work with what was recorded',
        payload: {
          field: 'facts', kind: 'fact', presentation_only: false, affected: take.map((a) => ({ stage_id: a.stage_id, reason: a.reason })), takes_up: offer.at,
          ...(kept.length ? { not_updated: kept, now_facts: offer.now ?? [] } : {}),
        },
      });
      await go.applyAndContinue();
    } catch (e) {
      setTransitionError(e instanceof Error && e.message ? t('wsa.failedWhy', { message: e.message }) : t('wsa.failed'));
    }
  }, [appendEvent, go, t]);
  const keepOfferedChange = useCallback(
    (offer: ProposedChange) => appendEvent({
      type: 'brief_change_dismissed', stage_id: offer.stageId, reason: 'Kept on record only',
      // Everything it may affect is left as it is, by the user, and said so wherever those stages are read (L-483).
      payload: {
        change_at: offer.at, stage_ids: [],
        not_updated: offer.affected.map((a) => ({ stage_id: a.stage_id, reason: a.reason, ...(a.version_id ? { version_id: a.version_id } : {}), ...(a.version_number ? { version_number: a.version_number } : {}) })),
        now_facts: offer.now ?? [],
      },
    }),
    [appendEvent]
  );

  const continueWork = useCallback(async () => {
    setTransitionError(null);
    try {
      for (const s of reopenedStages(template, state)) {
        // 16 Nov, hand pass: Apply and continue closed a reopened Assess stage
        // with 8 pasted profiles not judged yet, and the shortlist was drafted
        // without them. What is left is judged first; if some still cannot be
        // reached, the stage stays open with "Assess the remaining N".
        let assessedId: string | undefined;
        const head = stageBundles[s.id]?.versions.at(-1)?.content ?? '';
        const left = leftToAssess(s.renderer, head);
        if (left) {
          const { run, lastId } = await assessFor(s, head, { text: left.text, scale: left.scale, existing: left.items, batch: left.batch });
          if (run.pending) continue;
          assessedId = lastId;
        }
        const ev = evaluateStage(template, s.id, context);
        if (ev.canAdvance) {
          // The stage on the page, changed by the user: its version is checked before it closes (L-409).
          if (s.id === stageId && !assessedId) await checkHeadFirst();
          const evidenceId = assessedId ?? (await stageEvidence({ template, stage: s, bundles: stageBundles, project, appendStageVersion }));
          await appendEvent({ type: 'stage_marked_complete', stage_id: s.id, ...closingPayload(s.id, evidenceId) });
        } else {
          const unmet = ev.unmet.filter((c) => c.blocking).map((c) => c.label).join('; ');
          await appendEvent({
            type: 'brief_changed',
            stage_id: s.id,
            reason: `Reopened and handed to Go to finish`,
            payload: {
              kind: 'reopened',
              affected: [{ stage_id: s.id, reason: `You reopened ${s.label} and changed it. Finish it keeping every change you made${unmet ? `, so that: ${unmet}` : ''}.` }],
            },
          });
        }
      }
      // Go runs from where the user is: no jump to the current stage (17 Oct,
      // Sean: "I gotta go press authorize in summary"). `update`, not `go`:
      // the button promises the work is carried on, which Guided would not do.
      await go.applyAndContinue();
    } catch (e) {
      setTransitionError(e instanceof Error && e.message ? t('wsa.failedWhy', { message: e.message }) : t('wsa.failed'));
    }
  }, [template, state, context, stageBundles, project, appendStageVersion, appendEvent, go, t, assessFor, stageId, checkHeadFirst, closingPayload]);

  // Where a blocked approval takes the reviewer (L-437): the stage at its current version and its approval,
  // or, for a stage waiting for its recheck, the recheck itself.
  // Given on purpose over what held it, from where it was refused (L-506): the check's words go on the record.
  const approveRefusedAnyway = useCallback(
    (r: RefusedApproval) => r.anyway
      ? handleToggleManual(r.criterionId, true, r.anyway === 'check' ? `Approved over the check: ${r.why}.` : undefined, r.stageId, r.versionId ?? undefined, r.anyway === 'check' ? { overCheck: true } : { upstreamAnyway: true })
      : Promise.resolve(false),
    [handleToggleManual]
  );
  // A refusal speaks of the version it was for; a newer one on the stage retires it.
  const refusedNow = refusedApproval && (!refusedApproval.versionId || stageBundles[refusedApproval.stageId]?.versions.at(-1)?.id === refusedApproval.versionId) ? refusedApproval : null;
  const openForApproval = useCallback((b: ApprovalBlock) => {
    if (b.kind === 'stale') {
      void continueWork();
      return;
    }
    setActiveVersionId(null);
    showApproval(b.stageId);
  }, [continueWork, showApproval]);

  /** Stages a change left waiting for an update, by label: the next-step bar and the "Revision applied" note both say it. */
  const awaitingLabels = [...(briefChange?.stageIds ?? []), ...(briefChange?.alsoWaiting ?? [])].map(
    (id) => template.stages.find((s) => s.id === id)?.label ?? id
  );

  /** Go's panel lives on the current stage: open that and bring the panel into view. */
  const showGo = useCallback(() => {
    setViewingStageId(null);
    setTimeout(() => document.querySelector('[data-panel="go"]')?.scrollIntoView({ block: 'start' }), 100);
  }, []);

  const goAlerts = useGoAlerts({ running: goIsWorking(go.active, go.autoPending, go.run?.status), status: go.run?.status, reason: go.run?.stop_reason, projectName: project.title });

  // The one next action, at the top of whichever stage is open (17 Oct, Sean).
  const nextStep = nextAction({
    finalized: project.status === 'finalized',
    canAct: Boolean(appendStageVersion),
    heldChanges: heldChanges.length,
    reopenedHere,
    reopenedLabel: stage?.label,
    awaitingUpdate: awaitingLabels,
    goActive: go.active,
    goWorkingOn: getStage(template, state.current_stage_id)?.label,
    drafting: generation.generating ? stage?.label : null,
    run: go.run ? { status: go.run.status, ended_at: go.run.ended_at, hasNeed: Boolean(go.run.needs), asking: goIsAsking(go.run.stop_reason) } : null,
    onCurrentStage: isCurrent,
    repairFailed: !go.active && go.run?.needs?.kind === 'repair_stuck',
  });
  // A paused run holds the next move too: the page drafting Realign while Go
  // proposed skipping it, or Summary while Go waited for approval to draft it,
  // made versions no Go step accounted for (Sean, 10 Oct, email 6.7). The stage
  // can still be drafted by hand from its menu.
  const goPaused = go.run?.status === 'awaiting_decision' || go.run?.status === 'blocked' || go.run?.status === 'budget_exhausted';
  useEffect(() => setGoDriving(go.active || go.phase === 'awaiting' || goPaused || autoStarting), [go.active, go.phase, goPaused, autoStarting]);
  // Started once, when the page can work: the parameter is taken off the address first, so a
  // reload never starts a second run. A project that already has a run is left as it is.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current || events === null || !appendStageVersion) return;
    autoStarted.current = true;
    if (typeof window !== 'undefined') window.history.replaceState(null, '', window.location.pathname);
    if (!go.run) go.handsOff();
    setAutoStarting(false);
  }, [autoStart, events, appendStageVersion, go]);

  // What Go can ask the user for, done from its card with one click (B4):
  // the same writes the stage's own controls make.
  // A reserved approval given by choosing (12 Nov, "Where am I supposed to
  // select A?"). The choice is a fact of the project, the approval is ticked on
  // its own stage with the choice on the decision trail, and a prose stage is
  // reopened so the decision is written where it said "awaiting the user's
  // decision". Used by Go's card and by the stage's checklist.
  const goRunId = go.run?.id ?? null;
  // The last decision recorded here, shown in Go's panel until dismissed (L-275).
  const [recordedDecision, setRecordedDecision] = useState<{ stageId: string; criterionId: string; choice: string; replaces: string[]; at: number } | null>(null);
  /**
   * Decline a reserved approval on a version (28 Nov, Sean's Northline; L-347): the approval it
   * replaced stays on the version it was given on, the decline is the decision of record on this
   * one, and as the user's fact it reopens what still says otherwise (the memo).
   */
  const declineApproval = useCallback(
    async (criterionId: string, onStageId: string, by: string, note: string, versionId?: string) => {
      const target = getStage(template, onStageId);
      const criterion = target?.exit_criteria.find((c) => c.id === criterionId);
      const versions = stageBundles[onStageId]?.versions ?? [];
      const version = (versionId ? versions.find((v) => v.id === versionId) : undefined) ?? versions.at(-1);
      if (!target || !criterion || !version) throw new Error(tr('wserr.noChange'));
      const latest = useProjectStore.getState().project ?? project;
      if (latest.manual_checks?.[criterionId]) {
        // Not ticked any more, and the version it was given on is kept: it stays on v1.
        onPatchProject({ manual_checks: { ...(latest.manual_checks ?? {}), [criterionId]: false } });
        await flushProject();
      }
      await appendEvent({
        type: DECLINED, stage_id: onStageId, actor: 'user',
        reason: `${declineLine({ versionNumber: version.version_number, by, note })}: "${criterion.label}"`.slice(0, 300),
        payload: declinePayload({ criterionId, versionId: version.id, versionNumber: version.version_number, by, note }),
      });
      await recordFacts(project, [declineFact({ stage: target.label, approval: criterion.label, versionNumber: version.version_number, by, note, criterionId, versionId: version.id, stageId: onStageId })]);
      // The declined text is left as it was (L-364): views show the decline from the record.
      await onReload?.();
    },
    [template, stageBundles, project, onPatchProject, flushProject, appendEvent, onReload]
  );
  useEffect(() => {
    declineRef.current = declineApproval;
  }, [declineApproval]);
  useEffect(() => {
    const refuse = (onStageId: string, versionId?: string): string | null => {
      const block = approvalBlockFor({ stageId: onStageId, versionId });
      if (block) return t('ap.notOnScreen', { what: approvalBlockText(block) });
      // A version no check has read is approved on the stage, where the tick checks it first (L-460): an answer
      // records nothing for it, as for a version not on screen (L-438).
      const versions = stageBundles[onStageId]?.versions ?? [];
      const target = (versionId ? versions.find((v) => v.id === versionId) : undefined) ?? versions.at(-1);
      const on = getStage(template, onStageId);
      const evaluation = target ? useProjectStore.getState().evaluations?.[target.id] ?? evaluations?.[target.id] : undefined;
      return target && on && target.content.trim() && !ROWS_DECIDED.has(on.renderer) && needsCheckBeforeApproval(evaluation, target)
        ? t('ap.notOnScreen', { what: t('ap.checkFirst', { n: target.version_number }) })
        : null;
    };
    refusalRef.current = (_criterionId, onStageId, versionId) => {
      const said = refuse(onStageId, versionId);
      lastRefusal.current = said;
      return said;
    };
    approveRef.current = async (criterionId, onStageId, note, versionId) => {
      // A typed "I approve" is held like a press (L-437): said, never recorded, while the version is not on screen.
      const block = approvalBlockFor({ stageId: onStageId, versionId });
      if (block) throw new Error(t('ap.notOnScreen', { what: approvalBlockText(block) }));
      // Held by the check of its version, or refused: said, not taken as given (L-460).
      if (!(await handleToggleManual(criterionId, true, `Approved at Go's question: ${note}`.slice(0, 300), onStageId, versionId))) {
        const n = (versionId ? stageBundles[onStageId]?.versions.find((v) => v.id === versionId) : stageBundles[onStageId]?.versions.at(-1))?.version_number ?? 0;
        throw new Error(t('ap.heldSeeStage', { n }));
      }
    };
  }, [handleToggleManual, approvalBlockFor, approvalBlockText, t, stageBundles, template, evaluations]);
  // What a decline makes untrue is reopened in code, once per decline (L-347 follow-up): a record that
  // still claims the approval, and, for a reviewer's decline written by the database, the declined
  // record's own "… decision pending".
  const rippled = useRef(new Set<string>());
  useEffect(() => {
    // Not where nothing can be written (a preview), and not on a finished project.
    if (!events || project.status === 'finalized' || !appendStageVersion) return;
    const done = new Set(events.filter((e) => e.type === 'brief_changed' && typeof e.payload?.decline_of === 'string').map((e) => e.payload!.decline_of as string));
    const brief = [project.objective, project.constraints].filter(Boolean).join('\n');
    for (const d of declinesOf(events).values()) {
      const key = rippleKey(d);
      if (done.has(key) || rippled.current.has(key)) continue;
      rippled.current.add(key);
      const target = getStage(template, d.stageId);
      const criterion = target?.exit_criteria.find((c) => c.id === d.criterionId);
      if (!target || !criterion) continue;
      const approver = approverFor(target, criterion, brief);
      const givenOn = stageBundles[d.stageId]?.versions.find((v) => v.id === project.manual_check_versions?.[d.criterionId])?.version_number ?? 0;
      // Does the same approver sign off another record? Then a sentence must name this one to be about it.
      const approverSignsOthers = template.stages.some((s) => s.id !== d.stageId && s.exit_criteria.some((c) => c.check === 'manual' && c.authority === 'reserved' && approverFor(s, c, brief) === approver));
      const affected = declineRipple({ template, bundles: stageBundles, state, decline: d, approver, givenOn, brief, approverSignsOthers });
      if (!affected.length) continue;
      void appendEvent({
        type: 'brief_changed', stage_id: d.stageId, actor: 'user', reason: declineLine(d).slice(0, 300),
        payload: { field: 'facts', kind: 'fact', origin: 'decline', decline_of: key, before: '', after: `- ${declineLine(d)} (${target.label})`, affected },
      })
        .then(() => onReload?.())
        .catch(() => rippled.current.delete(key));
    }
  }, [events, project.status, project.objective, project.constraints, project.manual_check_versions, appendStageVersion, template, stageBundles, state, appendEvent, onReload]);
  // A stage the user asks for is made a stage the moment their words are on record, as theirs (L-441, a
  // client's Sable Pier and Alder, 6 Dec: "insert exactly one new stage titled Condition check immediately
  // after Draft labels" became a paragraph of the handoff, and Go said there was no button to add it). Only
  // where the words say where it goes; otherwise Go asks, naming it (`add_stage`, asked). Once per request.
  const stageAsked = useRef(new Set<string>());
  const stageRead = useRef(new Set<string>());
  const templateRef = useRef(template);
  templateRef.current = template;
  const stageRequests = useMemo(
    () => stageRequestTexts(project.facts, events, { objective: project.objective, constraints: project.constraints, output_format: project.output_format }),
    [project.facts, events, project.objective, project.constraints, project.output_format]
  );
  useEffect(() => {
    if (!events || project.status === 'finalized' || !appendStageVersion || project.example_key) return;
    const add = (ask: { title: string; after: string; text: string }) => {
    const key = `${ask.title.toLowerCase()}|${ask.after}`;
    if (stageAsked.current.has(key)) return;
    stageAsked.current.add(key);
    const design = designAddedStage(template, state.current_stage_id, { title: ask.title, kind: 'write', work: askedStageWork(ask.title, ask.text), purpose: askedStagePurpose(ask.title, ask.text) }, ask.after, true);
    // Worked in order: started now only when every stage before it is finished (L-401).
    const activate = startsNow(template, design.after, (id) => isDone(state.stages[id]?.status) || state.stages[id]?.status === 'skipped');
    void appendEvent({
      type: 'stage_added', stage_id: design.id, actor: 'user', reason: askedStageReason(template, design),
      payload: { stage: design, activate, requested: ask.text.slice(0, 1_000) },
    }).catch(() => stageAsked.current.delete(key));
    };
    const ask = stagePlacementAskedFor(stageRequests, template);
    if (ask?.after) return add({ title: ask.title, after: ask.after, text: ask.text });
    if (ask) return; // named with no place: Go asks, naming it
    // Worded so the code reads nothing, but it may ask: read once by a small model call (L-441).
    const maybe = mayAskForStage(stageRequests);
    // Once per wording, across reloads of this tab.
    const readKey = maybe ? `pm-stage-read:${project.id}:${maybe.length}:${maybe.slice(0, 120)}` : '';
    if (!maybe || stageRead.current.has(readKey) || (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(readKey))) return;
    stageRead.current.add(readKey);
    try { sessionStorage.setItem(readKey, '1'); } catch { /* private mode: once per page instead */ }
    void api.agentStageRequest({ texts: stageRequests.slice(-12).map((t) => t.slice(0, 4_000)), stages: template.stages.map((s) => s.label) })
      .then((r) => {
        const placed = placedFromReading(templateRef.current, r.stage);
        if (placed) add(placed);
      })
      .catch(() => undefined);
  }, [events, stageRequests, project.id, project.status, project.example_key, appendStageVersion, template, state, appendEvent]);

  // The rail's "Add a stage": the user's change, put where they chose and worked in order (L-441).
  const addStageByHand = useCallback(
    async (input: { title: string; after: string; work: string }) => {
      const design = designAddedStage(template, state.current_stage_id, { title: input.title, kind: 'write', work: input.work || askedStageWork(input.title, input.title), purpose: input.work }, input.after, true);
      if (template.stages.some((s) => s.label.trim().toLowerCase() === design.label.trim().toLowerCase())) throw new Error(tr('rail.addStageExists', { stage: design.label }));
      const activate = startsNow(template, design.after, (id) => isDone(state.stages[id]?.status) || state.stages[id]?.status === 'skipped');
      await appendEvent({ type: 'stage_added', stage_id: design.id, actor: 'user', reason: askedStageReason(template, design), payload: { stage: design, activate } });
    },
    [template, state, appendEvent]
  );

  const undoDecline = useCallback(
    async (criterionId: string, onStageId: string) => {
      await appendEvent({ type: DECLINED, stage_id: onStageId, actor: 'user', reason: 'You took back the decline.', payload: { criterion_id: criterionId, undone: true } });
      for (const f of project.facts ?? []) {
        const ref = (f.source_ref ?? {}) as { via?: unknown; criterion_id?: unknown };
        if (!f.retired_at && ref.via === 'decline' && ref.criterion_id === criterionId) await retireFact(f.id, 'You took back the decline.').catch(() => undefined);
      }
      await onReload?.();
    },
    [appendEvent, project.facts, onReload]
  );

  const decideApproval = useCallback(
    async (criterionId: string, onStageId: string, choice: string) => {
      const target = getStage(template, onStageId);
      const criterion = target?.exit_criteria.find((c) => c.id === criterionId);
      const text = decisionText(choice);
      if (!target || !criterion || !text) throw new Error(tr('wserr.noChange'));
      // Decided only on the version on screen, and never while the stage waits for its recheck (L-437).
      // Refused as a choice is: an answer that chose it is said back, not kept as an answer instead (7 Dec hand pass).
      const block = approvalBlockFor({ stageId: onStageId });
      if (block) throw new ChoiceRefused(tr('ap.notOnScreen', { what: approvalBlockText(block) }));
      // A typed decision that declines is the decline, never an approval (28 Nov, Sean's Northline:
      // "decline the $62m bid" at the approval was recorded as an approval of the head; L-347).
      if (criterion.check === 'manual' && criterion.authority !== 'delegable' && declinesApproval(text)) {
        await declineApproval(criterionId, onStageId, approverFor(target, criterion, [project.objective, project.constraints].filter(Boolean).join('\n')), text);
        return;
      }
      const head = stageBundles[onStageId]?.versions.at(-1);
      // "You choose" said where the decision is asked for (19 Nov, Sean, Equipment
      // Replacement: the card's "Or say what you decide instead"). Ticked as his
      // decision, nothing would have been chosen: the choice is left to Go, which
      // decides it in the text and gives the approval itself.
      if (leavesChoiceToGo(text, project.routine_decisions, template, target, criterion)) {
        await appendEvent({
          type: LEFT_TO_GO, stage_id: onStageId, actor: 'user', reason: `You left "${criterion.label}" to Go.`,
          payload: { criterion_id: criterionId, quote: text.slice(0, 400), source: 'answer' },
        });
        if (target.renderer === 'prose' && head) {
          await appendEvent({
            type: 'brief_changed', stage_id: onStageId, actor: 'user', reason: 'Left to Go to decide',
            payload: { field: 'facts', kind: 'answer', affected: [{ stage_id: onStageId, reason: delegatedWhy(criterion.label) }] },
          });
        }
        await onReload?.();
        return;
      }
      // An option the stage's text shows failing one of the user's requirements is
      // not recorded, pressed or typed (L-274; 22 Nov, Sean: Option A at $52,000
      // against a hard $50,000 cap was pressed and recorded).
      const failing = failingChoice(text, cachedDecisionOffer(criterionId, head?.id)?.options);
      if (failing?.fails) {
        throw new Error(tr('nyc.typedFails', { option: failing.label, requirement: unstopped(failing.fails.requirement), quote: unstopped(failing.fails.quote) }));
      }
      const fact = decisionAsFact(criterion.label, target.short_label || target.label, text, {
        criterion_id: criterionId, stage_id: onStageId, version_id: head?.id ?? null, run_id: goRunId,
      });
      // Decided again: the new decision replaces the earlier one, which is retired, not kept beside it.
      const earlier = earlierDecision(project.facts, criterionId);
      // And an answer to Go's own question that chose an option of this kind ("Approve Option
      // B", typed) is replaced too: kept beside the decision, the final memo followed it and Go
      // asked which one stood (L-275, 22 Nov, Sean's warehouse test).
      // Read fresh: an answer Go recorded during the run may not be on the page yet (23 Nov, production
      // pass: "Chosen by Go when you left it to Go" stayed current beside the user's own choice).
      const freshFacts = await listProjectFacts(project.id).catch(() => project.facts ?? []);
      const replacedAnswers = answersReplacedBy(freshFacts, text);
      const before = earlier ?? [...(project.facts ?? [])].reverse().find((f) => (f.source_ref as { criterion_id?: unknown } | null)?.criterion_id === criterionId) ?? null;
      const beforeChoice = (before?.source_ref as { choice?: unknown } | null | undefined)?.choice;
      const replaces = [
        ...(typeof beforeChoice === 'string' && decisionText(beforeChoice) !== text ? [decisionText(beforeChoice)] : []),
        ...replacedAnswers.map((f) => `“${answeredText(f.statement)}”`),
      ];
      const eventReason = `Your decision: ${text}`.slice(0, 300);
      // Each write is tried once more when the database did not answer, after checking it did
      // not land, and a failure says why and is logged (L-271; 21 Nov, Sean: a 522 on the fact
      // insert showed only "That did not work.").
      await writeDecision(
        { criterionId, stageId: onStageId, choice: (fact?.source_ref as { choice?: string } | undefined)?.choice ?? text, eventReason, since: Date.now() },
        {
          writeFact: () =>
            fact && earlier ? supersedeFact(project, earlier, fact.statement, fact.source_ref ?? {}, 'user_edit') : fact ? recordFacts(project, [fact]) : Promise.resolve(),
          readFacts: () => listProjectFacts(project.id),
          afterFact: () => handleToggleManual(criterionId, true, `Decided: ${text}${replaces.length ? ` (replaces: ${replaces.join('; ')})` : ''}`, onStageId, undefined, { decision: true }),
          ...(target.renderer === 'prose' && head
            ? {
                writeEvent: () =>
                  appendEvent({
                    type: 'brief_changed', stage_id: onStageId, reason: eventReason,
                    payload: { field: 'facts', kind: 'answer', affected: [{ stage_id: onStageId, reason: recordDecisionReason(text) }] },
                  }),
                readEvents: () => listWorkflowEvents(project.id),
              }
            : {}),
          report: (code, e) =>
            void recordErrorEvent({
              code, title: 'Decision not recorded', message: e instanceof Error ? e.message : '', technical: dbErrorTechnical(e),
              route: 'decide-approval', projectId: project.id, httpStatus: (e as { status?: number } | null)?.status ?? null,
            }),
        }
      );
      for (const f of replacedAnswers) {
        // The decision is recorded; an answer that could not be retired stays, and says so on the next read.
        await retireFact(f.id, replacedReason(criterion.label, text)).catch(() => undefined);
      }
      // Said where the user lands, not only on the stage the press left (L-275: "I couldn't tell
      // what happened to my tap on A").
      setRecordedDecision({ stageId: onStageId, criterionId, choice: text, replaces, at: Date.now() });
      await onReload?.();
    },
    [template, stageBundles, project, goRunId, handleToggleManual, appendEvent, onReload, declineApproval, approvalBlockFor, approvalBlockText]
  );
  useEffect(() => {
    decideRef.current = decideApproval;
  }, [decideApproval]);
  // Read for Go's waiting approval, and for a decision-worded approval on the
  // stage in view; a plain sign-off costs no call.
  const waitingApproval = go.needs?.kind === 'tick_criterion' ? go.needs : null;
  const decisionTargetsNow = useMemo(() => {
    if (project.status === 'finalized' || !isEditable) return [];
    return decisionTargets(template, stageBundles, project.manual_checks, [stageId, waitingApproval?.stageId])
      .filter((d) => d.criterionId === waitingApproval?.criterionId || asksForDecision(d.approval));
  }, [template, stageBundles, project.manual_checks, project.status, isEditable, stageId, waitingApproval?.stageId, waitingApproval?.criterionId]);
  const decisionOffers = useDecisionOptions(project, decisionTargetsNow);
  const decidedChoices = useMemo(() => Object.fromEntries(chosenFor(project.facts)), [project.facts]);

  const goNeedsActions = useMemo(
    () => ({
      approveOutline: async (outlineStageId: string) => {
        const { artifact, versions, draft } = await loadOutline({ id: project.id, user_id: project.user_id }, outlineStageId);
        // Unsaved edits are saved first, as the panel's own "Save and approve"
        // does: the card used to send the user off to find that button.
        const head = draft
          ? await commitOutlineVersion(artifact, draft, {
              sourceOperation: 'outline_edit', changeSummary: 'Saved from Go mode before approval.',
              model: project.model, mode: project.mode,
            })
          : versions.at(-1);
        if (!head) throw new Error(tr('wserr.noOutline'));
        await approveOutline({
          project: { id: project.id, user_id: project.user_id },
          stageId: outlineStageId,
          version: head,
          materialise: (doc) => materialiseOutline(head, doc),
        });
        await refreshEvents();
        if (draft) onReload?.();
      },
      unblock: () => setBlocked(null),
      tick: (criterionId: string, reason?: string, onStageId?: string, opts?: { overCheck?: boolean; versionId?: string }) => handleToggleManual(criterionId, true, reason, onStageId, opts?.versionId, opts),
      decide: decideApproval,
      decline: declineApproval,
      reviewWaiting: (criterionId: string) => {
        const r = waitingReview(reviews, criterionId);
        return r ? { who: reviewerLabel(r), version: r.version_number, date: new Date(r.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) } : null;
      },
      // Go mostly asks for an approval as a question of its own, not at the approval stop (29 Nov pass).
      reviewWaitingFor: (question: string) => {
        const asked = reservedApprovalAsked(template, question);
        const r = asked ? waitingReview(reviews, asked.criterion.id) : null;
        return r ? { who: reviewerLabel(r), version: r.version_number, date: new Date(r.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) } : null;
      },
      // The approval card links to what changed since the version approved (L-394, 29 Nov, Sean's Copper Fern).
      compare: (criterionId: string, onStageId: string) => {
        const v = approvedVersions(stageBundles[onStageId]?.versions ?? [], project.manual_check_versions)[criterionId];
        if (!v) return null;
        const last = [...(events ?? [])].reverse().find(
          (e) => (e.type === 'approval_given' || e.type === 'criterion_committed') && e.stage_id === onStageId && String(e.payload?.criterion_id ?? '') === criterionId
        );
        const figures = v.before !== undefined && v.after !== undefined ? figureChanges(v.before, v.after, 10).length : 0;
        return { approved: v.approved, byGo: last?.type === 'criterion_committed', figures };
      },
      showChanges: (onStageId: string, criterionId: string) => showApproval(onStageId, criterionId),
      approverOf: (criterionId: string, onStageId: string) => {
        const s = template.stages.find((x) => x.id === onStageId);
        const c = s?.exit_criteria.find((x) => x.id === criterionId);
        return s && c ? approverFor(s, c, [project.objective, project.constraints].filter(Boolean).join('\n')) : '';
      },
      // A row carried forward as unmet, settled from Go's stop (12 Nov): by the
      // user's word alone, or by the answer they typed, which becomes a fact.
      settleRow: async (rowStageId: string, rowId: string, answer?: string) => {
        const target = template.stages.find((s) => s.id === rowStageId);
        const head = bundles?.[rowStageId]?.versions.at(-1);
        const items = parseItems(head?.content);
        const row = items?.find((r) => r.id === rowId);
        if (!target || !items || !row || !appendStageVersion) throw new Error(tr('wserr.noChange'));
        const label = target.short_label || target.label;
        const said = (answer ?? '').replace(/\s+/g, ' ').trim();
        const fact = said ? rowAnswerAsFact(carriedText(row), label, said, { stage_id: rowStageId, row_id: rowId, run_id: goRunId }) : null;
        const saved = fact ? await recordFacts(project, [fact]) : [];
        const quote = said || (row.reason ?? '').trim() || 'Settled by you from Go\'s stop.';
        await appendStageVersion(rowStageId, target.label, {
          content: serializeItems(markSettled(items, rowId, { quote, source: said ? 'fact' : 'user', ref: saved[0]?.id ?? null })),
          source_operation: 'stage_edit',
          instruction: `Settled ${rowId} from Go's stop.`,
          model: project.model,
          mode: project.mode,
          change_summary: `You said ${rowId} is settled${said ? `: "${said.slice(0, 200)}"` : ''}. Its status is unchanged.`,
          base_content: head?.content ?? '',
        });
        await onReload?.();
      },
      keepStage: async (keepId: string, reason?: string) => {
        const since = state.stages[keepId]?.stale?.since;
        if (!since) return;
        await appendEvent({ type: 'brief_change_dismissed', stage_id: keepId, reason: reason ?? 'Kept as it is after repairs did not settle it.', payload: { change_at: since, stage_ids: [keepId] } });
      },
      openStage: (openId: string) => setViewingStageId(openId === state.current_stage_id ? null : openId),
      // Finish from where Go stopped: the last stage's Finish, or finishing early before it.
      // Go's stop on a change still offered decides it as the impact panel would, for every stage it names (L-505).
      takeOfferedChange: async () => {
        if (offeredChange) await takeOfferedChange(offeredChange);
      },
      keepOfferedChange: async () => {
        if (offeredChange) await keepOfferedChange(offeredChange);
      },
      finishWithLimitation: (items: readonly string[]) => {
        setViewingStageId(null);
        const last = !getStage(template, state.current_stage_id)?.transitions.default_next;
        const option = (last ? transitions.find((o) => o.kind === 'finish') : undefined)
          ?? { kind: 'finish' as const, toStageId: null, label: t('early.finish'), requiresNote: false, early: true };
        const limitation = items.join('; ').slice(0, 1_500);
        setFinishing({ option, note: `${LIMITATION_NOTE}${limitation}`, limitation });
      },
      // One row on another stage, decided from Go's stop that names it (1 Nov).
      decideRow: async (rowStageId: string, rowId: string, status: 'accepted' | 'rejected', reason?: string) => {
        const target = template.stages.find((s) => s.id === rowStageId);
        const head = bundles?.[rowStageId]?.versions.at(-1);
        const items = parseItems(head?.content);
        if (!target || !items || !appendStageVersion) throw new Error(tr('wserr.noChange'));
        await appendStageVersion(rowStageId, target.label, {
          content: serializeItems(decideRow(items, rowId, status, reason)),
          source_operation: 'stage_edit',
          instruction: `${status === 'accepted' ? 'Accepted' : 'Rejected'} ${rowId} from Go's stop.`,
          model: project.model,
          mode: project.mode,
          change_summary: `${status === 'accepted' ? 'Accepted' : 'Rejected'} ${rowId} from Go's stop on ${stage?.label ?? 'this stage'}.`,
        });
      },
      // The user's skip, with Go's reason as the recorded one.
      skip: async (reason: string) => {
        const option = transitions.find((t) => t.kind === 'skip');
        if (!option) throw new Error(tr('wserr.cannotSkip'));
        await handleTransition(option, reason.slice(0, 500));
      },
      // Go's next task, added as a stage by the user and entered (25 Oct).
      addStage: async (wanted: { title: string; kind: string; work: string; after?: string; asked?: boolean }) => {
        // Where the user asked, started only once the stages before it are finished (L-401).
        const design = designAddedStage(template, state.current_stage_id, wanted, wanted.after ?? null, Boolean(wanted.asked));
        const activate = !wanted.after && !wanted.asked
          ? true
          : startsNow(template, design.after, (id) => isDone(state.stages[id]?.status) || state.stages[id]?.status === 'skipped');
        await appendEvent({
          type: 'stage_added', stage_id: design.id, actor: 'user',
          reason: `Added the next task: ${design.label}.`, payload: { stage: design, activate },
        });
      },
      // The user's return to where the next round starts, with Go's reason.
      nextRound: async (toStageId: string, reason: string) => {
        const option = transitions.find((t) => t.kind === 'return' && t.toStageId === toStageId);
        if (!option) throw new Error(tr('wserr.noRound'));
        await handleTransition(option, reason.slice(0, 500));
      },
      showTable: () => {
        const table = document.querySelector<HTMLElement>('[data-stage-table]');
        if (!table) return;
        // The first row still to decide, so the next keystroke is the decision.
        (table.querySelector<HTMLElement>('[data-undecided] button, [data-undecided] select') ?? table).focus({ preventScroll: true });
        // Not a smooth scroll: over a long page it is slow, and in a tab that
        // is not in front it does not move at all (production pass, 2026-10-01).
        table.scrollIntoView({ block: 'start' });
      },
      showBatch: () => {
        const box = document.querySelector<HTMLElement>('[data-batch-box]');
        if (!box) return;
        box.querySelector<HTMLElement>('textarea')?.focus({ preventScroll: true });
        box.scrollIntoView({ block: 'start' });
      },
      showData: () => {
        const panel = document.querySelector<HTMLElement>('[data-panel="project-data"]');
        if (!panel) return;
        panel.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
        panel.scrollIntoView({ block: 'center' });
      },
    }),
    [project, goRunId, materialiseOutline, refreshEvents, setBlocked, handleToggleManual, decideApproval, declineApproval, reviews, onReload, transitions, handleTransition, state, appendEvent, template, bundles, stageBundles, events, showApproval, appendStageVersion, stage?.label, t, offeredChange, takeOfferedChange, keepOfferedChange]
  );

  // 12 Nov (a client): "If one answer clears three blockers, Go should ask
  // once, apply the answer everywhere it matters, and keep going." Whatever
  // else in the project waits on the user is shown under Go's stop, and each
  // answer given there is recorded as it would have been at a stop of its own.
  const queueStopHere = Boolean(go.run && !go.active && (go.run.status === 'awaiting_decision' || go.run.status === 'blocked'));
  const goNeed = go.needs;
  const goStopReason = go.run?.stop_reason ?? '';
  // Every window of this run, not only the one open now: answering from the list closes the window to
  // update the work, and the question set aside before it was gone from the list after the next Resume.
  const keptNow = useMemo(() => {
    const all = [...go.priorSteps, ...go.steps];
    return keptQuestions(all, answeredKept(project.facts, all, events ?? []));
  }, [go.priorSteps, go.steps, project.facts, events]);
  // A change whose decision is still to be made again keeps its summary up (L-277 follow-up).
  const awaitedDecision = useMemo(() => {
    if (briefChange || settled) return null;
    const found = decisionStillAwaited(events ?? [], project.manual_checks, Date.now(), SETTLED_SHOWN_MS);
    return found && found.event.created_at !== settledDismissed ? found : null;
  }, [briefChange, settled, events, project.manual_checks, settledDismissed]);
  // After a change: what still stands, what is being redone, what needs the user (L-277).
  const changeSummaryNow = useMemo(() => {
    const open = briefChange ? { since: briefChange.event.created_at, touched: [...briefChange.stageIds, ...(briefChange.alsoWaiting ?? [])] } : null;
    const after = settled ?? awaitedDecision;
    const shown = open ?? (after ? { since: after.event.created_at, touched: after.stageIds } : null);
    if (!shown) return null;
    const done = template.stages.map((st) => st.id).filter((id) => isDone(state.stages[id]?.status));
    const outcomes = !settled
      ? changeOutcomes(
          done, shown.since, template.stages, (id) => stageBundles[id]?.versions ?? [], evaluations, (id) => context.openRows?.[id]?.length ?? 0,
          new Set((events ?? []).filter((e) => e.type === 'stage_marked_complete' && e.actor === 'system' && typeof e.payload?.evidence_version_id === 'string').map((e) => e.payload!.evidence_version_id as string))
        )
      : settledOutcomes.concat(
          changeOutcomes(
            done.filter((id) => !settledOutcomes.some((o) => o.stageId === id)), shown.since, template.stages, (id) => stageBundles[id]?.versions ?? [], evaluations,
            (id) => context.openRows?.[id]?.length ?? 0,
            new Set((events ?? []).filter((e) => e.type === 'stage_marked_complete' && e.actor === 'system' && typeof e.payload?.evidence_version_id === 'string').map((e) => e.payload!.evidence_version_id as string))
          )
        );
    return changeSummary({
      template, state, events: events ?? [], since: shown.since, touched: shown.touched, outcomes, reapprove,
      queue: project.status === 'finalized' ? [] : userQueue({ template, state, outstanding, bundles: stageBundles, manualChecks: context.manualChecks, routine: project.routine_decisions, kept: keptNow, blocked: blockedStageIds }),
      manualChecks: context.manualChecks,
      sentBehind,
    });
  }, [briefChange, settled, awaitedDecision, settledOutcomes, template, state, events, stageBundles, evaluations, context, reapprove, outstanding, project.routine_decisions, project.status, keptNow, sentBehind, blockedStageIds]);
  // Each stage's versions in stage order, for "since your last visit" to read what was redone.
  const sinceVersions = useMemo(
    () => Object.fromEntries(template.stages.map((st) => [st.id, (stageBundles[st.id]?.versions ?? []).map((v) => ({ version_number: v.version_number, created_at: v.created_at, source_operation: v.source_operation }))])),
    [template.stages, stageBundles]
  );
  // The work as it stands over a span of changes, for "since your last visit" (26 Nov, L-290).
  const summariseSince = useCallback(
    (since: string, touched: string[]) => {
      // Every stage with a version: first drafts written since the change are part of what it did (L-343).
      const done = template.stages.map((st) => st.id).filter((id) => isDone(state.stages[id]?.status) || (stageBundles[id]?.versions.length ?? 0) > 0);
      const writtenSince = template.stages.map((st) => st.id).filter((id) => (stageBundles[id]?.versions ?? []).some((v) => v.created_at >= since));
      const systemEvidence = new Set((events ?? []).filter((e) => e.type === 'stage_marked_complete' && e.actor === 'system' && typeof e.payload?.evidence_version_id === 'string').map((e) => e.payload!.evidence_version_id as string));
      return changeSummary({
        template, state, events: events ?? [], since, touched, reapprove,
        outcomes: changeOutcomes(done, since, template.stages, (id) => stageBundles[id]?.versions ?? [], evaluations, (id) => context.openRows?.[id]?.length ?? 0, systemEvidence),
        queue: project.status === 'finalized' ? [] : userQueue({ template, state, outstanding, bundles: stageBundles, manualChecks: context.manualChecks, routine: project.routine_decisions, kept: keptNow, blocked: blockedStageIds }),
        manualChecks: context.manualChecks,
        sentBehind,
        writtenSince,
      });
    },
    [template, state, events, reapprove, stageBundles, evaluations, context, project.status, project.routine_decisions, outstanding, keptNow, sentBehind, blockedStageIds]
  );
  // The latest update, in the Go panel (L-321): what it touched, the tasks since, any blocked check.
  const latestUpdateNow = useMemo(() => {
    const group = latestChangeGroup(events ?? []);
    if (!group) return null;
    return latestUpdate({
      events: events ?? [], state, summary: summariseSince(group.since, group.touched),
      steps: [...(go.priorSteps ?? []), ...go.steps], tasks: recommendations.tasks, onHold: taskView.onHold.length,
      versions: (id) => stageBundles[id]?.versions ?? [],
      outdated: (id) => outdatedRecord({ template, state, bundles: stageBundles, facts: project.facts, stageId: id }),
      declines: [...declinesOf(events ?? []).values()].filter((d) => !approvalOutranks(d, project, stageBundles[d.stageId]?.versions ?? [])),
      // The version the user last approved, so a revision's parts are compared with that (L-520).
      approvedVersion: (id) => {
        const vs = stageBundles[id]?.versions ?? [];
        const mine = [...(events ?? [])].reverse().find((e) => e.type === 'approval_given' && e.actor === 'user' && e.stage_id === id);
        return (mine ? vs.find((v) => v.id === (mine.payload as { version_id?: unknown } | null)?.version_id)?.version_number : undefined) ?? null;
      },
    });
  }, [events, state, summariseSince, go.priorSteps, go.steps, recommendations.tasks, taskView.onHold.length, stageBundles, template, project.facts, context.declined]);
  const waitingQueue = useMemo(() => {
    if (!queueStopHere || project.status === 'finalized') return [];
    const asking =
      // An approval's own card already names the findings still undecided elsewhere.
      goNeed?.kind === 'tick_criterion' ? { criterionId: goNeed.criterionId, rowIds: (goNeed.openRows ?? []).map((r) => r.id) }
        : goNeed?.kind === 'objective_check' ? { rowIds: [...(goNeed.rows ?? []), ...(goNeed.carried ?? [])].map((r) => r.id) }
        : goNeed?.kind === 'answer_question' ? { question: goNeed.question }
        : { question: goStopReason };
    // A stop on a stage's own table is about its rows already.
    const ownTable = goNeed?.kind === 'decide_rows' || goNeed?.kind === 'triage_findings' ? goNeed.stageId : null;
    return heldForOpenChoice(
      restOfQueue(
        userQueue({ template, state, outstanding, bundles: stageBundles, manualChecks: context.manualChecks, routine: project.routine_decisions, kept: keptNow, blocked: blockedStageIds }),
        asking
      ),
      goNeed?.kind === 'answer_question' ? goNeed.openChoice : null
    ).filter((q) => !(ownTable && q.kind === 'finding' && q.stageId === ownTable));
  }, [queueStopHere, goNeed, goStopReason, template, state, outstanding, stageBundles, context.manualChecks, project.routine_decisions, project.status, keptNow]);
  const questionGroups = useQuestionGroups(project, waitingQueue, queueStopHere);
  const queueEntries = useMemo(() => mergeQueue(waitingQueue, questionGroups), [waitingQueue, questionGroups]);
  const goLeftForGo = useMemo(() => leftForGo(template, state), [template, state]);
  const queueTargets = useMemo(() => {
    const wanted = new Set(waitingQueue.filter((q) => q.kind === 'approval').map((q) => q.criterionId));
    return decisionTargets(template, stageBundles, project.manual_checks, waitingQueue.filter((q) => q.kind === 'approval').map((q) => q.stageId)).filter((d) => wanted.has(d.criterionId));
  }, [waitingQueue, template, stageBundles, project.manual_checks]);
  const queueOffers = useDecisionOptions(project, queueTargets);
  // An answer to Go's own question that names one option of a decision still waiting for its
  // approval is that decision: it gives the approval, so it is not asked for again.
  const decideByAnswer = useCallback(
    async (answer: string): Promise<boolean> => {
      const pending: PendingDecision[] = waitingQueue
        .filter((q) => q.kind === 'approval' && q.criterionId)
        .map((q) => ({ criterionId: q.criterionId!, stageId: q.stageId, options: queueOffers[q.criterionId!]?.options ?? [] }));
      // Not only the approvals listed as waiting (L-275): one already given for another option,
      // or one the list leaves out while earlier work is being redone, is decided by an answer
      // that chooses one of its options. Its options are read only when the answer names an item.
      if (itemLabels(answer).size) {
        const listed = new Set(pending.map((d) => d.criterionId));
        for (const c of decisionCandidates(template, stageBundles, project.manual_checks, project.facts)) {
          if (listed.has(c.criterionId) || (c.given && !choosesAnOption(answer))) continue;
          const offer = cachedDecisionOffer(c.criterionId, c.versionId) ?? (await readDecisionOffer(project, c));
          pending.push({ criterionId: c.criterionId, stageId: c.stageId, options: offer.options, given: c.given });
        }
      }
      const made = decisionForAnswer(answer, pending);
      if (!made) return false;
      if (made.fails) throw new ChoiceRefused(tr('nyc.typedFails', { option: made.choice, requirement: unstopped(made.fails.requirement), quote: unstopped(made.fails.quote) }));
      // The same option chosen again: already the decision of record, nothing to write.
      if (project.manual_checks?.[made.criterionId] && chosenFor(project.facts).get(made.criterionId) === decisionText(made.choice)) return true;
      await decideApproval(made.criterionId, made.stageId, made.choice);
      return true;
    },
    [waitingQueue, queueOffers, decideApproval, template, stageBundles, project]
  );
  const answerFromQueue = useCallback(
    async (entry: QueueEntry, answer: QueueAnswer): Promise<{ open: QueueItem[] } | void> => {
      const first = entry.items[0];
      if (!first) return;
      if (entry.items.length === 1 && first.kind === 'approval' && first.criterionId) {
        if (answer.kind === 'choose' || answer.kind === 'answer') return decideApproval(first.criterionId, first.stageId, answer.kind === 'choose' ? answer.choice : answer.text);
        if (answer.kind === 'approve') {
          await handleToggleManual(first.criterionId, true, undefined, first.stageId, first.versionId);
          return;
        }
        return;
      }
      if (entry.items.length === 1 && first.kind === 'finding' && first.rowId) {
        if (answer.kind === 'accept') return goNeedsActions.decideRow(first.stageId, first.rowId, 'accepted');
        if (answer.kind === 'reject') return goNeedsActions.decideRow(first.stageId, first.rowId, 'rejected', answer.reason?.trim() || 'Rejected from the list of what was waiting on you.');
        return;
      }
      if (answer.kind === 'settle' && entry.items.length === 1 && first.kind === 'carried' && first.rowId) return goNeedsActions.settleRow(first.stageId, first.rowId);
      if (answer.kind !== 'answer' && answer.kind !== 'choose') return;
      // An answer in words: one fact. What it closes is read from the answer itself, item by item:
      // "per session, figures to follow" settles the basis of a fee and not the fee, and "I'll
      // confirm next week" settles nothing. If the check cannot run, the answer is recorded and
      // nothing is closed.
      const said = (answer.kind === 'choose' ? answer.choice : answer.text).replace(/\s+/g, ' ').trim();
      const asked = entry.question ?? first.text;
      // An answer that gives a reserved approval is that approval, given through the gate on the version it names,
      // and never kept as a fact (L-480; 8 Dec hand pass, a Willow rebuild: "I approve v2 (11:45 a.m.) for the final
      // handoff", typed under a question kept from Draft notice, was saved as a fact and approved nothing).
      const approval = approvalGivenInAnswer({
        template, stageId: first.stageId, question: asked, answer: said,
        open: (id) => !context.manualChecks?.[id],
        versions: (id) => stageBundles[id]?.versions ?? [],
      });
      if (approval?.gives === 'approval') {
        const kept = entry.items.filter((i) => i.kind === 'kept_question' && i.stepId).map((i) => i.stepId!);
        const given = await handleToggleManual(approval.criterionId, true, undefined, approval.stageId, approval.versionId, { keptStepIds: kept });
        if (!given) throw new ChoiceRefused(tr('ap.answerNotRecorded'));
        await onReload?.();
        return;
      }
      const draft = queueAnswerAsFact(asked, said, { stage_id: first.stageId, run_id: goRunId });
      if (!draft) return;
      const verdict = await api
        .agentSettles({ inputs: inputsFrom(project), items: answerItems(entry), statements: [{ id: 'f1', text: draft.statement }], model: project.model })
        .catch(() => null);
      const { closed, open } = closedByAnswer(entry, verdict?.settled, 'f1');
      const rows = closed.filter((i) => i.kind === 'carried');
      const kept = closed.filter((i) => i.kind === 'kept_question');
      // Every finding the answer was given to, settled or not: a finding that says the text is wrong is not
      // settled by a decision on how to change it, yet the decision was still made on its stage (L-485).
      const about = entry.items.filter((i) => (i.kind === 'carried' || i.kind === 'finding') && i.rowId);
      const fact = queueAnswerAsFact(asked, said, {
        stage_id: first.stageId, run_id: goRunId,
        ...(kept.length ? { kept_step_ids: kept.map((k) => k.stepId!) } : {}),
        ...(rows.length ? { row_ids: rows.map((r) => `${r.stageId}::${r.rowId}`) } : {}),
        ...(about.length ? { about_row_ids: about.map((r) => `${r.stageId}::${r.rowId}`) } : {}),
      });
      if (!fact) return;
      const [saved] = await recordFacts(project, [fact]);
      for (const tableId of [...new Set(rows.map((r) => r.stageId))]) {
        const target = template.stages.find((s) => s.id === tableId);
        const head = bundles?.[tableId]?.versions.at(-1);
        let items = parseItems(head?.content);
        if (!target || !items || !appendStageVersion) continue;
        for (const r of rows.filter((x) => x.stageId === tableId)) items = markSettled(items, r.rowId!, { quote: said, source: 'fact', ref: saved?.id ?? null });
        await appendStageVersion(tableId, target.label, {
          content: serializeItems(items), source_operation: 'stage_edit', model: project.model, mode: project.mode,
          instruction: 'Settled by an answer given from the list of what was waiting.',
          change_summary: `Settled by your answer: "${said.slice(0, 200)}". No status changed.`,
          base_content: head?.content ?? '',
        });
      }
      await onReload?.();
      return { open };
    },
    [decideApproval, handleToggleManual, goNeedsActions, goRunId, project, template, bundles, appendStageVersion, onReload, context.manualChecks, stageBundles]
  );

  // For Go's card on a stuck stage: has anything changed since it was marked
  // stuck, and may the stage be skipped (2 Oct, item 9).
  const currentStageDef = getStage(template, state.current_stage_id);
  const blockedNow = state.stages[state.current_stage_id]?.blocked;
  const currentBlocked = (() => {
    const h = currentStageDef ? stageBundles[currentStageDef.id]?.versions.at(-1) : undefined;
    return (h ? evaluations?.[h.id]?.completeness_status : null) === 'blocked';
  })();
  const goNeedContext = {
    blockInputs: blockedNow
      ? inputsChanged(blockedNow.inputs, stageInputs(project, stageBundles[state.current_stage_id]?.versions.at(-1)?.id))
      : null,
    canSkip: Boolean(currentStageDef?.transitions.allow_skip && currentStageDef.transitions.default_next),
    // An approval given on an earlier version is open again (L-362): Go's question offers it.
    // A blocked plan offers no approval (L-413): its check says no version can meet the requirements yet.
    // And one on an earlier stage still in progress, reopened behind the cursor (L-468).
    openApprovals: currentBlocked ? [] : askableApprovals(template, state, context.manualChecks, (id) => Boolean(stageBundles[id]?.versions.at(-1)?.content.trim())),
    versionOf: Object.fromEntries(Object.entries(stageBundles).flatMap(([id, b]) => (b?.versions.length ? [[id, b.versions.at(-1)!.version_number]] : []))),
    brief: [project.objective, project.constraints].filter(Boolean).join('\n'),
    // Earlier stages still waiting for the user's approval of their current version (L-409).
    awaitingBefore: Object.fromEntries(template.stages.map((s, i) => [
      s.id,
      template.stages.slice(0, i).flatMap((e) => {
        const current = stageBundles[e.id]?.versions.at(-1)?.version_number;
        if (reapprove[e.id]) return [`${e.label} v${reapprove[e.id].current} (${tr('need.approvedEarlier', { version: reapprove[e.id].version })})`];
        if (approvalPendingIds.has(e.id) && current) return [`${e.label} v${current}`];
        return [];
      }),
    ])),
  };

  // The stage area takes the background colour of the version on show (Sean,
  // 25 Oct: "the whole background color should change with that version"). Only the stage
  // column: the rail and the side chat keep the page's own colours. A stage
  // with no version bar (the outline) keeps them too.
  const shownVersion = stageVersionList.find((v) => v.id === activeVersionId) ?? stageVersionList.at(-1) ?? null;
  const tintColour =
    stage && stage.renderer !== 'outline' && shownVersion
      ? backgroundOfVersion(shownVersion.version_number, shownVersion.colour_scheme, shownVersion.colour, shownVersion.background_colour)
      : null;
  const [rootTint, setRootTint] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    // Read when the colour changes, so a background picked meanwhile is mixed in.
    if (tintColour) setRootTint(rootSurfaces());
  }, [tintColour]);
  const tintStyle = tintColour && rootTint ? versionTintVariables(tintColour, rootTint) : null;

  if (!stage) return null;

  const stageVersions = stageVersionList;

  /**
   * The derived outline (FR-07), routed on `outline_stage` rather than on the
   * template key.
   *
   * 'explicit' is Book: a stage of its own where the user builds and approves
   * an outline. 'derived' has no such stage — the outline falls out of the work
   * already done, so it is offered on the drafting stage itself, above the
   * drafting renderer. 'none' is single_output, which has no outline at all.
   *
   * Nothing below this point knows the difference. The derivation produces an
   * ordinary outline document, the user edits it in the ordinary editor, and
   * approving it writes the ordinary `outline_approved` event that drafting
   * binds to — which is why the drafting renderer needed no change and still
   * cannot tell one workflow from another.
   */
  const derivedOutlineHere =
    template.outline_stage === 'derived' && template.derived_outline?.stage_id === stage.id;

  // 'explicit' is Book: a stage of its own, where the user builds the outline
  // rather than having it derived. Same panel, same approval, same
  // materialisation — it simply starts from an empty document instead of from
  // the work already done, which is why `derive` is omitted rather than stubbed.
  const explicitOutlineHere =
    template.outline_stage === 'explicit' && stage.renderer === 'outline';

  const outlinePanelHere = derivedOutlineHere || explicitOutlineHere;

  // Only assembled for drafting stages. Carries the project row because the
  // drain will rebuild this project's PMInput hours from now, in a process that
  // has never seen the user.
  // --- PM-06: one primary action per stage -----------------------------------
  const draftable = stageDrafts(stage) && Boolean(appendStageVersion);
  const headEvaluation = headVersion ? evaluations?.[headVersion.id] : undefined;
  const hasContent = (headVersion?.content ?? '').trim().length > 0;
  const applyable = recommendations.rows.filter((r) => r.kind !== 'stage_transition' && isApplyable(r));
  const nextStage = stage.transitions.default_next ? getStage(template, stage.transitions.default_next) : null;
  // What the side chat's suggested questions are made from (3 Oct call; 8 Dec: and what to ask next on an outline).
  const starterInput: StarterInput = {
    renderer: stage.renderer,
    stageLabel: stageText(locale, template.key, stage, 'short'),
    hasContent:
      hasContent ||
      // An outline generated but not yet saved has sections: the chat is not asked what it should produce.
      (outlinePanelHere && (outlineCounts[stage.id] ?? 0) > 0) ||
      (stage.renderer === 'long_form' && (stageBundles[draftingStageId(template) ?? '']?.artifact?.long_form?.outline ?? []).some((sec) => (sec.content ?? '').trim())),
    openRows: rendererHoldsItems(stage.renderer) ? headItems.filter((i) => !isTriaged(i, itemSchemaFor(stage))).length : 0,
    requiredOpen: evaluation.criteria.filter((c) => c.blocking && !c.satisfied).map((c) => templateWord(locale, c.label)),
    nextStageLabel: nextStage ? stageText(locale, template.key, nextStage, 'short') : null,
  };
  const starterSay: Say | undefined = locale === 'en' ? undefined : (key, vars) => translate(locale, key, vars);
  /** A stage's short name as the page shows it (client, 21 Oct): the bar and Go's list of buttons say the same. */
  const shownStageName = (id: string) => {
    const s = getStage(template, id);
    return s ? stageText(locale, template.key, s, 'short') : undefined;
  };
  // Cut off means the model stopped at its length limit. A check's
  // "incomplete" is a judgement — on 6 Oct it meant "overshoots this stage" —
  // and comes with findings to apply; offering Continue writing for it added
  // more of what was already too much (same rule as Go's, lib/agent/facts).
  const truncated = headVersion?.finish_reason === 'length';
  // The last stage's Finish, beside the acceptance box as well as in the bar (22 Oct).
  const finishHere =
    isCurrent && project.status !== 'finalized' && !stage.transitions.default_next
      ? transitions.find((o) => o.kind === 'finish')
      : undefined;
  // From any stage before the last: finish with what the project has, the rest
  // recorded as not done yet (26 Oct). The last stage has Finish itself.
  const finishEarly: TransitionOption | undefined =
    isCurrent && project.status !== 'finalized' && stage.transitions.default_next
      ? { kind: 'finish', toStageId: null, label: t('early.finish'), requiresNote: false, early: true }
      : undefined;
  // What a finish that came early left undone, for the finished banner.
  const lastFinish = [...(events ?? [])].reverse().find((e) => e.type === 'project_finalized');
  const finishedEarly = project.status === 'finalized' && lastFinish?.payload?.early === true
    ? ((lastFinish.payload.caveats as OutstandingItem[] | undefined) ?? [])
    : null;
  const primaryAction = nextStageAction({
    finished: project.status === 'finalized',
    // Go working the project is busy too: a check pressed while Go appends a
    // new version scores the one it replaced (14 Oct, Sean).
    busy: generation.generating || stageEvaluation.evaluating || busy || tools.running !== null || go.active,
    dirty: Boolean(dirtyState?.dirty),
    draftable,
    hasContent,
    truncated,
    evaluable: draftable && Boolean(stageEvaluation.evaluate),
    // A curated example's first stage is written for the reader to approve: leading
    // with a paid check on it hid moving on under More, on a tester's first screen.
    framing: FRAMING_KINDS.has(stage.expected_artifacts[0]?.kind ?? '') || headVersion?.source_operation === PREPARED_OPERATION,
    evaluated: Boolean(headEvaluation) && !isFailedEvaluation(headEvaluation),
    evaluationClean: Boolean(
      headEvaluation &&
        headEvaluation.further_pass_needed !== true &&
        (headEvaluation.further_pass_needed === false ||
          (headEvaluation.alignment_score === 'High' &&
            headEvaluation.clarity_score === 'High' &&
            headEvaluation.drift_score === 'Low' &&
            (headEvaluation.findings ?? []).length === 0))
    ),
    noFurtherPassReason:
      headEvaluation?.further_pass_needed === false ? headEvaluation.further_pass_reason || null : null,
    applyableFixes: applyable.length,
    // On the last stage, work open on other stages makes finishing an override (18 Nov).
    canAdvance: evaluation.canAdvance && !(isCurrent && !stage.transitions.default_next && blockingElsewhere.length > 0),
    checkSays: isCurrent ? currentCheckSays : null,
    isLast: !stage.transitions.default_next,
    // A declined approval is decided, not accepted (L-440).
    accepted: evaluation.criteria.some((c) => c.manual) && evaluation.criteria.filter((c) => c.manual).every((c) => c.satisfied && !c.declined),
    declined: (() => {
      const d = evaluation.criteria.find((c) => c.manual && c.declined)?.declined;
      return d ? { version: d.versionNumber, note: d.note } : null;
    })(),
    nextLabel: nextStage ? stageText(locale, template.key, nextStage, 'short') : null,
    panelStep: isCurrent ? (panelSteps[stage.id] ?? null) : null,
    unmetRequired: evaluation.unmet.filter((c) => c.blocking).map((c) => c.label),
  });

  // PM-10: the original core's actions — refine, realign, challenge, reframe,
  // self-audit, continue — on a prose stage that has a draft. On a long-form
  // stage with chapters written, only the critiques: a rewrite would land as a
  // prose version beside a manuscript that lives in `long_form.outline`.
  const toolsAvailable = isCurrent && draftable && stage.renderer === 'prose' && hasContent;
  const critiqueOnly =
    isCurrent && stage.renderer === 'long_form' && stageContentForSummary(template, stage, stageBundles).trim().length > 0;
  const runPrimary = () => {
    switch (primaryAction.kind) {
      case 'save':
        void dirtyState?.save();
        return;
      case 'draft':
        generation.generate();
        return;
      case 'evaluate':
        stageEvaluation.evaluate?.();
        return;
      case 'apply_fixes':
        recommendations.openPreview(applyable.map((r) => r.category));
        return;
      case 'continue_writing':
        void tools.run('continue');
        return;
      case 'panel':
        panelSteps[stage.id]?.run?.();
        return;
    }
  };

  const stageState = state.stages[stage.id];
  // Go's card and the stage's own notice described the same stuck stage with
  // two sets of buttons (2 Oct screenshots). While Go's run holds this block,
  // its card is the one surface; the notice returns once the run lets go.
  const goHoldsThisBlock = Boolean(
    go.run && go.run.needs?.kind === 'unblock_stage' && go.run.needs.stageId === stage.id &&
    (!go.run.ended_at || go.run.status === 'budget_exhausted')
  );
  const isBlocked = stageState?.status === 'blocked';

  // PM-14: what finishing would be finishing.
  const deliverable = deliverableDocument(template, stageBundles)?.stage;
  const deliverableBundle = deliverable ? stageBundles[deliverable.id] : undefined;
  const deliverableSections = deliverableBundle?.artifact?.long_form?.outline ?? [];
  // What this stage is given of the chapters, when it is not all of them (5 Nov).
  const chaptersRead = stageDrafts(stage) ? manuscriptSourceFor(template, stage) : null;
  const chaptersCut = chaptersRead ? manuscriptCut(stageBundles[chaptersRead.id]?.artifact?.long_form?.outline ?? []) : null;
  // Go waiting on the user is outstanding work as much as an open finding is.
  // A request the user cleared, with every stage done and nothing else open, is not Go waiting on them (L-462, a
  // client's Maple Reading Room, 6 Dec: "four done and Go is waiting" after the last approval).
  // An objective that only needs checking again is Go's next move on Resume, not a decision of the user's (7 Dec
  // production pass: "4 done · 0 to go · objective not rechecked · Go is waiting for you").
  const clearedWithNothingLeft = Boolean(go.run && !go.run.needs && isClearedNote(go.run.stop_reason) && progress.remaining === 0 && outstanding.every((o) => o.kind === 'objective_not_rechecked'));
  const goStopped =
    go.run && !go.run.ended_at && (go.run.status === 'awaiting_decision' || go.run.status === 'blocked') && !clearedWithNothingLeft
      ? go.run.stop_reason || 'a decision from you'
      : null;
  // 13 Oct (Sean, workshop): "2 still open: The objective is not met — waiting
  // for …; Go is waiting for you: Paused — the objective is not met …" was one
  // thing said twice, and after the $11 quote was rechecked Go's old stop
  // reason still said it. The objective's own item says it while it holds;
  // once a change has made it out of date, Go only needs resuming.
  const goWaiting = goWaitingLine(goStopped, Boolean(objectiveAssessment));
  // Names as the screen says them (client, 22 Oct: stage names and Go's
  // request still in English under Español). What is stored stays English.
  const stageNameShown = (id: string, field: 'label' | 'short' = 'label'): string => {
    const s = template.stages.find((x) => x.id === id);
    if (!s) return id;
    return (field === 'short' && stageText(locale, template.key, s, 'short')) || stageText(locale, template.key, s, 'label');
  };
  const shownStageByEnglish = (english: string): string => {
    const s = template.stages.find((x) => x.label === english || x.short_label === english);
    return s ? stageNameShown(s.id, s.label === english ? 'label' : 'short') : english;
  };
  // What Go waits for: its request in this language when the run still holds
  // it (the stop reason is that request's English), else the reason by shape.
  const shownGoWaitingLine = (line: string): string => {
    const need = go.run?.needs ?? null;
    if (need && line === describeNeed(need, go.stageLabelFor).message) {
      return describeNeed(need, (id) => stageNameShown(id, 'short'), {}, locale).message;
    }
    return shownGoWaiting(locale, line, shownStageByEnglish) ?? line;
  };
  const repairsTried = unsettledRepairs(state, go.steps);
  const outstandingShow: OutstandingShow = { stage: (id) => stageNameShown(id, 'short'), waiting: shownGoWaitingLine, repair: (id) => repairsTried[id] };
  const outstandingOtherShown = outstandingBeyondCriteria(outstanding, stageId).map((item) => shownOutstanding(item, locale, outstandingShow));
  // Go stopped on the objective check: the pause notice offers Go's own action.
  const objectiveNeed =
    go.run && !go.run.ended_at && go.run.status === 'awaiting_decision' && go.run.needs?.kind === 'objective_check' ? go.run.needs : null;
  const completion = {
    ...completionSummary(template, state, context, {
      goWaiting,
      objectiveUnmet: objectiveAssessment ? { blockers: objectiveAssessment.blockers.map((b) => b.need), next: executableNext(objectiveAssessment)?.title ?? null } : null,
      objectiveNotRechecked: objectiveStale,
      approvalsOnEarlier,
    }),
    // The finish dialog names the document that is delivered, not the stage that first drafted it (6 Nov, production book test).
    ...(deliverable ? { deliverable } : {}),
  };
  // The sidebar counts what Go stops on, not only stage statuses (12 Oct).
  // Go stopped on the objective check: the list says it as the objective's item, the caption says Go waits (L-479).
  const progressCaption = progressCaptionText(progress, state.project_status === 'finalized', completion.outstanding, Boolean(goStopped) && goWaiting === null);
  const assessedEvent = [...(events ?? [])].reverse().find((e) => e.type === 'objective_assessed');
  const assessedLatest = latestObjectiveAssessment(events ?? []);
  const readinessCheck = assessedLatest
    ? { outcome: assessedLatest.outcome, versionId: (assessedEvent?.payload as { basis?: { version_id?: string } } | undefined)?.basis?.version_id ?? null }
    : null;
  const overall = overallStatus({
    outstanding: completion.outstanding,
    finalized: project.status === 'finalized',
    repairFailed: !go.active && go.run?.needs?.kind === 'repair_stuck',
    waitingOnUser: !go.active && !go.run?.ended_at && go.run?.status === 'awaiting_decision',
    openActions: openSystemTasks(recommendations.tasks, state).length,
    // Every stage done or skipped, as the rail counts them: never beside "0 done · 1 to go" (12 Dec production pass: a
    // quick answer with its draft ready read "All stages done · Finish to close", and before that "Complete").
    allStagesDone: completion.notStarted === 0 && completion.leftOpen === 0 && completion.blocked === 0 && progress.remaining === 0 && progress.awaiting === 0 && progress.reapprove === 0,
  });
  const overallLine = overall === 'in_progress' ? null : (
    <div data-overall-status={overall} className="mt-0.5 text-label font-semibold text-[var(--on-surface)]">{t(`status.${overall}` as const)}</div>
  );
  // The deliverable's latest objective check, for the finished screen (C4).
  const deliverableHead = deliverable ? bundles?.[deliverable.id]?.versions.at(-1) : undefined;
  const deliverableEvaluation = deliverableHead ? evaluations?.[deliverableHead.id] : undefined;

  /** Score the deliverable against the objective. 1 model call, on request. */
  const checkAgainstObjective = async () => {
    if (!deliverable) return;
    const content =
      deliverable.renderer === 'long_form'
        ? formatManuscript(deliverableSections)
        : (deliverableBundle?.versions.at(-1)?.content ?? '');
    if (!content.trim()) {
      setObjectiveCheck({ running: false, result: null, error: t('wsa.nothingToCheck') });
      return;
    }
    setObjectiveCheck({ running: true, result: null, error: null });
    try {
      const response = await api.evaluateStageArtifact({
        inputs: inputsFrom(project),
        stage: {
          id: deliverable.id,
          label: `${deliverable.label} — the finished deliverable`,
          renderer: 'prose',
          entry_prompt_hint: `Judge the finished deliverable against the project objective: does it deliver what was asked, for the audience named? ${deliverable.entry_prompt_hint ?? ''}`,
          artifact_kind: deliverable.expected_artifacts[0]?.kind ?? '',
          exit_criteria: [],
        },
        content,
        digest: buildStageDigest(template, state, project, stageBundles, deliverable.id),
        // The record the verdict rests on (L-505).
        ...(events ? { history: checkRecord(template, stageBundles, events, deliverable.id, content) } : {}),
        model: project.model,
      });
      setObjectiveCheck({ running: false, result: response.evaluation, error: null });
    } catch (e) {
      setObjectiveCheck({
        running: false,
        result: null,
        error: e instanceof Error && e.message ? t('wsa.checkDidNotRunWhy', { message: e.message }) : t('wsa.checkDidNotRun'),
      });
    }
  };

  // A left-open stage can be closed even after the project is finished:
  // "12 done · 1 to go" on a finished Book was exactly that stage.
  const canMarkComplete =
    evaluation.canAdvance &&
    !isDone(stageState?.status) &&
    ((isCurrent && project.status !== 'finalized') || Boolean(stageState?.left_open) || reopenedHere);

  const moreActions: MoreAction[] = [
    ...(canMarkComplete
      ? [{ id: 'mark-complete', label: t('ws.markComplete'), icon: 'task_alt', group: MORE_GROUPS.stage, hint: t('wsa.markCompleteHint'), onSelect: () => void markComplete() }]
      : []),
    isBlocked
      ? { id: 'unblock', label: t('wsa.continueStage'), icon: 'lock_open', group: MORE_GROUPS.stage, hint: t('wsa.continueStageHint'), onSelect: () => void setBlocked(null) }
      : { id: 'block', label: t('wsa.markStuck'), icon: 'block', group: MORE_GROUPS.stage, hint: t('wsa.markStuckHint'), onSelect: () => setBlocking(true) },
    ...(draftable && hasContent
      ? [{ id: 'regenerate', label: t('wsa.regenerate'), icon: 'refresh', group: MORE_GROUPS.stage, hint: t('wsa.regenerateHint'), onSelect: () => setConfirmingRegenerate(true) }]
      : []),
    ...(draftable && !hasContent && primaryAction.kind !== 'draft'
      ? [{ id: 'draft', label: t('na.draftStage'), icon: 'auto_awesome', group: MORE_GROUPS.stage, hint: t('wsa.draftHint'), onSelect: () => generation.generate() }]
      : []),
    ...(toolsAvailable
      ? [
          ...(truncated && primaryAction.kind !== 'continue_writing'
            ? [{ id: 'continue', label: t('na.continueWriting'), icon: 'play_arrow', group: MORE_GROUPS.stage, hint: t('wsa.continueHint'), onSelect: () => void tools.run('continue') }]
            : []),
          ...REWRITE_TOOLS.map((tool) => ({ id: tool.kind, label: t(`tool.${tool.kind}`), icon: tool.icon, group: MORE_GROUPS.rewrite, onSelect: () => void tools.run(tool.kind) })),
          ...CRITIQUE_TOOLS.map((tool) => ({ id: tool.kind, label: t(`tool.${tool.kind}`), icon: tool.icon, group: MORE_GROUPS.critique, onSelect: () => void tools.run(tool.kind) })),
        ]
      : critiqueOnly
        ? CRITIQUE_TOOLS.map((tool) => ({ id: tool.kind, label: t(`tool.${tool.kind}`), icon: tool.icon, group: MORE_GROUPS.critique, onSelect: () => void tools.run(tool.kind) }))
        : []),
    ...(draftable && hasContent && Boolean(stageEvaluation.evaluate) && primaryAction.kind !== 'evaluate'
      ? [{
          id: 'evaluate',
          label: headEvaluation ? t('wsa.checkAgain') : t('wsa.checkOnce'),
          icon: 'rule',
          group: MORE_GROUPS.stage,
          hint: t('wsa.checkHint'),
          onSelect: () => stageEvaluation.evaluate?.(),
        }]
      : []),
  ];

  const finishedHintBar = (
    <div role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface-container-high)] px-4 py-2.5">
      <span className="material-symbols-outlined text-[18px] text-[var(--on-surface-variant)]" aria-hidden>lock</span>
      <span className="text-label text-[var(--on-surface)]">
        {t('ws.finishedHint')}
      </span>
      <button
        onClick={() => void reopenStage()}
        className="rounded-lg bg-[var(--pm-primary)] px-3 py-1 text-label font-semibold text-[var(--on-primary)] hover:opacity-90"
      >
        {t('ws.editStage')}
      </button>
    </div>
  );
  // Approving a reopened outline is what it was reopened for: the outline stage
  // closes again, and the user is taken to Drafting — reopened if it was done —
  // where the new chapter is waiting to be written (Sean, 25 Oct).
  // The stage events are written before the manuscript: materialising ends in a
  // reload that does not wait, and one that read the events first put the old
  // list back over them, so the rail said Reopened until the page was reloaded
  // (prod pass, 26 Oct).
  const approveOutlineHere = async (version: ArtifactVersion, doc: OutlineDocument) => {
    const closing = explicitOutlineHere && reopenedHere;
    const reopenDrafting =
      closing && draftingStage && draftingStage.id !== state.current_stage_id && isDone(state.stages[draftingStage.id]?.status);
    if (closing) await markComplete(version.id);
    if (reopenDrafting) await appendEvent({ type: 'stage_reopened', stage_id: draftingStage.id });
    await materialiseOutline(version, doc);
    if (closing && draftingStage) setViewingStageId(draftingStage.id === state.current_stage_id ? null : draftingStage.id);
  };

  // Book drafting: the outline is a stage of its own, behind the cursor, and the
  // way back to it was a "Go back to Outline" under More. Sean (25 Oct, on a
  // phone): "can you go back and add sections or chapters? … we couldn't
  // figure out how". This reopens the outline and takes the user to it.
  const outlineStage = template.outline_stage === 'explicit' ? outlineStageFor(template) : null;
  const addSectionsFrom =
    // Shown on Drafting whether or not it is the stage in hand: a book at
    // Critique is where a missing chapter is noticed.
    outlineStage && outlineStage.id !== stage.id && stage.renderer === 'long_form' && project.status !== 'finalized'
      ? outlineStage
      : null;
  const addSections = async () => {
    if (!addSectionsFrom) return;
    const status = state.stages[addSectionsFrom.id]?.status;
    if (isDone(status) || status === 'skipped') {
      try {
        await appendEvent({ type: 'stage_reopened', stage_id: addSectionsFrom.id });
      } catch (e) {
        setTransitionError(e instanceof Error && e.message ? t('wsa.failedWhy', { message: e.message }) : t('wsa.failed'));
        return;
      }
    }
    setViewingStageId(addSectionsFrom.id === state.current_stage_id ? null : addSectionsFrom.id);
    setScrollToOutline(true);
  };

  // What Go may name is what the stage bar and the page draw, built from the
  // same values. Only for the stage the project is on: a stage being browsed
  // shows other buttons, and Go does not work there.
  const pageControls = isCurrent && project.status !== 'finalized'
    ? stageControls({
        primary: primaryAction,
        more: moreActions,
        options: transitions,
        nextStageLabel: nextStage ? stageText(locale, template.key, nextStage, 'short') : null,
        stageName: shownStageName,
        openApprovals: evaluation.criteria.filter((c) => c.manual && !c.satisfied),
        lookupNoun: rendererHoldsItems(stage.renderer) && hasContent ? (itemSchemaFor(stage).lookup?.noun ?? null) : null,
        dataPanel: true,
        proposals: context.itemsProposed?.[stage.id] ?? 0,
        proposeRows: rendererHoldsItems(stage.renderer) && proposeTargets(parseItems(stageBundles[stage.id]?.versions.at(-1)?.content) ?? [], itemSchemaFor(stage)).length > 0,
        nextStep: nextStep && nextStep.kind !== 'working' ? nextStep.label : null,
        addSections: Boolean(addSectionsFrom),
        earlierVersions: isEditable ? (stageBundles[stage.id]?.versions ?? []).slice(0, -1).map((v) => v.version_number) : [],
        ...(stage.renderer === 'assess' && isEditable
          ? { assess: { sample: Boolean(batchAwaited(stage, stageBundles[stage.id]?.versions.at(-1)?.content)?.offered) } }
          : {}),
        go: isCurrent
          ? goPanelControls(go.run ? {
              status: go.run.status, ended_at: go.run.ended_at, pending: Boolean(go.pendingStep),
              continuable: go.run.policy === go.policy && go.run.budget_steps === go.budget,
              asking: go.run.status === 'awaiting_decision' && !go.pendingStep && go.run.needs?.kind === 'answer_question',
            } : null)
          : [],
      })
    : null;
  // Read by the Go loop when it plans a move, never during render.
  // Not Go's own panel: its buttons change while it runs, and Go names the
  // page's buttons, not its own (the chat gets them all).
  controlsRef.current = pageControls?.filter((c) => c.place !== 'go_panel' && c.place !== 'next_step') ?? null;
  // What the side chat's last reply could be wrong about, as it is now (31 Oct).
  const chatPageNow = {
    stage_status: stageStatusLine(state.stages[stage.id]),
    go_run: go.run ? { status: go.run.status } : null,
    buttons: pageControls ?? null,
    versions: stageVersions.slice(-8).map((v) => ({
      number: v.version_number, made_by: '', cut_off: v.finish_reason === 'length',
      shown: v.id === (activeVersionId ?? stageVersions.at(-1)?.id),
    })),
  } as Parameters<typeof pageSnapshot>[0];
  // Check and chapter stages: the work is the table or the chapters, so the
  // supporting panels fold to a line each (3 Oct call).
  // The simple setup folds them on every stage (Sean, 18 Oct, email 7): the
  // checklist still opens by itself when a box is the user's to tick.
  const foldStageExtras = simpleExperience || stage.renderer === 'review' || stage.renderer === 'long_form';
  const showDials = isCurrent && draftable && hasContent;
  const dials = (
    <CritiqueStyleControl
      intensity={project.critique_intensity ?? 'standard'}
      tone={project.critique_tone ?? 'neutral'}
      onChange={onPatchProject}
    />
  );
  const chatEditsProse =
    !rendererHoldsItems(stage.renderer) && stage.renderer !== 'outline' && stage.renderer !== 'long_form';
  // 15–17 Oct (Sean): "Should we be able to change it in summary?" A later
  // stage that cannot rewrite the deliverable says where it is changed, with
  // the way there — rather than leaving "Change it" greyed out.
  // 15 Nov (Sean, again on a summary stage): shown whenever the deliverable is
  // another stage, not only once it is done.
  const editElsewhere =
    isCurrent && !chatEditsProse && deliverable && deliverable.id !== stage.id && project.status !== 'finalized'
      ? {
          label: deliverable.short_label,
          onOpen: () => {
            setViewingStageId(deliverable.id);
            setFocusEdit(true);
          },
        }
      : undefined;
  // The stuck card names the stage bar's own transition button in the words
  // that are on the page ("Continue to X" or "Override and continue to X").
  // The stage Go is asking about, when its newest version came from applied
  // findings: the question card shows what that version changed (19 Oct).
  const goAskedOn = go.steps.at(-1)?.stage_id ?? state.current_stage_id;
  const [goPrior, goLatest] = goAskedOn ? (stageBundles[goAskedOn]?.versions ?? []).slice(-2) : [];
  const goLatestChange = goPrior && goLatest && APPLIED_SOURCES.has(goLatest.source_operation)
    ? {
        stageLabel: template.stages.find((s) => s.id === goAskedOn)?.label ?? 'the stage',
        version: goLatest.version_number, previous: goPrior.version_number,
        before: goPrior.content, after: goLatest.content, summary: goLatest.change_summary ?? '',
      }
    : null;

  const goNeedContextOnPage = {
    ...goNeedContext,
    advanceControl: pageControls?.find((c) => c.id === 'advance')?.label ?? null,
  };

  // Revision and editing are long-form stages with no manuscript of their own:
  // they work on the one Drafting wrote. Without this they showed "no approved
  // outline" to someone who had just finished drafting a whole book.
  const manuscript =
    stage.renderer === 'long_form' &&
    !stageArtifact?.long_form &&
    draftingStage &&
    draftingStage.id !== stage.id
      ? (stageBundles[draftingStage.id]?.artifact ?? stageArtifact)
      : stageArtifact;

  const longFormContext =
    stage.renderer === 'long_form'
      ? {
          project,
          artifactId: manuscript?.id ?? null,
          stageId: stage.id,
          state: manuscript?.long_form ?? null,
          approvedOutlineVersionId: approvedOutlineVersionId(events ?? []),
          onRefresh: () => onReload?.(),
          revise: revisionBrief(template, stage.id, stageBundles, state),
          stageHint: stage.entry_prompt_hint,
          mode: modeForStage(project, stage),
          onPanelStep: reportPanelStep,
          // Snapshots go on the artifact that holds the manuscript — Drafting's,
          // for Revision and Editing — through the store.
          appendManuscriptVersion:
            appendStageVersion && manuscript?.stage_id
              ? (version: NewVersion) =>
                  appendStageVersion(manuscript.stage_id!, getStage(template, manuscript.stage_id!)?.label ?? stage.label, version, undefined, { writtenFor: stage.id })
              : undefined,
          emptyHint:
            template.outline_stage === 'explicit'
              ? 'Approve an outline on the Outline stage, and drafting will follow it.'
              : `This workflow builds its outline from the stages before it. Approve it on the ${
                  draftingStage?.short_label ?? 'Drafting'
                } stage, and drafting will follow it.`,
        }
      : undefined;

  const completionDialog = isCurrent && finishing ? (
    <CompletionDialog
      summary={completion}
      early={Boolean(finishing.option.early)}
      stated={finishing.limitation}
      show={outstandingShow}
      busy={busy}
      error={transitionError}
      check={objectiveCheck}
      onCheck={() => void checkAgainstObjective()}
      onConfirm={(reason) => {
        const { option, note } = finishing;
        // Kept open, saying "Finishing…", until the project is
        // finished (it closes then) or the move fails (it says why).
        // Finishing past open work is a deviation, so its reason is
        // recorded on project_finalized with what was still open.
        const why = reason
          ? [note, `Finished with ${completion.outstanding.length} item(s) still open: ${completion.outstanding.map(describeOutstanding).join('; ')}. Reason: ${reason}`]
              .filter(Boolean)
              .join(' — ')
          : note;
        if (reason) {
          void recordDecision(project.id, project.user_id, {
            decision_type: 'finalize', version_id: headVersion?.id ?? null, rationale: reason,
            metadata: { open: completion.outstanding.map(describeOutstanding) },
          }).catch(() => undefined);
        }
        void handleTransition(option, why, undefined, option.early ? completion.outstanding : undefined);
      }}
      onCancel={() => {
        setFinishing(null);
        setTransitionError(null);
        setObjectiveCheck({ running: false, result: null, error: null });
      }}
      onViewStage={(id) => {
        setFinishing(null);
        setViewingStageId(id);
      }}
    />
  ) : null;

  return (
    // The project's own accent, if it has one (14 Oct call), for everything on its page.
    <div className="flex min-h-screen" style={accentVariables(project.accent) as React.CSSProperties}>
      {/* FR-09: what is about to happen, before it happens. Opening this makes
          no model call — everything on it is computed from rows already in
          memory, and nothing is spent until Apply is pressed. */}
      {recommendations.previewing && (
        <ApplyPreview
          selected={recommendations.previewRows}
          headVersionNumber={headVersion?.version_number ?? null}
          stageLabel={stageText(locale, template.key, stage, 'short')}
          applying={recommendations.busy}
          error={recommendations.error}
          onRemove={recommendations.removeFromPreview}
          onApply={(options) => void recommendations.confirmApply(options)}
          onCancel={recommendations.closePreview}
        />
      )}

      {/* The template name and the progress line are the only persistent
          orientation anywhere in the app — where you are and how much is left.
          They were set in the smallest size available, below the stage names
          they are meant to caption. The name is now a title and the progress a
          label, so the block reads top-down instead of flat. */}
      <StageRailAside
        header={
          <>
            <div className="text-title text-[var(--on-surface)]">{workflowName}</div>
            <div className="mt-1 text-label text-[var(--on-surface-variant)]">{progressCaption}</div>
            {overallLine}
          </>
        }
        rail={(compact) => (
          <StageRail
            template={template}
            state={state}
            nextSuggestedId={nextSuggested}
            onSelect={(id) => (reapprove[id] ? showApproval(id) : openStage(id))}
            approvalPendingIds={approvalPendingIds}
                readyIds={readyIds}
            projectOpenOn={projectOpenOn}
            openFindings={openFindings}
            reapprove={reapprove}
            declined={declinedStages}
            currentVersions={headNumbers}
            compact={compact}
            viewingId={stage?.id}
            onAddStage={appendStageVersion && project.status !== 'finalized' && !project.example_key ? addStageByHand : undefined}
          />
        )}
      />

      {/* Below 768px the rail is hidden and, until now, replaced by nothing at
          all: on a narrow window or a phone there was no way to see the other
          stages, let alone move between them. The same rail is offered here as
          a drawer over the work, opened from a bar that doubles as the
          orientation the desktop rail provides — it is the only place a narrow
          viewport can learn what stage it is on out of how many.

          One `StageRail`, two placements. `md:hidden` on this and `md:block`
          on `StageRailAside` means exactly one is ever shown. */}
      {mobileRailOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="absolute inset-0 bg-[var(--inverse-surface)]/40"
            onClick={() => setMobileRailOpen(false)}
            aria-hidden
          />
          <nav
            aria-label={t('rail.label')}
            className="relative flex h-full w-[280px] max-w-[85vw] flex-col overflow-y-auto bg-[var(--surface-container-lowest)] px-2 py-5 sidebar-scroll"
          >
            <div className="mb-5 flex items-start gap-2 px-3">
              <div className="min-w-0 flex-1">
                <div className="text-title text-[var(--on-surface)]">{workflowName}</div>
                <div className="mt-1 text-label text-[var(--on-surface-variant)]">{progressCaption}</div>
          {overallLine}
              </div>
              <button
                onClick={() => setMobileRailOpen(false)}
                aria-label={t('ws.closeStages')}
                className="-mt-1 shrink-0 rounded-lg p-1.5 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)] hover:text-[var(--on-surface)]"
              >
                <span aria-hidden className="material-symbols-outlined text-[20px]">
                  close
                </span>
              </button>
            </div>

            <StageRail
              template={template}
              state={state}
              projectOpenOn={projectOpenOn}
              openFindings={openFindings}
              reapprove={reapprove}
              declined={declinedStages}
            currentVersions={headNumbers}
              nextSuggestedId={nextSuggested}
              approvalPendingIds={approvalPendingIds}
                readyIds={readyIds}
              onSelect={(stageId) => {
                setViewingStageId(stageId);
                // Picking a stage is the point of the drawer; leaving it open
                // over the stage you just chose hides the answer.
                setMobileRailOpen(false);
              }}
            />
          </nav>
        </div>
      )}

      <main
        ref={mainZone}
        data-version-tint={tintStyle ? '' : undefined}
        className="min-w-0 flex-1 px-6 py-10 transition-colors duration-200 md:px-10"
        style={tintStyle ? ({ ...tintStyle, background: 'var(--background)' } as React.CSSProperties) : undefined}
      >
        <div className="mx-auto max-w-[820px]">
          {/* Go's controls, pinned while its panel is scrolled away (2 Oct: "you should see
              [the play button] all the time"). The panel fills this; it is empty otherwise. */}
          {isCurrent && appendStageVersion && project.status !== 'finalized' && (
            <div ref={setGoDockHost} className="sticky top-3 z-20 empty:hidden" />
          )}
          {/* The narrow-viewport counterpart to the rail: where you are, how
              much is left, and the way to the rest of the stages. Hidden from
              md up, where the rail itself says all three. */}
          <button
            onClick={() => setMobileRailOpen(true)}
            aria-expanded={mobileRailOpen}
            className="mb-4 flex w-full items-center gap-3 rounded-xl bg-[var(--surface-container-lowest)] px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)] md:hidden"
          >
            <span
              aria-hidden
              className="material-symbols-outlined text-[20px] text-[var(--on-surface-variant)]"
            >
              list_alt
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-title text-[var(--on-surface)]">
                {stageText(locale, template.key, stage, 'short')}
              </span>
              <span className="block text-label text-[var(--on-surface-variant)]">
                {t('stageHead.position', { index: stageIndex + 1, total: template.stages.length })}
                {progress.leftOpen > 0 && t('ws.leftOpenCount', { count: progress.leftOpen })}{progress.reapprove > 0 && t('ws.reapproveCount', { count: progress.reapprove })}{t('ws.toGo', { count: progress.remaining })}
              </span>
              {overall !== 'in_progress' && (
                <span data-overall-status-phone className="block truncate text-label font-semibold text-[var(--on-surface)]">{t(`status.${overall}` as const)}</span>
              )}
            </span>
            <span
              aria-hidden
              className="material-symbols-outlined text-[20px] text-[var(--on-surface-variant)]"
            >
              chevron_right
            </span>
          </button>

          <div className="mb-4 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => openBeside(reader.id)}
              className="hidden items-center gap-1.5 rounded-lg bg-[var(--surface-container-low)] px-3 py-1.5 text-label text-[var(--on-surface-variant)] hover:text-[var(--on-surface)] md:inline-flex"
            >
              <span aria-hidden className="material-symbols-outlined text-[16px]">
                splitscreen_right
              </span>
              {reader.id ? t('ws.otherProject') : t('ws.openAnother')}
            </button>
            <button
              ref={chatToggleRef}
              onClick={() => setChatOpen((open) => !open)}
              aria-expanded={chatOpen}
              aria-controls="stage-side-chat"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-low)] px-3 py-1.5 text-label text-[var(--on-surface-variant)] hover:text-[var(--on-surface)]"
            >
              <span aria-hidden className="material-symbols-outlined text-[16px]">
                forum
              </span>
              {chatOpen ? t('ws.hideChat') : t('ws.sideChat')}
            </button>
          </div>

          {!isCurrent && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <button
                onClick={() => setViewingStageId(null)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-low)] px-3 py-1.5 text-label text-[var(--on-surface-variant)] hover:text-[var(--on-surface)]"
              >
                <span className="material-symbols-outlined rtl:-scale-x-100 text-[16px]">arrow_back</span>
                {t(stageIndex > template.stages.findIndex((s) => s.id === state.current_stage_id) ? 'ws.viewingLater' : 'ws.viewingEarlier', {
                  stage: (() => {
                    const here = getStage(template, state.current_stage_id);
                    return here ? stageText(locale, template.key, here, 'short') : '';
                  })(),
                })}
              </button>
              {/* PM-13: moved past, not finished — and closable from here, which
                  is the only place it could be once the cursor has moved on. */}
              {/* Which of the three it is, said first: looking, finishing, or
                  editing (1 Oct, item 28: "not always obvious whether I am
                  viewing it, reopening it, editing it, or changing the
                  current project state"). */}
              {!isEditable && (
                <span className="text-label text-[var(--on-surface-variant)]">
                  {state.stages[stage.id]?.status === 'not_started' || !state.stages[stage.id]
                    ? t('ws.notReached')
                    : viewedStale
                      ? t('ws.staleNote', { reason: shownCheckText(locale, plainReason(viewedState?.stale?.reason)) })
                      : t('ws.viewOnly')}
                </span>
              )}
              {/* The recheck itself, from the stage that is waiting for it: the
                  same as "Apply and continue" — Go rechecks the changed stages
                  in order, before anything is asked of the final work. */}
              {viewedStale && !(go.run?.needs?.kind === 'repair_stuck') && (
                <button
                  onClick={() => void continueWork()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--pm-primary)] px-3.5 py-1.5 text-label font-semibold text-[var(--on-primary)] hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/50 focus:ring-offset-2"
                >
                  <span className="material-symbols-outlined text-[16px]">refresh</span>
                  {t('ws.recheckNow')}
                </button>
              )}
              {isEditable && !reopenedHere && (
                <span className="text-label text-[var(--on-surface-variant)]">
                  {t('ws.leftOpenNote')}
                </span>
              )}
              {/* C5: view, reopen, close again — and the work after it is
                  marked for a recheck if what it was built on changed. */}
              {reopenedHere && (
                <span className="text-label text-[var(--on-surface-variant)]">
                  {t('ws.reopenedNote')}
                </span>
              )}
              {/* 16 Oct (Sean): "Reopen and edit button should be more
                  prominent" — the one way to change finished work, so it is
                  the primary button, with what it does said beside it. */}
              {canReopen && (
                <>
                  <button
                    ref={editButtonRef}
                    onClick={() => void reopenStage()}
                    className={viewedStale
                      ? 'inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-highest)] px-3 py-1.5 text-label font-semibold text-[var(--on-surface)] hover:opacity-90'
                      : 'inline-flex items-center gap-1.5 rounded-lg bg-[var(--pm-primary)] px-3.5 py-1.5 text-label font-semibold text-[var(--on-primary)] hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/50 focus:ring-offset-2'}
                  >
                    <span className="material-symbols-outlined text-[16px]">edit</span>
                    {t('ws.editStage')}
                  </button>
                  <span className="text-label text-[var(--on-surface-variant)]">{t('ws.recheckNote')}</span>
                </>
              )}
              {canMarkComplete && !isCurrent && (
                <button
                  onClick={() => void markComplete()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-highest)] px-3 py-1.5 text-label font-semibold text-[var(--on-surface)] hover:opacity-90"
                >
                  <span className="material-symbols-outlined text-[16px]">task_alt</span>
                  {t('ws.markComplete')}
                </button>
              )}
            </div>
          )}

          <NextActionBar
            action={nextStep}
            go={{ phase: go.phase, pendingStep: Boolean(go.pendingStep), authorizing: Boolean(go.authorizing), error: go.error }}
            onAct={async (a) => {
              if (a.kind === 'apply_continue_reopened' || a.kind === 'apply_continue') await continueWork();
              else if (a.kind === 'resume') await go.go();
              else if (a.kind === 'answer_go') showGo();
            }}
            onShowGo={showGo}
          />

          {/* FR-20. Above the stage header rather than inside it: exporting is
              a property of the project, not of whichever stage happens to be
              open, and burying it in a stage would make it look like one. */}
          <div className="mb-3 flex flex-wrap justify-end gap-2">
            <ProjectTimeline
              projectId={project.id}
              template={template}
              events={events ?? []}
              stages={stageBundles}
              onOpen={(id, versionId) => {
                const target = id === state.current_stage_id ? null : id;
                // The stage on the page, however it was reached (L-377, Cedar Ridge: opening v1 of the stage in
                // view did nothing after the rail had set it by its own id).
                if (id === stageId) setActiveVersionId(versionId);
                else {
                  openVersionRef.current = versionId;
                  setViewingStageId(target);
                }
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
            <FullDocumentReader bundle={readerBundle} selected={selectedForReader} />
            <ExportMenu
              onExported={() => {
                // The document goes out from the stage that writes it: offer to record that it went.
                const from = deliverableStage(template);
                if (!from || !stageBundles[from.id]?.versions.length) return;
                if (from.id !== stage.id) setViewingStageId(from.id === state.current_stage_id ? null : from.id);
                setAskSentOn(from.id);
              }}
              bundle={readerBundle}
              full={exportBase}
              selected={selectedForReader}
            />
          </div>

          {latestTemplate && !upgradeDismissed && isCurrent && (
            <UpgradeBanner
              name={template.name}
              fromVersion={template.version}
              toVersion={latestTemplate.version}
              diff={templateDiff(pinnedTemplate, latestTemplate)}
              busy={upgrading}
              onUpgrade={() => void upgradeTemplate()}
              onDismiss={() => setUpgradeDismissed(true)}
            />
          )}

          <StageHeader
            stage={{
              ...stage,
              label: inFormWords(stageText(locale, template.key, stage, 'label'), workForm),
              entry_guidance: inFormWords(stageText(locale, template.key, stage, 'guidance'), workForm),
              // Why each mode suits the stage, in the interface's language (client, 21 Oct).
              recommended_modes: stage.recommended_modes.map((r) => ({ ...r, reason: shownModeReason(template.key, stage.id, r.mode, r.reason) })),
            }}
            status={state.stages[stage.id]?.status ?? 'not_started'}
            skippedReason={state.stages[stage.id]?.skipped_reason}
            position={{ index: stageIndex + 1, total: template.stages.length }}
            // Picking a mode is the user's override: it is used on every stage (13 Oct).
            onPickMode={isCurrent ? (mode) => onPatchProject({ mode: mode as Project['mode'], stage_modes: 'project' }) : undefined}
            currentMode={modeForStage(project, stage)}
            thinking={thinkingFor(project, { recommended_modes: stage.recommended_modes.map((r) => ({ ...r, reason: shownModeReason(template.key, stage.id, r.mode, r.reason) })) })}
            thinkingChoice={thinkingValue(project)}
            onPickThinking={isCurrent && project.status !== 'finalized' ? (v, own) => onPatchProject(own ? ownRolePatch(own) : thinkingPatch(v, project.mode)) : undefined}
            leftOpen={Boolean(state.stages[stage.id]?.left_open)}
            isCurrent={isCurrent}
            approvalPending={approvalPendingIds.has(stage.id)}
            hasDraft={Boolean(context.artifactNonEmpty[stage.id])}
            awaitingApproval={reapprove[stage.id] ? { version: reapprove[stage.id].version, current: reapprove[stage.id].current } : null}
            uncheckedVersion={(() => {
              // A version saved after the stage was finished, which no check has read (L-408).
              const st = state.stages[stage.id];
              const shown = stageVersionList.at(-1);
              if (!shown || !st?.evidence_version_id || shown.id === st.evidence_version_id) return null;
              const e = evaluations?.[shown.id];
              if (e && !isFailedEvaluation(e)) return null;
              if (finalCheck && finalCheck.status !== 'unchecked' && finalCheck.status !== 'checking' && finalCheck.status !== 'failed') return null;
              return shown.version_number;
            })()}
            checks={checksOnStage(stage.id, stageVersionList, (vid) => { const e = evaluations?.[vid]; return Boolean(e && !isFailedEvaluation(e)); }, events)}
          />
          <StageStatusLine line={stageStatus} />
          {reviewChecked?.checked && (
            <p data-review-checked className="mt-1 text-label text-[var(--on-surface-variant)]">
              {(() => {
                const checked = `${stageNameShown(reviewChecked.checked.stage.id, 'short')} v${reviewChecked.checked.version.version_number}`;
                const live = reviewChecked.live ? `${stageNameShown(reviewChecked.live.stage.id, 'short')} v${reviewChecked.live.version.version_number}` : null;
                return reviewChecked.same
                  ? t('rc.same', { review: stageNameShown(stage.id, 'short'), checked, live: live && live !== checked ? ` (${live})` : '' })
                  : reviewChecked.coveredBy
                    ? t('rc.covered', { review: stageNameShown(stage.id, 'short'), checked, live: live ?? t('rc.liveUnsaved'), by: stageNameShown(reviewChecked.coveredBy.id, 'short') })
                    : t('rc.changed', { review: stageNameShown(stage.id, 'short'), checked, live: live ?? t('rc.liveUnsaved') });
              })()}
            </p>
          )}
          {viewedLine && (
            <p data-viewed-version className="mt-1 mb-4 text-label text-[var(--on-surface-variant)]">{viewedLine}</p>
          )}
          {(() => {
            const left = leftAsIs.find((l) => l.stage_id === stage.id);
            if (!left) return null;
            const date = left.at ? new Date(left.at).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '';
            return (
              <p data-left-as-is className="mt-1 mb-3 text-label text-[var(--on-surface-variant)]">
                <span aria-hidden className="material-symbols-outlined me-1 align-[-3px] text-[16px]">front_hand</span>
                {left.quote ? t('imp.leftAsIs', { date, quote: shownQuote(left.quote) }) : t('imp.leftAsIsNoQuote', { date })}
              </p>
            );
          })()}
          <OutdatedNote record={outdatedHere} stageName={(id) => stageNameShown(id, 'short')} onOpenStage={(id) => (reapprove[id] || approvalPendingIds.has(id) ? showApproval(id) : openStage(id))} />
          <VersionConflictsNote conflicts={conflictsNow} stageName={(id) => stageNameShown(id, 'short')} onOpenStage={(id) => (reapprove[id] || approvalPendingIds.has(id) ? showApproval(id) : openStage(id))} />
          {project.status !== 'finalized' && (
            <PendingCorrectionsNote
              corrections={context.pendingCorrections?.[stage.id] ?? []}
              disabled={go.active}
              onOpenCheck={(id) => openStage(id)}
              onApply={appendStageVersion ? async () => {
                // Made in code, exactly as accepted, on the stage's current version (L-505).
                const list = context.pendingCorrections?.[stage.id] ?? [];
                const head = stageBundles[stage.id]?.versions.at(-1);
                const fixed = head ? applyCorrections(head.content, list) : null;
                if (!head || !fixed || !list.length) return false;
                const from = [...new Set(list.map((c) => `${c.fromLabel} v${c.fromVersion}`))].join(' and ');
                const said = list.map((c) => (c.replacement !== null ? `"${c.old}" → "${c.replacement}"` : `took out "${c.old}"`)).join('; ');
                await appendStageVersion(stage.id, stage.label, {
                  content: fixed, source_operation: 'stage_edit', base_content: head.content,
                  instruction: `Made the corrections ${from} accepted, exactly as accepted: ${said}`.slice(0, 1_000),
                  model: project.model, mode: project.mode,
                  change_summary: `Made the ${list.length === 1 ? 'correction' : `${list.length} corrections`} ${from} accepted — ${said}`.slice(0, 300),
                });
                return true;
              } : undefined}
            />
          )}
          <WebFoundNotice projectId={project.id} stageId={stage.id} />
          <SentRecord
            head={headVersion ? { id: headVersion.id, version_number: headVersion.version_number } : null}
            records={sharedByStage[stage.id] ?? []}
            reviewStateOf={(r) => {
              // A review link's state is the review's own (8 Dec): by its id, or, for links recorded before ids, by version and reviewer.
              const row = reviews.find((x) => (r.reviewId ? x.id === r.reviewId : x.version_id === r.versionId && reviewerLabel(x) === r.to));
              return row ? reviewState(row) : null;
            }}
            behind={sentBehind.find((b) => b.stageId === stage.id) ?? null}
            canRecord={Boolean(appendStageVersion)}
            askOpen={askSentOn === stage.id}
            onAsked={() => setAskSentOn(null)}
            onRecord={async (input) => {
              await appendEvent({
                type: 'version_shared',
                stage_id: stage.id,
                actor: 'user',
                payload: sharedPayload({ recordId: newRecordId(), ...input }),
              });
            }}
            onUndo={async (record) => {
              await appendEvent({ type: 'version_shared', stage_id: stage.id, actor: 'user', payload: undoPayload(record) });
            }}
            onShare={(purpose) => setShareOn({ stageId: stage.id, purpose })}
          />
          {shareOn?.stageId === stage.id && (() => {
            // The version on screen is the one shared: an earlier one read in the timeline goes as itself.
            const shared = stageVersionList.find((v) => v.id === activeVersionId) ?? headVersion;
            if (!shared) return null;
            return (
              <ShareDialog
                project={project}
                stage={stage}
                stages={template.stages}
                version={shared}
                document={versionDocument(exportBase, stage.id, shared.id)}
                finishedWork={(() => {
                  // Not the finished work, nor a record the brief names: say which is, and offer it (12 Dec, Birch Hall).
                  const work = deliverableDocument(template, stageBundles)?.stage;
                  const head = work ? stageBundles[work.id]?.versions.at(-1) : undefined;
                  if (!work || !head || work.id === stage.id || recordStages(template, project)?.some((r) => r.id === stage.id)) return null;
                  const purpose = shareOn.purpose;
                  return {
                    label: `${stageNameShown(work.id, 'short')} v${head.version_number}`,
                    onShare: () => {
                      openStage(work.id);
                      setShareOn({ stageId: work.id, purpose });
                    },
                  };
                })()}
                facts={currentFacts(project.facts).map((f) => f.statement)}
                versions={stageVersionList}
                records={sharedByStage[stage.id] ?? []}
                events={events ?? []}
                stageLabel={(id) => stageNameShown(id, 'short')}
                versionNumber={(sid, vid) => stageBundles[sid]?.versions.find((v) => v.id === vid)?.version_number ?? null}
                initialPurpose={shareOn.purpose}
                onCreateLink={async ({ name, email, openTo }) => {
                  const made = await createReviewRequest(project, {
                    stageId: stage.id, versionId: shared.id, criterionId: null, ask: 'view', kind: 'share', openTo,
                    reviewerName: name, reviewerEmail: email, message: '',
                    snapshot: { project_title: project.title || '', stage_label: stage.label, approval: '' },
                  });
                  await reloadReviews();
                  return reviewLink(window.location.origin, made.token);
                }}
                onRecord={async (input) => {
                  await appendEvent({
                    type: 'version_shared', stage_id: stage.id, actor: 'user',
                    payload: sharedPayload({
                      recordId: newRecordId(), versionId: shared.id, versionNumber: shared.version_number,
                      to: input.to, on: new Date().toISOString().slice(0, 10), how: input.how,
                      status: input.status, link: input.link, messageId: input.messageId,
                    }),
                  });
                }}
                onClose={() => setShareOn(null)}
              />
            );
          })()}
          <ReviewRequests
            head={headVersion ? { id: headVersion.id, version_number: headVersion.version_number } : null}
            approvals={stage.exit_criteria.filter((c) => c.check === 'manual' && c.authority !== 'delegable').map((c) => ({ id: c.id, label: c.label }))}
            rows={reviewsForStage(reviews, stage.id)}
            canSend={Boolean(appendStageVersion) && project.status !== 'finalized'}
            viewingOlder={viewedOlder ? { shown: viewedOlder.shown, open: () => setActiveVersionId(null) } : null}
            decideNeedsCheck={
              headVersion && headVersion.content.trim() && !ROWS_DECIDED.has(stage.renderer) && (needsCheckBeforeApproval(evaluations?.[headVersion.id], headVersion) || stageEvaluation.evaluating || goCheckingStageRef.current === stage.id)
                ? { checking: stageEvaluation.evaluating || goCheckingStageRef.current === stage.id, run: () => void stageEvaluation.evaluate?.() }
                : null
            }
            onCreate={async (input) => {
              if (!headVersion) throw new Error(tr('wserr.noChange'));
              // A reviewer's decision is an approval: asked only of a checked version (L-460).
              if (input.ask === 'decide' && !ROWS_DECIDED.has(stage.renderer) && needsCheckBeforeApproval(useProjectStore.getState().evaluations?.[headVersion.id] ?? evaluations?.[headVersion.id], headVersion)) {
                throw new Error(t('rv.decideNeedsCheck', { version: headVersion.version_number }));
              }
              const made = await createReviewRequest(project, {
                stageId: stage.id, versionId: headVersion.id, criterionId: input.criterionId, ask: input.ask,
                reviewerName: input.reviewerName, reviewerEmail: input.reviewerEmail, message: input.message, openTo: input.openTo,
                snapshot: { project_title: project.title || '', stage_label: stage.label, approval: stage.exit_criteria.find((c) => c.id === input.criterionId)?.label ?? '' },
              });
              // Nothing is recorded as given to them yet: making a link sends nothing (L-496, a client's Lakeside: the
              // record read "went to" at creation). The record is written when the link is copied, below.
              await reloadReviews();
              return made;
            }}
            onCopied={(r) => {
              // Who has which version (L-289): a review link copied is the version given to them, once per link.
              const already = (events ?? []).some((e) => e.type === 'version_shared' && (e.payload as { review_id?: unknown } | null)?.review_id === r.id);
              if (already || recordedReviewLinks.current.has(r.id)) return;
              recordedReviewLinks.current.add(r.id);
              void appendEvent({
                type: 'version_shared', stage_id: stage.id, actor: 'user',
                payload: sharedPayload({ recordId: newRecordId(), versionId: r.version_id, versionNumber: r.version_number, to: reviewerLabel(r), on: new Date().toISOString().slice(0, 10), how: 'review link', status: 'review', reviewId: r.id }),
              }).catch(() => recordedReviewLinks.current.delete(r.id));
            }}
            answeredWhile={answeredWhile}
            onRevoke={async (id) => {
              await revokeReviewRequest(id);
              await reloadReviews();
            }}
          />
          <FinalCheckNote state={finalCheck} />
          {/* Sean, 26 Oct: the quick answer, taken into the full process in place. */}
          {isQuickAnswer(template) && isCurrent && project.status !== 'finalized' && headVersion?.content?.trim() && (
            <TakeFullProcess
              project={project}
              stageId={stage.id}
              answer={headVersion.content}
              versions={stageVersionList}
              onSwitched={() => window.location.reload()}
            />
          )}

          {/* A quick answer reads as an answer (prod pass, 27 Oct): Go and the
              setup form wait for the full process. */}
          {isCurrent && appendStageVersion && project.status !== 'finalized' && !isQuickAnswer(template) && (
            <GoPanel
              go={go}
              approvalBlock={approvalBlockFor}
              blockText={approvalBlockText}
              onOpenForApproval={openForApproval}
              refusedApproval={refusedNow}
              onApproveAnyway={approveRefusedAnyway}
              folderChoice={(id) => {
                const mismatch = project.inherited?.mismatches.find((m) => m.conflict.id === id);
                return mismatch ? <MismatchChoice mismatch={mismatch} userId={project.user_id} projectId={project.id} onDone={() => onReload?.()} /> : null;
              }}
              stageLabel={stageNameShown(stage.id)}
              stageName={(id) => stageNameShown(id, 'short')}
              stageByEnglish={shownStageByEnglish}
              mode={project.mode}
              stageMode={stage?.recommended_modes?.[0]?.mode}
              needsActions={goNeedsActions}
              needContext={goNeedContextOnPage}
              dockHost={goDockHost}
              alerts={goAlerts}
              routine={{ value: project.routine_decisions ?? 'ask', onChange: (v) => void setRoutineDecisions(v) }}
              stageModes={{ value: project.stage_modes ?? 'stage', onChange: (v) => onPatchProject({ stage_modes: v }) }}
              latestChange={goLatestChange}
              latestUpdate={latestUpdateNow}
              onOpenStage={(id, heading) => {
                setViewingStageId(id === state.current_stage_id ? null : id);
                // A part of it: scrolled to its heading once the stage is drawn (L-343).
                if (heading) window.setTimeout(() => scrollToHeading(heading), 400);
              }}
              onApplyAnyway={applyAnyway}
              otherWork={(id) => otherWorkFor(outstanding, id)}
              meanwhileFor={(id) => {
                const m = meanwhile({ template, state, stageId: id, reapprove, versionOf: (sid) => stageBundles[sid]?.versions.at(-1)?.version_number ?? null });
                const name = (sid: string) => {
                  const st = template.stages.find((x) => x.id === sid);
                  return st ? stageText(locale, template.key, st, 'label') : sid;
                };
                return {
                  ready: m.ready.map((r) => (r.version ? `${name(r.stageId)} v${r.version}` : name(r.stageId))).join(', '),
                  waiting: m.waiting.map(name).join(', '),
                };
              }}
              decisionOffers={decisionOffers}
              queue={{ entries: queueEntries, offers: queueOffers, onAnswer: answerFromQueue }}
              decideByAnswer={decideByAnswer}
              leftForGo={goLeftForGo}
              // Only while it is still the decision of record: a later change that set it aside clears it.
              recordedDecision={
                recordedDecision && project.manual_checks?.[recordedDecision.criterionId] && decidedChoices[recordedDecision.criterionId] === recordedDecision.choice
                  ? { ...recordedDecision, stage: stageNameShown(recordedDecision.stageId) }
                  : null
              }
              onDismissRecorded={() => setRecordedDecision(null)}
            />
          )}
          <div ref={finishedRef} className="scroll-mt-20" />
          {isCurrent && project.status === 'finalized' && (
            <ProjectFinished
              bundle={{ project, template, state, events: events ?? [], stages: bundles ?? {}, evaluations: evaluations ?? {}, reads }}
              completion={completion}
              evaluation={deliverableEvaluation}
              limitation={statedLimitation(lastFinish?.reason)}
              openActions={taskView.actionable.filter((task) => task.origin === 'system').map((task) => task.title)}
              onReopen={() => void reopenProject()}
              onEdit={() => {
                // Reopen, and land on the stage that holds the work itself.
                const holder = deliverable;
                void reopenProject().then(() => holder && setViewingStageId(holder.id === state.current_stage_id ? null : holder.id));
              }}
              onNewVersion={
                appendStageVersion
                  ? async () => {
                      const holder = deliverable;
                      if (!holder) return;
                      // The finished text is saved before anything can change it.
                      const kept = await keepFinishedVersion({ template, stage: holder, bundles: stageBundles, project, appendStageVersion });
                      if (!kept) throw new Error(tr('wserr.notKept'));
                      await reopenProject();
                      setViewingStageId(holder.id === state.current_stage_id ? null : holder.id);
                    }
                  : undefined
              }
            />
          )}

          <div className="mb-8">
            {/* The stage's exit criteria say whether the project's setup fields
                belong here — no stage in any template asks for them twice, and
                nothing about this reads the workflow's name. A stage prepared for the
                reader has them filled in already: as a form they put the brief itself
                three screens down, on a tester's first look (6 Nov). */}
            {stageWantsSetup(stage) && !isQuickAnswer(template) && headVersion?.source_operation !== PREPARED_OPERATION ? (
              <ProjectSetup
                project={project}
                stage={stage}
                onPatch={onPatchProject}
                readOnly={!isEditable}
                hasWork={hasAnyWork}
              />
            ) : (
              <ProjectBrief project={project} onPatch={onPatchProject} readOnly={!isEditable} hasWork={hasAnyWork} />
            )}
            {objectiveAssessment && project.status !== 'finalized' && (
              <div className="mb-4">
                <ObjectivePausedNotice
                  assessment={objectiveAssessment}
                  // One action for one pause: when Go is waiting on this check,
                  // the button is the Go panel's own (17 Oct, FIELDGUIDE).
                  onResume={
                    !appendStageVersion || objectiveNeed?.finding === 'repair_limit'
                      ? undefined
                      : objectiveNeed?.finding === 'unmet'
                        ? () => void go.fixObjective(objectiveNeed.items, objectiveNeed.stageId)
                        : () => void go.go()
                  }
                  resumeLabel={objectiveNeed ? (describeNeed(objectiveNeed, (id) => stageNameShown(id, 'short'), {}, locale).action ?? undefined) : undefined}
                  resumeDisabled={go.active}
                  onAnswer={
                    appendStageVersion && go.run && !go.run.ended_at && go.run.status === 'awaiting_decision' && (go.run.needs?.kind === 'answer_question' || objectiveNeed?.finding === 'repair_limit')
                      ? (text) => go.answer(text)
                      : undefined
                  }
                  answerPrompt={objectiveNeed?.finding === 'repair_limit' ? t('ssp.tellGoHow') : undefined}
                />
              </div>
            )}
            <PendingChangeNotice
              changes={project.status === 'finalized' ? [] : heldChanges.filter((c) => c.id !== pendingShown)}
              stageLabel={(id) => { const s = template.stages.find((x) => x.id === id); return s ? stageText(locale, template.key, s, 'label') : id; }}
              onChoose={(c) => {
                setViewingStageId(c.stageId === state.current_stage_id ? null : c.stageId);
                setChatOpen(true);
                setResumeChange(c);
              }}
              onDiscard={(c) => void settlePendingChange(c.id, 'withdrawn').then(upsertRecommendation, () => undefined)}
            />
            {offeredChange && offeredImpact && appendStageVersion && project.status !== 'finalized' && (
              // What it affects, each with its passage, what stays usable, the approvals it reopens and who has
              // it; the user chooses what to update (L-483).
              <ChangeImpactPanel
                key={offeredChange.at}
                impact={offeredImpact}
                was={offeredChange.was ?? []}
                now={offeredChange.now ?? []}
                stageName={(id) => { const s = template.stages.find((x) => x.id === id); return s ? stageText(locale, template.key, s, 'label') : id; }}
                onUpdate={(chosen, left) => void takeOfferedChange(offeredChange, chosen, left)}
                onKeep={() => void keepOfferedChange(offeredChange)}
                updating={go.active}
              />
            )}
            <SinceLastVisit
              key={project.id}
              projectId={project.id}
              events={events ?? []}
              stageLabel={(id) => { const s = template.stages.find((x) => x.id === id); return s ? stageText(locale, template.key, s, 'label') : id; }}
              summarise={summariseSince}
              onOpenStage={(id) => (reapprove[id] || approvalPendingIds.has(id) ? showApproval(id) : openStage(id))}
              latestChangeShown={Boolean(briefChange || changeSummaryNow)}
              versions={sinceVersions}
            />
            <BriefChangeNotice
              change={briefChange}
              stageLabel={(id) => { const s = template.stages.find((x) => x.id === id); return s ? stageText(locale, template.key, s, 'label') : id; }}
              onKeep={(changeAt) => void appendEvent({ type: 'brief_change_dismissed', stage_id: stageId, payload: { change_at: changeAt } })}
              // The button is the next-step bar's, at the top of every stage.
              onUpdate={undefined}
              updating={go.active}
              judging={judgingChange}
              settled={settled ?? awaitedDecision}
              outcomes={settledOutcomes}
              onDismissSettled={() => { const shown = settled ?? awaitedDecision; if (shown) setSettledDismissed(shown.event.created_at); }}
              summary={changeSummaryNow}
              onOpenStage={(id) => (reapprove[id] || approvalPendingIds.has(id) ? showApproval(id) : openStage(id))}
            />
            {/* A stage that waits on a folder rule and a note the user has not chosen between (L-280). */}
            {heldHereNow && project.status !== 'finalized' && (
              <HeldStageNotice
                held={heldHereNow}
                stageLabel={stageNameShown(stage.id)}
                userId={project.user_id}
                projectId={project.id}
                onChanged={() => onReload?.()}
                onRelease={() => appendEvent({ type: 'inherited_hold', stage_id: stage.id, actor: 'user', payload: { conflict_id: heldHereNow.mismatch.conflict.id, released: [stage.id] } })}
              />
            )}
            {factReconcile && factReconcile.stageId === stage.id && (
              <FactReconcileNotice
                project={project}
                stageLabel={stage.label}
                stageTitle={stageNameShown(stage.id)}
                how={factReconcile.how}
                changes={factReconcile.changes}
                onChanged={() => onReload?.()}
                onDone={() => setFactReconcile(null)}
                onRevise={(text) => {
                  // A revision to make, so the chat opens on "Change it" (1 Dec production pass: it opened on Ask).
                  setChatPrefill({ text, nonce: Date.now(), mode: 'instruct' });
                  setChatOpen(true);
                }}
              />
            )}
            <FiguresOnRecord template={template} state={state} bundles={stageBundles} />
            {/* On every stage: the accepted facts are the project's record (F3, 7 Oct). */}
            <ProjectFacts
              project={project}
              onChanged={() => onReload?.()}
              readOnly={!isEditable || project.status === 'finalized'}
              onUseStandard={(text, source) => onPatchProject({ sample_output: text, sample_source: source })}
            />
            {/* On every stage: the other projects this one draws on (client, 21 Oct, email 5). */}
            <ProjectReferences project={project} readOnly={!isEditable || project.status === 'finalized'} onOpenBeside={openBeside} onUpdated={referenceUpdated} />
            {/* On every stage: what the project holds from the person's accounts (7 Nov). */}
            <ProjectThirdParty
              project={project}
              readOnly={!isEditable || project.status === 'finalized'}
              onSave={async (items) => {
                onPatchProject({ third_party: items });
                await flushProject();
              }}
              onAdd={async () => {
                await flushProject();
                goSignedIn(`/projects/from-accounts?into=${encodeURIComponent(project.id)}`);
              }}
              onAccountSearch={async (value) => {
                onPatchProject({ account_search: value });
                await flushProject();
              }}
            />
            {/* On every stage: the switch and the sources every stage cites (20 Oct). */}
            <WebSources
              project={project}
              stageId={stage.id}
              onToggle={setWebAccess}
              onChanged={() => onReload?.()}
              readOnly={!isEditable || project.status === 'finalized'}
            />
            {/* On every stage: data is the project's, not a stage's. */}
            <ProjectData
              project={project}
              files={project.data_files ?? []}
              onChanged={() => onReload?.()}
              onAddToContext={(documents) =>
                onPatchProject({ context: contextFromDocuments(project.context ?? '', documents, INPUT_LIMITS.context).context })
              }
              onReplaceInContext={(name, text) => {
                const old = documentInContext(project.context ?? '', name);
                const next = replaceDocumentInContext(project.context ?? '', name, text);
                if (next === null) return false;
                onPatchProject({ context: next });
                // A fact that was the document's old words changes with them (18 Nov):
                // otherwise every prompt carried the old figure beside the new one.
                const updates = old === null ? [] : factsFromReplacedLines(project.facts ?? [], changedLines(old, text));
                if (updates.length) {
                  void Promise.all(updates.map(({ fact, statement }) => {
                    const held = (project.facts ?? []).find((f) => f.id === fact.id)!;
                    return supersedeFact(project, held, statement, { replaced_document: name }, 'file');
                  })).then(() => onReload?.()).catch(() => undefined);
                }
                return true;
              }}
              readOnly={project.status === 'finalized'}
              zone={mainZone}
            />
            {/* On every stage: what the project has cost so far (31 Oct). */}
            <ProjectCost projectId={project.id} refreshKey={`${stage.id}:${project.revision ?? ''}:${go.run?.cost_usd ?? ''}`} stageLabel={(id) => stageNameShown(id)} />

            {outlinePanelHere && showFinishedHint && canReopen && finishedHintBar}
            {addSectionsFrom && (
              <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
                <button
                  type="button"
                  onClick={() => void addSections()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-high)] px-3 py-1.5 text-label font-semibold text-[var(--pm-primary)] hover:bg-[var(--surface-container-highest)]"
                >
                  <span aria-hidden className="material-symbols-outlined text-[18px]">playlist_add</span>
                  {addSectionsLabel()}
                </button>
                <span className="text-label text-[var(--on-surface-variant)]">
                  {t('controls.addSectionsWhy', { stage: stageNameShown(addSectionsFrom.id, 'short') })}
                </span>
              </div>
            )}
            {outlinePanelHere && (
              <div
                ref={outlinePanelRef}
                className="mb-6 scroll-mt-20"
                // A finished outline explains how to edit it on the first tap, as other stages do.
                onPointerDownCapture={canReopen ? () => setFinishedHint(stageId) : undefined}
                onKeyDownCapture={canReopen ? () => setFinishedHint(stageId) : undefined}
              >
                <OutlineStagePanel
                  project={project}
                  stageId={stage.id}
                  template={template}
                  governing={governingText(template.stages, stage.id, headContents(stageBundles))}
                  events={events ?? []}
                  onEventsChanged={refreshEvents}
                  refreshToken={stageBundles[stage.id]?.versions.length ?? 0}
                  derive={derivedOutlineHere ? deriveOutline : undefined}
                  forms={derivedOutlineHere ? forms : undefined}
                  formOf={derivedOutlineHere ? formOfOutline : undefined}
                  defaultForm={startingForm}
                  drafts={draftBindings(
                    (draftingStage && draftingStage.id !== stage.id
                      ? stageBundles[draftingStage.id]?.artifact
                      : stageArtifact
                    )?.long_form ?? null
                  )}
                  onApproved={approveOutlineHere}
                  onItemCountChange={reportOutlineCount}
                  onDraftChange={reportOutlineDraft}
                  onPanelStep={reportPanelStep}
                  // Editable on a reopened stage as well as the current one:
                  // "Edit stage" left the outline locked, so a chapter could not
                  // be added after drafting began (Sean, 25 Oct).
                  readOnly={!isEditable || project.status === 'finalized'}
                />
              </div>
            )}

            {/* An explicit outline stage IS the panel above — dispatching the
                renderer as well would draw the "not built yet" placeholder
                underneath a working editor. A derived outline sits on the
                drafting stage, whose renderer still has work to do, so only the
                explicit case suppresses it. */}
            {chaptersRead && chaptersCut && <ManuscriptCutNotice cut={chaptersCut} holder={chaptersRead.short_label ?? chaptersRead.label} />}
            <RefusedRevisions refused={refusedSince(events ?? [], stage.id, headVersion)} head={headVersion} />
            {!outlinePanelHere && showFinishedHint && canReopen && finishedHintBar}
            {explicitOutlineHere ? null : !stageDrafts(stage) &&
              stage.renderer !== 'long_form' && stage.renderer !== 'assess' && stage.renderer !== 'outreach' ? (
              <CheckpointPanel />
            ) : (
              <div
                onPointerDownCapture={canReopen ? () => setFinishedHint(stageId) : undefined}
                onKeyDownCapture={canReopen ? () => setFinishedHint(stageId) : undefined}
              >
              <StageRenderer
                templateKey={template.key}
                manuscriptNow={manuscriptNow ? { label: `${stageNameShown(manuscriptNow.stageId, 'short')}${manuscriptNow.n ? ` v${manuscriptNow.n}` : ''}`, text: manuscriptNow.text } : null}
                // The decision on record where the record says it is pending (L-364), shown only.
                shownText={(v) => withVersionLinks(withRecordedDecision(v.content, { stage, versions: stageVersions, shown: v, project, declines: context.declined, template, stages: stageBundles }), { projectId: project.id, template, current: currentVersions, ownStageId: stage.id, origin: typeof window === 'undefined' ? undefined : window.location.origin })}
                hideStageActions={isCurrent}
                onDirtyChange={setDirtyState}
                stage={stage}
                schema={itemSchemaFor(stage)}
                versions={stageVersions}
                activeVersionId={activeVersionId}
                onSelectVersion={setActiveVersionId}
                onRestore={restore}
                onSaveContent={appendStageVersion ? saveContent : undefined}
                onSaveItems={appendStageVersion ? saveItems : undefined}
                onLookupItems={itemSchemaFor(stage).lookup ? lookupItems : undefined}
                onProposeStatuses={(itemSchemaFor(stage).statuses ?? []).some((s) => s.modelMayPropose) ? proposeItems : undefined}
                onAssessBatch={stage.renderer === 'assess' && appendStageVersion ? assessBatch : undefined}
                outreach={stage.renderer === 'outreach' ? outreachContext ?? undefined : undefined}
                assessRun={assessRun}
                assessRunKey={assessRunKey}
                onStopAssess={stopAssessRun}
                onReopenForBatch={stage.renderer === 'assess' && canReopen ? () => void reopenStage() : undefined}
                onFinishAssessing={stage.renderer === 'assess' && isCurrent && transitions.some((o) => o.kind === 'advance' && !o.requiresNote)
                  ? () => {
                      const option = transitions.find((o) => o.kind === 'advance' && !o.requiresNote);
                      if (option) void handleTransition(option, '');
                    }
                  : undefined}
                nextStageLabel={nextStage ? stageText(locale, template.key, nextStage, 'short') : null}
                generating={generation.generating}
                generationError={generation.error}
                onGenerate={generation.generate}
                onCancelGeneration={generation.cancel}
                onEvaluate={stageEvaluation.evaluate}
                evaluating={stageEvaluation.evaluating}
                evaluationError={stageEvaluation.error}
                generationFailure={generation.failure}
                evaluationFailure={stageEvaluation.failure}
                onDismissFailure={() => {
                  generation.dismissFailure();
                  stageEvaluation.dismissFailure();
                }}
                onSwitchModel={(model) => onPatchProject({ model })}
                currentModel={project.model}
                readOnly={!isEditable}
                canConfirmWhenReadOnly={isDone(viewedState?.status) && project.status !== 'finalized'}
                evaluation={
                  evaluations?.[
                    activeVersionId ?? stageVersions.at(-1)?.id ?? ''
                  ]
                }
                longForm={longFormContext}
              />
              </div>
            )}
          </div>

          {recommendations.revision && (
            <RevisedPreview
              revision={recommendations.revision}
              busy={recommendations.busy}
              onKeep={() => void recommendations.keepRevision()}
              onDiscard={recommendations.discardRevision}
            />
          )}
          {applyFindings.pending && (
            <RevisedPreview
              revision={applyFindings.pending}
              busy={applyFindings.running}
              onKeep={() => void applyFindings.keep()}
              onDiscard={applyFindings.discard}
            />
          )}

          {isCurrent && (tools.running || tools.error || tools.commentary) && (
            <StageToolResult
              running={tools.running}
              error={tools.error}
              commentary={tools.commentary}
              onDismiss={() => {
                tools.dismissCommentary();
                tools.dismissError();
              }}
            />
          )}

          {/* A critique ends in a few actions, like a chat answer (2 Oct, item 6);
              its points are still there one by one, behind a disclosure. */}
          {isCurrent && draftable && tools.commentary && (
            <div className="mb-6">
              <CritiqueFollowUp
                key={`${tools.commentary.title}:${tools.commentary.text}`}
                commentary={tools.commentary}
                points={critiquePoints}
                busy={applyFindings.running}
                suggest={suggestReplyActions}
                previewRows={previewReplyRows}
                onRun={(action) => runReplyAction(action, tools.commentary!.title)}
                onApplyPoints={(ids, showFirst) =>
                  void applyFindings.apply(
                    critiquePoints.filter((p) => ids.includes(p.id)).map((p) => findingFromPoint(p, tools.commentary!.title)),
                    { showFirst, source: tools.commentary!.title }
                  )
                }
              />
            </div>
          )}

          <div className="space-y-4">
            {/* The order below is the argument. The checklist states the gap;
                the recommendations propose closing it; the evaluation is the
                evidence some of them rest on, so it sits under the thing it
                justifies rather than above it. Tasks are what was set aside,
                and the transition bar is the way out. */}
            {deliverable?.id === stage.id && stageBundles[stage.id]?.versions.length ? (
              <DeliverableReadiness
                rows={deliverableReadiness({
                  versions: stageBundles[stage.id]?.versions ?? [],
                  assessment: readinessCheck,
                  evaluatedVersionIds: new Set(Object.keys(evaluations ?? {})),
                  approvals: evaluation.criteria.filter((c) => (c.manual ?? manualIds.has(c.id)) && c.authority !== 'delegable'),
                  approvalVersions: project.manual_check_versions ?? {},
                  // Its own check's verdict on the version shown holds "Ready" too (L-326).
                  blocking: readinessBlocking(completion.outstanding, (() => {
                    const headId = stageBundles[stage.id]?.versions.at(-1)?.id;
                    const says = checkVerdict(evaluations?.[headId ?? ''], headId, stage);
                    return says ? { stageId: stage.id, label: stage.short_label || stage.label, says } : null;
                  })()).map((item) => shownOutstanding(item, locale, outstandingShow)),
                  // A fix saved after a failed check waits for its own check (L-326).
                  faultedEarlier: (() => {
                    const last = [...(stageBundles[stage.id]?.versions ?? [])].reverse().find((v) => evaluations?.[v.id]);
                    return last && checkVerdict(evaluations?.[last.id], last.id, stage) ? last.version_number : undefined;
                  })(),
                })}
              />
            ) : null}
            <ExitCriteriaChecklist
              wording={Object.fromEntries(stage.exit_criteria.filter((c) => c.check === 'manual').map((c) => [c.id, approvalWording(c.label, stage.label, [project.objective, project.constraints].filter(Boolean).join('\n'))]))}
              criteria={evaluation.criteria}
              manualIds={manualIds}
              committedByPolicy={committedByPolicy}
              approvedVersions={approvedVersions(stageBundles[stageId]?.versions ?? [], project.manual_check_versions)}
              onToggleManual={(id, checked, reason, opts) => void handleToggleManual(id, checked, reason, undefined, opts?.versionId, opts)}
              held={heldApproval}
              onDismissHeld={() => setHeldApproval(null)}
              offers={decisionOffers}
              decided={decidedChoices}
              onDecide={(id, choice) => decideApproval(id, stageId, choice)}
              onDecline={project.status === 'finalized' ? undefined : (id, by, note) => declineApproval(id, stageId, by, note)}
              onUndoDecline={project.status === 'finalized' ? undefined : (id) => void undoDecline(id, stageId).catch(() => undefined)}
              reapprovable={project.status !== 'finalized' && Boolean(appendStageVersion)}
              approvers={stage ? Object.fromEntries(stage.exit_criteria.map((c) => [c.id, approverFor(stage, c, [project.objective, project.constraints].filter(Boolean).join('\n'))])) : {}}
              openMajors={openMajorFindings(outstanding)}
              headVersion={stageBundles[stageId]?.versions.at(-1)?.version_number}
              headVersionId={stageBundles[stageId]?.versions.at(-1)?.id}
              // The version on screen, when it is an earlier one: approving waits for the current one (L-410).
              viewingVersion={viewedOlder?.shown}
              onOpenCurrent={() => setActiveVersionId(null)}
              // Waiting for its recheck after a change: approved only once updated and checked (L-437).
              staleReason={viewedState?.status === 'stale' && project.status !== 'finalized' ? shownCheckText(locale, plainReason(viewedState.stale?.reason)) : null}
              // Also while the check a tick started runs: Approve vN stayed pressable under "Checking v5 against the
              // project…" (7 Dec production pass; the press recorded nothing, but it should not be offered).
              checkingVersion={stageEvaluation.evaluating || heldApproval?.checking || goCheckingStageRef.current === stageId ? stageBundles[stageId]?.versions.at(-1)?.version_number ?? null : null}
              // …and while Go writes its next version, it says so (L-504).
              revisingText={goWritingStageRef.current === stageId ? approvalBlockText({ kind: 'go_working', stageId, current: stageBundles[stageId]?.versions.at(-1)?.version_number ?? 0 }) : null}
              uncheckedVersion={(() => {
                const head = stageBundles[stageId]?.versions.at(-1);
                return head && stage && head.content.trim() && !ROWS_DECIDED.has(stage.renderer) && needsCheckBeforeApproval(evaluations?.[head.id], head) ? head.version_number : null;
              })()}
              onRecheck={() => void continueWork()}
              openElsewhere={finishHere ? blockingElsewhere.length : 0}
              onTakeBack={project.status === 'finalized' ? undefined : (id) =>
                void appendEvent({
                  type: LEFT_TO_GO, stage_id: stageId, actor: 'user',
                  reason: 'You said this approval is yours to decide.',
                  payload: { criterion_id: id, quote: '', source: 'answer', undone: true },
                }).catch(() => undefined)
              }
              onDoesApply={(id) =>
                void appendEvent({
                  type: 'criterion_not_applicable', stage_id: stageId, actor: 'user',
                  reason: 'You said this version does propose a new commitment.',
                  payload: { criterion_id: id, version_id: stageBundles[stageId]?.versions.at(-1)?.id ?? '', quote: '', applies: true },
                }).catch(() => undefined)
              }
              readOnly={!isEditable}
              collapsible={foldStageExtras}
              onFinish={finishHere ? () => setFinishing({ option: finishHere, from: 'checklist' }) : undefined}
              finishOverride={Boolean(finishHere?.requiresNote)}
            />
            {finishing?.from === 'checklist' && completionDialog}

            <RecommendationsPanel
              stageLabel={stageNameShown(stage.id, 'short')}
              names={{
                stage: (id) => stageNameShown(id),
                guidance: (id) => {
                  const s = template.stages.find((x) => x.id === id);
                  const g = s?.entry_guidance ? stageText(locale, template.key, s, 'guidance') : '';
                  return g ? g.split('. ')[0] : '';
                },
                elsewhere: outstandingOtherShown,
                templateKey: template.key,
              }}
              rows={recommendations.rows}
              selected={recommendations.selected}
              onToggleSelect={recommendations.toggleSelect}
              onTriage={(rec, status, reason) => void recommendations.triage(rec, status, reason)}
              onApply={recommendations.openPreview}
              busy={recommendations.busy}
              readOnly={!isCurrent}
            />

            {/* Beside the exit criteria rather than under the artifact: both
                answer "is this good enough to move on", and the criteria are
                the declarative half of the same question the evaluation
                answers by judgment. */}
            {/* PM-21: the dials sit with the critique they shape. */}
            {foldStageExtras ? (
              (showDials || shownEvaluation || earlierEvaluation) && (
                <details data-stage-extras className="rounded-xl bg-[var(--surface-container-low)] px-5 py-3">
                  <summary className="cursor-pointer text-label text-[var(--on-surface-variant)]">
                    {shownEvaluation || earlierEvaluation ? t('ws.checkAndDials') : t('ws.dials')}
                  </summary>
                  <div className="mt-3 space-y-4">
                    {showDials && dials}
                    <StageEvaluationPanel evaluation={shownEvaluation} earlier={earlierEvaluation} reconfirmed={reconfirmedShown} onRetry={isCurrent && isEditable && stageEvaluation.evaluate ? () => void stageEvaluation.evaluate?.() : undefined} retrying={stageEvaluation.evaluating} />
                  </div>
                </details>
              )
            ) : (
              <>
                {showDials && dials}
                <StageEvaluationPanel evaluation={shownEvaluation} earlier={earlierEvaluation} reconfirmed={reconfirmedShown} onRetry={isCurrent && isEditable && stageEvaluation.evaluate ? () => void stageEvaluation.evaluate?.() : undefined} retrying={stageEvaluation.evaluating} />
              </>
            )}

            {/* 4 Nov: a test account can make a check come back empty, to see it reported as not run. */}
            {canSimulate && isCurrent && headVersion && stageEvaluation.evaluate && (
              <button
                data-simulate-failed-check
                onClick={() => void stageEvaluation.evaluate?.({ simulate: 'empty' })}
                disabled={stageEvaluation.evaluating}
                className="text-label text-[var(--on-surface-variant)] underline-offset-2 hover:underline disabled:opacity-50"
              >
                {t('pnl.simulate')}
              </button>
            )}

            {/* PM-22: the easy actions after a check, on the version it checked. */}
            {isCurrent && draftable && headVersion && (evaluations?.[headVersion.id]?.findings ?? []).length > 0 && (
              <CritiqueActions
                title={t('ws.actOnCheck')}
                points={(evaluations?.[headVersion.id]?.findings ?? []).map((f) => ({ id: f.id, text: f.summary, change: f.suggested_change }))}
                groups={groupFindings(evaluations?.[headVersion.id]?.findings ?? [], headVersion.content ?? '', supersededFactValues(project.facts))}
                busy={applyFindings.running}
                onApply={(ids, showFirst) =>
                  void applyFindings.apply(
                    (evaluations?.[headVersion.id]?.findings ?? []).filter((f) => ids.includes(f.id)),
                    { showFirst, source: 'the stage check' }
                  )
                }
              />
            )}
            {applyFindings.running && !applyFindings.pending && (
              <p role="status" className="text-label text-[var(--on-surface-variant)]">{t('ws.applying')}</p>
            )}
            {applyFindings.error && (
              <div role="alert" className="flex items-start gap-3 rounded-xl bg-[var(--error-container)] px-5 py-3">
                <p className="flex-1 text-body text-[var(--on-error-container)]">{applyFindings.error}</p>
                <button onClick={applyFindings.dismissError} className="text-label text-[var(--on-error-container)] underline">{t('ws.dismiss')}</button>
              </div>
            )}

            <TasksPanel
              stageName={(id) => stageNameShown(id)}
              view={taskView}
              onOpenStage={(id) => (reapprove[id] || approvalPendingIds.has(id) ? showApproval(id) : openStage(id))}
              onResolve={(id, status) => void recommendations.resolveTask(id, status)}
              busy={recommendations.busy}
              readOnly={!isCurrent}
            />

            {/* Transitions act on the current stage only — browsing history
                must not let you advance a stage you are merely looking at. */}
            {isCurrent && project.status === 'finalized' && (
              <ProjectFinishedBanner
                onReopen={() => void reopenProject()}
                notDone={finishedEarly?.map((item) => ({ text: shownOutstanding(item, locale, outstandingShow), stageId: 'stageId' in item ? item.stageId : undefined }))}
                onGoBack={(stageId) => void reopenProject().then(() => setViewingStageId(stageId === state.current_stage_id ? null : stageId))}
                leftOpen={completion.leftOpenStages.map((s) => ({ id: s.id, label: stageNameShown(s.id, 'short') }))}
                onViewStage={setViewingStageId}
              />
            )}
            {isCurrent && isBlocked && stageState?.blocked && !goHoldsThisBlock && (
              <BlockedNotice kind={stageState.blocked.kind} kinds={stageState.blocked.kinds} reason={stageState.blocked.reason} onUnblock={() => void setBlocked(null)} />
            )}
            {isCurrent && blocking && (
              <BlockForm onSubmit={(block) => void setBlocked(block)} onCancel={() => setBlocking(false)} />
            )}
            {isCurrent && finishing?.from !== 'checklist' && completionDialog}
            {isCurrent && confirmingRegenerate && (
              <ConfirmOverwrite
                label={stage.short_label.toLowerCase()}
                onConfirm={() => {
                  setConfirmingRegenerate(false);
                  generation.generate({ force: true });
                }}
                onCancel={() => setConfirmingRegenerate(false)}
              />
            )}
            {/* PM-23: the planner's suggestion, beside the stage's own next step. */}
            {isCurrent && go.pendingStep && go.run?.policy === 'guided' && (
              <NextMoveCard
                step={go.pendingStep}
                stale={go.pendingStale}
                label={go.stepLabel(go.pendingStep)}
                effect={go.stepEffect(go.pendingStep)}
                onDo={() => void go.approve()}
                onReplan={() => void go.replan()}
                onDismiss={() => void go.decline()}
              />
            )}
            {isCurrent && project.status !== 'finalized' && (
              <StageTransitionBar
                stage={stage}
                evaluation={evaluation}
                // A long-form stage's text is its written sections, not a stage version (L-514, the client's Aster
                // Queue on 11 Dec: "Nothing is saved on this stage yet" beside seven written chapters).
                nothingSaved={stage.renderer === 'long_form' ? !(context.sections[stage.id]?.complete ?? 0) : !(headVersion?.content ?? '').trim()}
                options={transitions}
                onTransition={(option, note) => {
                  // PM-14: finishing shows what is being finished, first.
                  if (option.kind === 'finish') setFinishing({ option, note });
                  else void handleTransition(option, note);
                }}
                busy={busy}
                // A check that failed says so here, beside the button pressed:
                // a long-form stage had nowhere to show it (14 Oct).
                error={transitionError ?? (stageEvaluation.error ? t('wsa.checkNotFinished', { error: stageEvaluation.error }) : null)}
                primary={primaryAction}
                onPrimary={runPrimary}
                more={moreActions}
                nextStageLabel={nextStage ? stageText(locale, template.key, nextStage, 'short') : null}
                stageName={shownStageName}
                // Go waiting for an answer is open work too (6 Oct, email 1:
                // "nothing was outstanding while … Go was waiting for me").
                elsewhere={goWaiting ? [...outstandingOtherShown, t('wsa.goWaitingFor', { what: shownGoWaitingLine(goWaiting) })] : outstandingOtherShown}
                working={
                  stageEvaluation.evaluating ? t('wsa.checking')
                    : generation.generating ? t('wsa.drafting')
                      : tools.running !== null ? t('na.working')
                        : go.active ? t('wsa.goWorking')
                          : null
                }
                done={stageEvaluation.checked && stageEvaluation.checked === headVersion?.id ? t('wsa.checked') : null}
                projectOpen={projectOpenOn === stage.id}
                checkSays={currentCheckSays}
                onSuggest={appendStageVersion && !go.active && !go.pendingStep ? () => void go.suggest() : undefined}
                suggesting={go.active && go.run?.policy === 'guided'}
              />
            )}
            {finishEarly && !finishing && (
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => setFinishing({ option: finishEarly })}
                  disabled={busy || go.active}
                  title={t('early.finishNote')}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-label text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-high)] hover:text-[var(--on-surface)] disabled:opacity-40"
                >
                  <span aria-hidden className="material-symbols-outlined text-[16px]">flag</span>
                  {t('early.finish')}
                </button>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* The side chat, in the workspace rather than on a route of its own —
          section 8 asks for artifact, evaluation, versions and chat to sit
          together. It reads the version currently on screen, so a question
          asked while browsing an old version is a question about that version.

          One mount, two positions: a rail beside the work on a wide screen, a
          sheet over it on a narrow one. Mounting it twice would give the stage
          two threads and two histories of the same conversation. */}
      {!chatOpen && !chatToggleInView && (
        <button
          type="button"
          data-chat-float
          onClick={() => setChatOpen(true)}
          aria-expanded={false}
          aria-controls="stage-side-chat"
          style={{ bottom: 'max(1.5rem, calc(env(safe-area-inset-bottom) + 0.75rem))' }}
          className="fixed end-4 z-30 inline-flex items-center gap-2 rounded-full bg-[var(--pm-primary)] px-4 py-3 text-label font-semibold text-[var(--on-primary)] shadow-lg hover:opacity-90 sm:end-6"
        >
          <span aria-hidden className="material-symbols-outlined text-[20px]">forum</span>
          {t('ws.sideChat')}
        </button>
      )}
      {chatOpen && (
        <aside
          id="stage-side-chat"
          style={{ '--chat-w': `${chatWidth}px`, '--chat-w-read': `${Math.max(chatWidth, 480)}px` } as React.CSSProperties}
          className={`fixed inset-0 z-40 flex flex-col bg-[var(--surface)] p-4 lg:sticky lg:inset-auto lg:top-0 lg:z-auto lg:h-[100dvh] lg:max-h-[100dvh] lg:w-[var(--chat-w)] lg:shrink-0 lg:self-start lg:bg-transparent lg:py-6 lg:ps-0 lg:pe-6 ${readingTab ? 'xl:w-[var(--chat-w-read)]' : ''}`}
        >
          {/* Drag to widen the chat or the work; arrows do the same from the keyboard. */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t('ws.resizeChat')}
            aria-valuemin={CHAT_WIDTH.min}
            aria-valuemax={CHAT_WIDTH.max}
            aria-valuenow={chatWidth}
            tabIndex={0}
            onPointerDown={startChatResize}
            onKeyDown={(e) => {
              const rtl = document.documentElement.dir === 'rtl';
              const wider = rtl ? 'ArrowRight' : 'ArrowLeft';
              const narrower = rtl ? 'ArrowLeft' : 'ArrowRight';
              if (e.key === wider) setChatWidth(chatWidth + CHAT_WIDTH.step, true);
              else if (e.key === narrower) setChatWidth(chatWidth - CHAT_WIDTH.step, true);
              else return;
              e.preventDefault();
            }}
            className="group absolute inset-y-6 start-0 hidden w-3 -translate-x-full cursor-col-resize items-center justify-center rtl:translate-x-full lg:flex"
          >
            <span className="h-10 w-1 rounded-full bg-[var(--surface-container-highest)] group-hover:bg-[var(--pm-primary)] group-focus-visible:bg-[var(--pm-primary)]" />
          </div>
          {/* Its own close, on every width (26 Nov): the button at the top may be scrolled away. */}
          <button
            data-chat-close
            onClick={() => setChatOpen(false)}
            className="mb-2 ms-auto flex items-center gap-1 rounded-lg px-2 py-1 text-label text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)] hover:text-[var(--on-surface)]"
          >
            <span aria-hidden className="material-symbols-outlined text-[18px]">
              close
            </span>
            {t('ws.close')}
          </button>

          {/* Two tabs in one slot when another project is open beside: the
              chat stays mounted under the reader, so its draft and thread
              survive a look at the other project. */}
          {reader.open && roomBeside && (
            <div role="tablist" aria-label={t('ws.beside')} className="mb-2 hidden gap-1 md:flex">
              <button
                type="button"
                role="tab"
                aria-selected={!readingTab}
                onClick={() => setReader({ ...reader, tab: 'chat' })}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-label ${!readingTab ? 'bg-[var(--surface-container-high)] text-[var(--on-surface)]' : 'text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)]'}`}
              >
                <span aria-hidden className="material-symbols-outlined text-[16px]">forum</span>
                {t('ws.sideChat')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={readingTab}
                onClick={() => setReader({ ...reader, tab: 'reader' })}
                className={`inline-flex min-w-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-label ${readingTab ? 'bg-[var(--surface-container-high)] text-[var(--on-surface)]' : 'text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)]'}`}
              >
                <span aria-hidden className="material-symbols-outlined text-[16px]">menu_book</span>
                <span className="truncate">{t('ws.reading')}</span>
              </button>
            </div>
          )}
          {reader.open && roomBeside && (
            <div data-testid="reader-slot" className={readingTab ? 'min-h-0 flex-1' : 'hidden'}>
              <ProjectReaderPane
                currentProjectId={project.id}
                readingId={reader.id}
                copy={readerCopy && readerCopy.projectId === reader.id ? readerCopy : null}
                onChoose={(id) => setReader({ id, open: true, tab: 'reader' })}
                onClose={() => setReader({ id: null, open: false, tab: 'chat' })}
                onSendToChat={(text) => {
                  setChatPrefill({ text, nonce: Date.now() });
                  setReader({ ...reader, tab: 'chat' });
                }}
                onUseAsReference={
                  project.status === 'finalized'
                    ? undefined
                    : async (id) => {
                        await addReference(project.user_id, project.id, id);
                        await reloadReferences();
                      }
                }
                referenced={Boolean(reader.id && referenceRows.some((r) => r.referenced_project_id === reader.id))}
                referencesFull={referenceRows.length >= MAX_REFERENCES}
              />
            </div>
          )}
          <div ref={chatZone} data-testid="chat-slot" className={readingTab ? 'hidden' : 'min-h-0 flex-1'}>
            <ChatPanel
              project={project}
              stageMode={modeForStage(project, stage)}
              stageRole={{
                name: project.mode === 'custom' ? project.custom_name || t('mode.custom') : t(`mode.${modeForStage(project, stage)}` as MessageKey),
                chosenBy: thinkingFor(project, stage).source === 'yours' || project.mode === 'custom' ? 'project' : 'stage',
              }}
              stageId={stage.id}
              stageLabel={stage.label}
              stageTitle={stageText(locale, template.key, stage, 'label')}
              onFactsChanged={(opts) => {
                // A confirmed approval this stage's revision is about to carry
                // does not reopen it (L-263); the stages that relied on the old
                // status still do.
                if (opts?.revising) revisedWith.current = { stageId: stage.id, at: Date.now() };
                return onReload?.();
              }}
              // Written before the facts reload the project, or the reload brings
              // back the old objective over the one just set (2 Nov, prod pass).
              onPatchSetup={async (patch) => {
                revisedWith.current = { stageId: stage.id, at: Date.now() };
                onPatchProject(patch);
                await useProjectStore.getState().flush();
              }}
              onSourcesChanged={() => onReload?.()}
              // 13 Oct (Sean, email 6): the revision's saved text is checked
              // against what can be measured, and the result shown with it.
              checkRevision={(text) => measureStageContent(project, template, stage, text).map((m) => ({ label: `${m.label} — ${m.value ?? (m.satisfied ? 'met' : 'not met')}`, ok: m.satisfied }))}
              autoApply={project.routine_decisions === 'handle'}
              awaitingUpdate={awaitingLabels.filter((l) => l !== stage.label)}
              attach={
                project.status === 'finalized' ? undefined : (
                  <ChatAttach
                    project={project}
                    existingNames={(project.data_files ?? []).map((f) => f.name)}
                    onChanged={() => onReload?.()}
                    onAddToContext={(documents) => {
                      const { context: added, cut } = contextFromDocuments(project.context ?? '', documents, INPUT_LIMITS.context);
                      onPatchProject({ context: added });
                      return cut;
                    }}
                    onForNextMessage={(items) => { forNextMessage.current = [...forNextMessage.current, ...items]; }}
                    disabled={!isEditable}
                    zone={chatZone}
                  />
                )
              }
              content={chatContentFor(
                template,
                stage,
                stageBundles,
                (activeVersionId
                  ? stageVersions.find((v) => v.id === activeVersionId)?.content
                  : undefined) ??
                  // An outline generated or edited but not yet saved is the one on screen (8 Dec).
                  (stage.renderer === 'outline' && outlineDrafts[stage.id] ? JSON.stringify(outlineDrafts[stage.id]) : undefined) ??
                  stageVersions.at(-1)?.content ??
                  ''
              )}
              // Built when a message is sent, not on every render: it carries the chapters.
              // It carries what changed since the chat's last reply too (31 Oct).
              nextMessageAttachments={forNextMessage}
              stageName={(id) => {
                const named = template.stages.find((x) => x.id === id);
                return named ? stageText(locale, template.key, named, 'label') : undefined;
              }}
              getChatContext={() => {
                const built = buildChatContext({
                  template, state, project, stage, bundles: stageBundles, controls: pageControls,
                  shownVersionId: activeVersionId,
                  display: { stageName: (s) => stageText(locale, template.key, s, 'label'), workflowName: shownTemplateName },
                  goRun: {
                    run: go.run ? { status: go.run.status, policy: go.run.policy, stop_reason: go.run.stop_reason ?? null, questions: go.run.needs?.kind === 'answer_question' ? go.run.needs.questions : undefined } : null,
                    steps: go.steps,
                    // What Go is doing this moment, so the chat keeps up with the page (26 Nov, Sean).
                    progress: go.active ? go.progress : null,
                    currentStageId: go.active ? (() => {
                      const now = go.steps.find((s) => s.status === 'running');
                      return now ? String(now.params?.stage_id ?? '') || now.stage_id : null;
                    })() : null,
                    objective: objectiveAssessment
                      ? `${objectiveAssessment.outcome.replace('_', ' ')} — ${objectiveAssessment.reason}${objectiveAssessment.blockers.length ? ` Waiting for: ${objectiveAssessment.blockers.map((b) => b.need).join('; ')}.` : ''}`
                      : '',
                  },
                });
                return { ...built, changes: pageChanges(chatSeen.current[stage.id], pageSnapshot(built)) };
              }}
              onAnswered={(sent) => {
                if (sent) chatSeen.current[stage.id] = pageSnapshot(sent);
              }}
              pageChanged={pageChanges(chatSeen.current[stage.id], pageSnapshot(chatPageNow)).length > 0}
              shownVersionNumber={activeVersionId ? stageVersions.find((v) => v.id === activeVersionId)?.version_number ?? null : null}
              starters={isCurrent ? starterQuestions(starterInput, starterSay) : []}
              nextQuestions={isCurrent && stage.renderer === 'outline' ? (asked) => nextQuestions(starterInput, asked, starterSay) : undefined}
              headVersion={stageVersions.at(-1) ?? null}
              appendStageVersion={appendStageVersion}
              restoreStageVersion={restoreStageVersion}
              readOnly={!isEditable}
              // Revising splices into the content it was handed, so instructing
              // while reading an older version would append a version built
              // from it and lose everything since. Discussion is unaffected.
              // The chat sees an outline or the chapters as readable text, so
              // it cannot splice into them: they change in their own editors.
              canInstruct={
                (activeVersionId === null || activeVersionId === stageVersions.at(-1)?.id) && chatEditsProse
              }
              cannotChangeBecause={
                stage.renderer === 'assess'
                  ? t('ws.askAssess')
                  : rendererHoldsItems(stage.renderer)
                  ? t('ws.askRows')
                  : stage.renderer === 'outline'
                    ? t('ws.askOutline')
                    : stage.renderer === 'long_form'
                      ? t('ws.askChapter')
                      : undefined
              }
              isTable={!chatEditsProse}
              changeAsRows={
                (stage.renderer === 'list' || stage.renderer === 'review') && Boolean(draftable && headVersion) &&
                (activeVersionId === null || activeVersionId === stageVersions.at(-1)?.id)
              }
              editElsewhere={editElsewhere}
              suggestActions={draftable && headVersion ? suggestReplyActions : undefined}
              previewRows={previewReplyRows}
              onRunAction={(action, role) => runReplyAction(action, undefined, role)}
              isActionDone={(action) => factsAlreadyRecorded(action, project.facts)}
              afterActionDone={
                <FactsNextStep
                  judging={judgingChange}
                  offered={offeredChange && appendStageVersion && project.status !== 'finalized' ? {
                    names: offeredChange.affected.map((a) => template.stages.find((s) => s.id === a.stage_id)?.label ?? a.stage_id),
                    onUpdate: () => void takeOfferedChange(offeredChange),
                    onKeep: () => void keepOfferedChange(offeredChange),
                  } : undefined}
                  waiting={[...(briefChange?.stageIds ?? []), ...(briefChange?.alsoWaiting ?? [])].map((id) => template.stages.find((s) => s.id === id)?.label ?? id)}
                  onUpdate={appendStageVersion && project.status !== 'finalized' ? () => void continueWork() : undefined}
                  updating={go.active}
                  finished={project.status === 'finalized'}
                  updated={settledChange(events ?? [], state, Date.now())?.stageIds.map((id) => template.stages.find((s) => s.id === id)?.label ?? id)}
                />
              }
              applying={applyFindings.running}
              resumeChange={resumeChange}
              onResumeTaken={takeResume}
              prefill={chatPrefill}
              onPrefillTaken={takePrefill}
              onPendingShown={setPendingShown}
            />
          </div>
        </aside>
      )}
    </div>
  );
}
