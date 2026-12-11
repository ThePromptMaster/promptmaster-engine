'use client';

import { levelFor } from '@/lib/agent/policy';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { shownStopReason } from '@/lib/i18n/stop-reasons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { asksForApproval } from '@/lib/agent/repeat-question';
import { approvalsAskedFor, cardApproval, choicesBesideTicks, describeNeed, isClearedNote, needIsDecidedOnStage, type NeedContext, type StuckOption } from '@/lib/agent/needs';
import type { useGoLoop } from '../use-go-loop';
import { GoTerms } from './authorization-dialog';
import { DecisionPrompt, QuestionPrompt, type LatestChange } from './decision-prompt';
import { GoControl } from './go-control';
import { GoAlertsControl } from './go-alerts-control';
import { RefusedApprovalNote } from './refused-approval-note';
import { refusalOf, type RefusedApproval } from '@/lib/workflow/refused-approval';
import type { GoAlerts } from './use-go-alerts';
import { NeedsYouCard } from './needs-you-card';
import { PolicySelector } from './policy-selector';
import { RoutineDecisions } from './routine-decisions';
import type { RoutineDecisions as RoutinePolicy } from '@/types/project';
import type { AgentStep } from '@/types/agent';
import { givenByChoosing, type DecisionOffer } from '@/lib/workflow/decision-options';
import { showsQueue, stillWaiting, type QueueEntry, type QueueItem } from '@/lib/agent/user-queue';
import { QuestionQueue, type QueueAnswer } from './question-queue';
import { StepTimeline } from './step-timeline';
import { RunAccountCard } from './run-account';
import { LatestUpdateCard } from './latest-update';
import type { LatestUpdate } from '@/lib/workflow/latest-update';
import { TransparencyPanel } from './transparency-panel';
import { doingNow } from '@/lib/agent/doing';
import { failingChoices } from '@/lib/workflow/decision-options';
import type { ApprovalBlock } from '@/lib/workflow/approval-on-screen';

/**
 * Go mode (PM-17 … PM-20): the four layers side by side — the stage (where),
 * the mode (how to think), the action (what now) and the execution policy (how
 * autonomously) — with what is actually happening underneath.
 */
/** What the workspace can do on the run's behalf when it needs the user (B4). */
export interface NeedsActions {
  approveOutline: (stageId: string) => Promise<void>;
  unblock: () => Promise<void>;
  /**
   * `onStageId`: the stage the approval belongs to, when it is not the one on the page. False when nothing was
   * recorded: refused, or held by the check of its version (L-460), so Go is not resumed past it.
   */
  /** `versionId`: the version the control asked about; the write refuses it once the stage holds another (L-488). */
  tick: (criterionId: string, reason?: string, onStageId?: string, opts?: { overCheck?: boolean; versionId?: string }) => Promise<boolean | void>;
  /**
   * Give a reserved approval by choosing (12 Nov): the tick on that stage, the
   * choice recorded as a fact, and the stage reopened for the decision to be
   * written into it.
   */
  decide?: (criterionId: string, stageId: string, choice: string) => Promise<void>;
  /** Decline a reserved approval on the version the stop asked about (28 Nov, L-347). */
  decline?: (criterionId: string, stageId: string, by: string, note: string, versionId?: string) => Promise<void>;
  /** Whose decision an approval is ("the committee"), by criterion id. */
  approverOf?: (criterionId: string, stageId: string) => string;
  /**
   * An approval given on an earlier version than the one now asked about: which, by whom, and how many
   * figures changed since (L-394). Null when there is nothing to compare.
   */
  compare?: (criterionId: string, stageId: string) => { approved: number; byGo: boolean; figures: number } | null;
  /** Open the stage at its comparison with the approved version. */
  showChanges?: (stageId: string, criterionId: string) => void;
  /** A review link still waiting on this approval (L-348): said on Go's stop. */
  reviewWaiting?: (criterionId: string) => { who: string; version: number; date: string } | null;
  /** The same, for a question of Go's that asks for a reserved approval (Cobalt/Northline pass, 29 Nov). */
  reviewWaitingFor?: (question: string) => { who: string; version: number; date: string } | null;
  /**
   * Say a row carried forward as unmet is settled (12 Nov), with the answer
   * that settles it when one was typed: the answer is recorded as a fact and
   * the row is marked on its own table. Its status is not changed.
   */
  settleRow?: (stageId: string, rowId: string, answer?: string) => Promise<void>;
  /** Skip the current stage, with the reason given. */
  skip?: (reason: string) => Promise<void>;
  /** Start the next round of a looping workflow: the user's return to its first stage. */
  nextRound?: (toStageId: string, reason: string) => Promise<void>;
  /** Add the next task as a stage and enter it (25 Oct): the user's own `stage_added`. */
  addStage?: (wanted: { title: string; kind: string; work: string; after?: string; asked?: boolean }) => Promise<void>;
  /** Bring the stage's table into view, at the first row still to decide. */
  showTable?: () => void;
  showBatch?: () => void;
  /** Bring the Data panel into view, where a file is attached. */
  showData?: () => void;
  /** Keep a reopened stage as it is now: its recheck is dismissed, on that stage only. */
  keepStage?: (stageId: string, reason?: string) => Promise<void>;
  /** Show a stage on the page. */
  openStage?: (stageId: string) => void;
  /** Open the Finish dialog, with what is still unmet recorded as the limitation it finishes with (5 Nov). */
  finishWithLimitation?: (items: readonly string[]) => void;
  /** Update every stage a change still offered names (L-505): the impact panel's Update with all of them. */
  takeOfferedChange?: () => Promise<void>;
  /** Leave every stage a change still offered names as it is (L-505): the impact panel's Keep them as they are. */
  keepOfferedChange?: () => Promise<void>;
  /**
   * Decide one review row on another stage, from Go's stop that names it
   * (1 Nov): saved as the user's own decision on that stage's table.
   */
  decideRow?: (stageId: string, rowId: string, status: 'accepted' | 'rejected', reason?: string) => Promise<void>;
}

export function GoPanel({
  approvalBlock,
  blockText,
  onOpenForApproval,
  folderChoice,
  go,
  stageLabel,
  mode,
  stageMode,
  needsActions,
  needContext,
  dockHost = null,
  alerts,
  routine,
  stageModes,
  latestChange = null,
  latestUpdate = null,
  onOpenStage,
  onApplyAnyway,
  stageName,
  refusedApproval = null,
  onApproveAnyway,
  stageByEnglish,
  otherWork,
  meanwhileFor,
  decisionOffers,
  queue,
  decideByAnswer,
  leftForGo,
  recordedDecision = null,
  onDismissRecorded,
}: {
  /**
   * Why an approval cannot be given from what is on screen (L-410, L-437): an earlier version, another
   * stage, or a stage waiting for its recheck. Every approval control here reads it, the pinned copy too.
   */
  approvalBlock?: (where: { stageId?: string; criterionId?: string; versionId?: string }) => ApprovalBlock | null;
  /** What a blocked control says instead ("Open Final handoff v3 to approve it"). */
  blockText?: (block: ApprovalBlock) => string;
  /** Takes the reviewer to the version the approval is for, or rechecks a stage waiting for it. */
  onOpenForApproval?: (block: ApprovalBlock) => void;
  go: ReturnType<typeof useGoLoop>;
  /**
   * The decision just recorded, said here because the page moves on with Go (L-275; 22 Nov,
   * Sean: "I landed on Final memo … I couldn't tell what happened to my tap on A").
   */
  recordedDecision?: { stage: string; choice: string; replaces: readonly string[] } | null;
  onDismissRecorded?: () => void;
  /**
   * Gives a waiting decision its approval when an answer to Go's own question names one of its
   * options, and says whether it did (12 Nov: the same choice was asked as a question and then
   * asked again as the approval).
   */
  decideByAnswer?: (answer: string) => Promise<boolean>;
  /**
   * What else in the project waits on the user, shown under Go's stop so it is
   * all asked at once (12 Nov). Answering one records it; the stop itself resumes.
   */
  queue?: { entries: readonly QueueEntry[]; offers?: Record<string, DecisionOffer>; onAnswer: (entry: QueueEntry, answer: QueueAnswer) => Promise<{ open: QueueItem[] } | void> };
  /** What Go could still do on its own (17 Nov): said under the run's account when it pauses. */
  leftForGo?: readonly { kind: 'recheck' | 'finish'; stageId: string }[];
  /** The options each waiting reserved approval offers, by criterion id (`useDecisionOptions`). */
  decisionOffers?: Record<string, DecisionOffer>;
  /**
   * A stage's name as the page says it, by id (client, 22 Oct: "Hasta ahora:
   * … Question, Literature" under Español). Go's own `stageLabelFor` is the
   * English it records and is told; this is only for showing.
   */
  /** The last approval press that recorded nothing, and giving it anyway on purpose (L-506). */
  refusedApproval?: RefusedApproval | null;
  onApproveAnyway?: (refused: RefusedApproval) => Promise<boolean>;
  stageName?: (id: string) => string;
  /** A stage's English name, as the page says it: for the names inside Go's recorded reasons. */
  stageByEnglish?: (english: string) => string;
  stageLabel: string;
  mode: string;
  /** The mode the current stage recommends. */
  stageMode?: string;
  needsActions?: NeedsActions;
  /** What is true of the project now, for a request whose wording depends on it. */
  needContext?: NeedContext;
  /**
   * Where a pinned copy of the controls goes while the panel's own are
   * scrolled out of view: a sticky host at the top of the work column. The
   * client, 2 Oct: "you should see [the play button] all the time so you
   * don't have to keep scrolling back and forth".
   */
  dockHost?: HTMLElement | null;
  /** The opt-in alert when Go stops (`useGoAlerts`, held by the workspace so it outlives this panel). */
  alerts?: GoAlerts;
  /** 13 Oct: each stage in its own recommended mode, or the project's mode everywhere. */
  stageModes?: { value: 'stage' | 'project'; onChange: (v: 'stage' | 'project') => void };
  /** Whether another stage holds work Go can do while an approval here waits (`otherWorkFor`). */
  otherWork?: (stageId: string) => boolean;
  /** What is ready and what waits on a stage's decision, in the interface's words (26 Nov, L-291). */
  meanwhileFor?: (stageId: string) => { ready: string; waiting: string } | null;
  /** The latest version of the stage Go asks about, when it came from applied findings. */
  latestChange?: LatestChange | null;
  /** The latest update to the project: what it touched, the tasks since, and any blocked check (L-321). */
  latestUpdate?: LatestUpdate | null;
  /** Opens a stage from the latest update. */
  onOpenStage?: (stageId: string, heading?: string) => void;
  /** The mismatch card for a stop on a folder rule and a note (L-280), by its conflict id; null once chosen. */
  folderChoice?: (conflictId: string) => ReactNode;
  /** "Routine decisions": who may decide an approval Go can check (5 Oct). */
  routine?: { value: RoutinePolicy; onChange: (v: RoutinePolicy) => void };
  /** L-93: ask which takes priority about a record Go kept under the routine-decision policy. */
  onApplyAnyway?: (step: AgentStep) => void;
}) {
  // Stage names for showing; Go's own `stageLabelFor` stays what it records.
  const shownStage = stageName ?? go.stageLabelFor;
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const [controlsInView, setControlsInView] = useState(true);
  useEffect(() => {
    const el = controlsRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setControlsInView(entry.isIntersecting), { threshold: 0.2 });
    observer.observe(el);
    return () => observer.disconnect();
  });
  const live = go.run && !go.run.ended_at;
  const expanded = open || Boolean(live) || go.steps.length > 0 || Boolean(go.authorizing);
  const current = go.steps.at(-1) ?? null;
  // 4 Nov (Sean): what Go is doing, in plain words, beside the button and on the pinned copy.
  const doing = doingNow(current, shownStage, { thinking: go.phase === 'thinking', progress: go.progress });
  // A stop whose request the user has met asks nothing: Resume is the move, not "Answer Go's question" (7 Dec pass).
  const askingUser = Boolean(live && go.run!.status === 'awaiting_decision' && !go.pendingStep && !go.active && !(!go.run!.needs && isClearedNote(go.run!.stop_reason)));
  const canResume = Boolean(live && (go.run!.status === 'blocked' || go.run!.status === 'awaiting_decision') && !go.pendingStep);
  // The "I need you to…" card (B4): shown for a stop the user can clear, live
  // or used-up. A question keeps its own prompt.
  // …except a used-up window the run is about to follow with another on its own.
  const carryingOn = go.run?.needs?.kind === 'continue_budget' && go.run.policy === 'autonomous' && go.autoPending;
  const need = !go.active && !go.pendingStep && !carryingOn && go.run?.needs && go.run.needs.kind !== 'answer_question' && (live || go.run.status === 'budget_exhausted')
    ? go.run.needs
    : null;
  // The status panel below already says so; this only keeps it from being asked as a question.
  const cleared = canResume && !need && isClearedNote(go.run?.stop_reason);
  const canContinue = Boolean(
    go.run && go.run.status === 'budget_exhausted' && go.run.policy === go.policy && go.run.budget_steps === go.budget
  );
  // The button's own word (Sean, 10 Oct, email 6.3: the record said "press Go"
  // while the button read "Resume").
  const button = canResume ? t('go.resume') : canContinue ? t('go.continue') : t('go.go');
  const next = go.pendingStep
    ? t('go.nextWaiting', { step: go.stepLabel(go.pendingStep) })
    : go.phase === 'thinking' || go.phase === 'performing'
      ? t('go.nextAfter')
      : go.run?.status === 'completed'
        ? t('go.nextNothing')
        : t('go.nextPress', { button });
  // 17 Nov (Sean): "When I clicked one, Go continued before I could answer the others …
  // Could I record all four answers while Go stays paused, then hit Resume once?" An
  // answer on the card is recorded; the run resumes only when nothing else waits.
  // Shown only until another step runs: then it is out of date.
  const [recordedAt, setRecorded] = useState<{ what: string; open: number; resume: () => Promise<unknown>; steps: number } | null>(null);
  const recorded = recordedAt && recordedAt.steps === go.steps.length ? recordedAt : null;
  const tickedHere = useRef<{ runId: string | null; ids: Set<string>; labels: string[] }>({ runId: null, ids: new Set(), labels: [] });
  const resumeUnlessMoreWaits = async (answered: { criterionIds?: string[]; rowIds?: string[] }, what: string, resume: () => Promise<unknown>) => {
    const left = queue ? stillWaiting(queue.entries, answered) : [];
    if (left.length) {
      setRecorded({ what, open: left.length, resume, steps: go.steps.length });
      return;
    }
    setRecorded(null);
    await resume();
  };
  // The approval Go's stop asks for, when it cannot be given from what is on screen (L-437).
  const tickBlock = need?.kind === 'tick_criterion' ? (approvalBlock?.({ stageId: need.stageId, ...(need.checkedVersionId ? { versionId: need.checkedVersionId } : {}) }) ?? null) : null;
  const blocked = (b: ApprovalBlock | null) => (b ? { label: blockText ? blockText(b) : '', open: () => onOpenForApproval?.(b) } : null);
  const act = async (option?: StuckOption, note?: string) => {
    if (!need) return;
    switch (need.kind) {
      case 'approve_outline':
        await needsActions?.approveOutline(need.stageId);
        await go.go();
        return;
      case 'unblock_stage':
        // Adding data is done on the page; the card notices and offers Resume.
        if (option === 'add_data') {
          needsActions?.showData?.();
          return;
        }
        if (option === 'skip') {
          await needsActions?.unblock();
          await needsActions?.skip?.(`Marked stuck and skipped for now: ${need.reason}`);
          await go.go();
          return;
        }
        // Carry on by hand: the block is lifted and Go stays stopped; Resume
        // appears once the card notices the stage is no longer stuck.
        if (option === 'clear') {
          await needsActions?.unblock();
          return;
        }
        await needsActions?.unblock();
        await go.go();
        return;
      case 'tick_criterion':
        // The check said a required thing is missing (L-411): fixed first, or approved over it on purpose,
        // with the check's words recorded on the approval.
        if (option === 'fix' && need.checkIncomplete) return go.fixObjective([need.checkIncomplete], need.stageId, { stageCheck: true });
        // Never given from another version, another stage or a stage awaiting its recheck: taken there instead.
        if (tickBlock) {
          onOpenForApproval?.(tickBlock);
          return;
        }
        if (option === 'approve_anyway' && need.checkIncomplete) {
          if ((await needsActions?.tick(need.criterionId, `Approved over the check, which said ${need.checkIncomplete}.`, need.stageId, need.checkedVersionId ? { versionId: need.checkedVersionId } : undefined)) === false) return;
          await resumeUnlessMoreWaits({ criterionIds: [need.criterionId] }, `“${need.label}”`, () => go.go());
          return;
        }
        // A finding still undecided elsewhere is settled first; Go then asks
        // for the approval again of the work as it now stands (2 Nov).
        if ((option === 'accept_row' || option === 'reject_row') && need.openRows?.length === 1 && needsActions?.decideRow) {
          const row = need.openRows[0];
          await needsActions.decideRow(
            row.stageId, row.id, option === 'accept_row' ? 'accepted' : 'rejected',
            option === 'reject_row' ? `Rejected from Go's request on ${stageLabel}.` : undefined
          );
          await resumeUnlessMoreWaits({ rowIds: [row.id] }, `${row.id} ${option === 'accept_row' ? 'accepted' : 'rejected'}`, () => go.go());
          return;
        }
        // The card said what the check found and that approving accepts the version as it stands (L-460): the
        // press is on purpose, recorded over the check with its words. Asked with no word of it, the tick holds.
        const pressed = cardApproval(need, note);
        if ((await needsActions?.tick(need.criterionId, pressed.reason, need.stageId, { ...(pressed.overCheck ? { overCheck: true } : {}), ...(need.checkedVersionId ? { versionId: need.checkedVersionId } : {}) })) === false) return;
        await resumeUnlessMoreWaits({ criterionIds: [need.criterionId] }, `“${need.label}”`, () => go.go());
        return;
      case 'skip_stage':
        await needsActions?.skip?.(need.reason);
        await go.go();
        return;
      case 'next_round':
        await needsActions?.nextRound?.(need.toStageId, need.reason);
        await go.go();
        return;
      case 'add_stage':
        await needsActions?.addStage?.({ title: need.title, kind: need.stageKind, work: need.work, ...(need.after ? { after: need.after } : {}), ...(need.asked ? { asked: true } : {}) });
        await go.go();
        return;
      case 'wait_for_jobs':
        await go.go();
        return;
      case 'continue_budget':
        await go.continueRun();
        return;
      case 'large_job':
        await go.acknowledgeLargeJob(need.sections);
        return;
      case 'objective_check':
        // What each button does is on it (11 Oct): fix and check again, carry
        // on to what the workflow still holds, or stop here.
        if (option === 'fix') return go.fixObjective(need.items, need.stageId);
        if (option === 'stop') return go.stop();
        // Tried twice (5 Nov): open it to change it, or finish with it stated. Neither runs Go again.
        if (option === 'open') return needsActions?.openStage?.(need.stageId);
        if (option === 'finish') return needsActions?.finishWithLimitation?.(need.items);
        if (option === 'settle_row' && need.carried?.length === 1 && needsActions?.settleRow) {
          const row = need.carried[0];
          await needsActions.settleRow(row.stageId, row.id, note);
        }
        if ((option === 'accept_row' || option === 'reject_row') && need.rows?.length === 1 && needsActions?.decideRow) {
          const row = need.rows[0];
          await needsActions.decideRow(
            row.stageId, row.id, option === 'accept_row' ? 'accepted' : 'rejected',
            option === 'reject_row' ? `Rejected from Go's stop on ${stageLabel}.` : undefined
          );
        }
        await go.go();
        return;
      case 'offered_change':
        // The user's choice, as on the impact panel (L-483/L-505): Update reopens the stages and Go updates them.
        if (option === 'keep_change') {
          await needsActions?.keepOfferedChange?.();
          await go.go();
          return;
        }
        await needsActions?.takeOfferedChange?.();
        return;
      case 'repair_stuck':
        // What each button does is on it (13 Oct): once more, keep it, or open it.
        if (option === 'keep') {
          await needsActions?.keepStage?.(need.stageId, need.byHand ? 'Kept as it is: Go does not revise this stage itself.' : undefined);
          await go.go();
          return;
        }
        if (option === 'open') {
          needsActions?.openStage?.(need.stageId);
          return;
        }
        await go.retryRepair(need.stageId, note);
        return;
      case 'decide_rows':
      case 'triage_findings':
        // The rows are the user's to decide one by one; the button only takes them there.
        needsActions?.showTable?.();
        return;
      case 'paste_batch':
        needsActions?.showBatch?.();
        return;
      case 'import_contacts': {
        // The list's own box, on the Contacts stage (27 Nov).
        const box = document.querySelector<HTMLElement>('[data-import-text]');
        box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        box?.focus();
        return;
      }
      default:
        return;
    }
  };

  const controlProps = {
    run: go.run,
    running: go.active,
    doing,
    calls: go.calls ?? null,
    budget: go.budget,
    onBudget: go.setBudget,
    // Resume is also the way to update work a change reopened: with the
    // next-step bar out of the way while Go waits, it opens a fresh window
    // when this one is nearly spent, as "Apply and continue" did (18 Oct).
    onGo: () => void go.update(),
    onStop: () => void go.stop(),
    canResume,
    canContinue,
    disabled: go.phase === 'watching' || Boolean(go.pendingStep) || Boolean(go.authorizing),
    // A suggestion to skip has two answers: the card's button, or Resume to do the stage.
    // A table's button only shows the way, so Resume stays beside it.
    hideResume: Boolean(need && need.kind !== 'skip_stage' && need.kind !== 'next_round' && need.kind !== 'add_stage' && !needIsDecidedOnStage(need) && needsActions && describeNeed(need, shownStage, needContext, locale).action),
  };
  // Something on the panel is waiting for the user: the pinned copy says so and takes them there.
  const waiting = Boolean(go.pendingStep || need || askingUser || go.authorizing);
  // The pinned copy carries the button Go is waiting for, not only a way to
  // find it (14 Oct, Sean: "the new go button for revisions doesn't show up
  // sometimes" — it was on the card, scrolled out of view, with Resume hidden).
  const needed = need ? describeNeed(need, shownStage, needContext, locale) : null;
  // An approval that is a decision is given on the card, where its options
  // are (12 Nov, production pass): the pinned copy still read "Approve and
  // resume" and ticked it bare, which on an iPad is the only button in view.
  const offer = need?.kind === 'tick_criterion' && !(need.openRows ?? []).length && needsActions?.decide ? decisionOffers?.[need.criterionId] : undefined;
  const choosesOnCard = givenByChoosing(offer);
  // The pinned copy says what the card says (19 Nov production pass): "Approve", not
  // "Approve and resume", when something else still waits and the run stays paused.
  const cardPauses = need?.kind === 'tick_criterion' && Boolean(queue) && stillWaiting(queue!.entries, { criterionIds: [need.criterionId] }).length > 0;
  const dockLabel = (label: string) => (cardPauses && label === t('need.approveResume') ? t('qq.approve') : label);
  // An approval pressed and refused says so, with why, on the card, its pinned copy and the queue (L-506).
  const refusedHere = need?.kind === 'tick_criterion' ? refusalOf(refusedApproval, need.criterionId, need.stageId, null) : null;
  const refusedNote = (r: RefusedApproval, label: string) => (
    <RefusedApprovalNote
      refused={r}
      stageName={shownStage(r.stageId)}
      onOpen={onOpenStage ? () => onOpenStage(r.stageId) : undefined}
      onAnyway={onApproveAnyway ? async () => {
        if (await onApproveAnyway(r)) await resumeUnlessMoreWaits({ criterionIds: [r.criterionId] }, `“${label}”`, () => go.go());
      } : undefined}
    />
  );
  const dockAction: { label: string; option?: StuckOption; acts: boolean; opens?: () => void } | null =
    refusedHere
      ? { label: t('ap.refusedTitle', { what: refusedHere.version ? `${shownStage(refusedHere.stageId)} v${refusedHere.version}` : shownStage(refusedHere.stageId) }), acts: false }
      : tickBlock
      // The dock is one line: a stage awaiting its recheck says only that; the card above says why (L-437).
      ? { label: tickBlock.kind === 'stale' ? t('ap.recheckFirst', { n: tickBlock.current }) : blocked(tickBlock)!.label, acts: false, opens: blocked(tickBlock)!.open }
      : choosesOnCard
      ? { label: t('nyc.chooseOnCard'), acts: false }
      : needed && needsActions && !needIsDecidedOnStage(need!) && (needed.options?.[0] || needed.action)
      ? { label: dockLabel(needed.options?.[0]?.label ?? needed.action!), option: needed.options?.[0]?.id, acts: true }
      : askingUser
        ? { label: t('controls.answerGo'), acts: false }
        : null;
  const dock =
    expanded && dockHost && !controlsInView
      ? createPortal(
          <section aria-label={t('go.buttons')} className="max-lg:pointer-events-none max-lg:flex max-lg:justify-end lg:rounded-xl lg:bg-[var(--surface-container)] lg:px-4 lg:py-2 lg:shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
            {/* On a phone or an iPad the pinned copy is one small button, not a
                bar over the text (Sean, 10 Oct, emails 6.11 and 8). */}
            <button
              onClick={() => (dockAction?.opens ? dockAction.opens() : dockAction?.acts ? void act(dockAction.option).catch(() => sectionRef.current?.scrollIntoView({ block: 'start' })) : sectionRef.current?.scrollIntoView({ block: 'start' }))}
              className={`pointer-events-auto flex max-w-[80vw] items-center gap-1 rounded-full px-3 py-1.5 text-label shadow-[0_4px_12px_rgba(0,0,0,0.15)] lg:hidden ${
                waiting ? 'bg-[var(--pm-tertiary)] text-white' : 'bg-[var(--surface-container-highest)] text-[var(--on-surface)]'
              }`}
            >
              <span aria-hidden className="material-symbols-outlined text-[16px]">{go.active ? 'progress_activity' : 'play_arrow'}</span>
              <span className="truncate">{dockAction ? dockAction.label : waiting ? t('go.needsYou') : go.active ? (doing ?? t('go.working')) : t('go.go')}</span>
            </button>
            {/* The controls keep a real width and the buttons wrap under them:
                with a basis of 0 they were squeezed to a word a line between two
                fixed buttons on an iPad, and the bar grew over the text (Sean, 25 Oct). */}
            <div className="hidden flex-wrap items-center gap-x-3 gap-y-2 lg:flex">
              <div className="min-w-[14rem] flex-[1_1_14rem]">
                <GoControl {...controlProps} compact />
              </div>
              {dockAction && (
                <button
                  onClick={() => (dockAction.opens ? dockAction.opens() : dockAction.acts ? void act(dockAction.option).catch(() => sectionRef.current?.scrollIntoView({ block: 'start' })) : sectionRef.current?.scrollIntoView({ block: 'start' }))}
                  title={dockAction.label}
                  className="min-w-0 max-w-full truncate rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label text-[var(--on-primary)] hover:opacity-90"
                >
                  {dockAction.label}
                </button>
              )}
              <button
                onClick={() => sectionRef.current?.scrollIntoView({ block: 'start' })}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-label ${
                  waiting ? 'bg-[var(--pm-tertiary)] text-white' : 'bg-[var(--surface-container-highest)] text-[var(--on-surface)]'
                }`}
              >
                {dockAction ? t('go.showWhy') : waiting ? t('go.needsYouShow') : go.active ? t('go.showDoing') : t('go.show')}
              </button>
            </div>
          </section>,
          dockHost
        )
      : null;

  return (
    <section ref={sectionRef} data-panel="go" aria-label="Go mode" className="mb-6 scroll-mt-20 rounded-2xl bg-[var(--surface-container)] px-5 py-4">
      {dock}
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="material-symbols-outlined text-[var(--pm-primary)]">rocket_launch</span>
        <div className="me-auto">
          <h2 className="text-title text-[var(--on-surface)]">{t('go.title')}</h2>
          <p className="text-label text-[var(--on-surface-variant)]">
            {t('go.intro')}
          </p>
        </div>
        {!expanded && (
          <>
            {/* One clear action; the settings stay one click away (12 Oct, Colette: too many buttons). */}
            <button onClick={() => setOpen(true)} className="rounded-lg px-2 py-2 text-label text-[var(--on-surface-variant)] underline-offset-2 hover:text-[var(--on-surface)] hover:underline">
              {t('go.setUp')}
            </button>
            {/* One click to delegate: Autonomous, routine decisions handled, then the authorization to confirm. */}
            <button
              onClick={() => {
                routine?.onChange('handle');
                setOpen(true);
                go.handsOff();
              }}
              className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)]"
            >
              {t('go.letRun')}
            </button>
          </>
        )}
      </div>

      {recordedDecision && (
        <div role="status" data-decision-recorded className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--surface-container-low)] px-4 py-3">
          <span aria-hidden className="material-symbols-outlined text-[20px] text-[var(--pm-success)]">check_circle</span>
          <p className="me-auto min-w-0 text-body text-[var(--on-surface)]">
            {t('nyc.recorded', { stage: recordedDecision.stage, choice: recordedDecision.choice })}
            {recordedDecision.replaces.length ? ` ${t('nyc.recordedReplaces', { earlier: recordedDecision.replaces.join('; ') })}` : ''}
          </p>
          {onDismissRecorded && (
            <button type="button" onClick={onDismissRecorded} aria-label={t('nyc.recordedDismiss')} className="rounded-lg p-1 text-[var(--on-surface-variant)] hover:text-[var(--on-surface)]">
              <span aria-hidden className="material-symbols-outlined text-[18px]">close</span>
            </button>
          )}
        </div>
      )}
      {expanded && (
        <div className="mt-4 space-y-4">
          <PolicySelector value={go.policy} onChange={go.setPolicy} disabled={go.active || go.phase === 'watching'} />
          {routine && (
            <RoutineDecisions
              value={routine.value}
              onChange={(v) => {
                routine.onChange(v);
                // Handing routine decisions to Go is asking it to carry on: the level follows.
                if (!go.active && go.phase !== 'watching') go.setPolicy(levelFor(v, go.policy));
              }}
            />
          )}
          <div ref={controlsRef}>
            <GoControl {...controlProps} />
          {alerts && <div className="mt-2"><GoAlertsControl alerts={alerts} /></div>}
          </div>
          {go.policy !== 'guided' && !live && (
            <GoTerms
              policy={go.policy}
              budget={go.budget}
              autoWindows={go.autoWindows}
              onAutoWindows={go.setAutoWindows}
              disabled={go.active || Boolean(go.authorizing)}
            />
          )}
          {need && (
            <NeedsYouCard
              key={`${need.kind}:${go.run?.id}`} need={need} stageLabel={shownStage} onAction={act} context={needContext}
              approvalBlocked={blocked(tickBlock)}
              onCarryOn={need.kind === 'tick_criterion' && canResume && otherWork?.(need.stageId) ? () => void go.go() : undefined}
              nothingElse={need.kind === 'tick_criterion' && canResume && !otherWork?.(need.stageId)}
              meanwhile={need.kind === 'tick_criterion' ? meanwhileFor?.(need.stageId) ?? null : null}
              offer={need.kind === 'tick_criterion' ? decisionOffers?.[need.criterionId] ?? null : null}
              pausesAfter={cardPauses}
              approver={need.kind === 'tick_criterion' ? needsActions?.approverOf?.(need.criterionId, need.stageId) ?? '' : ''}
              reviewWaiting={need.kind === 'tick_criterion' ? needsActions?.reviewWaiting?.(need.criterionId) ?? null : null}
              compare={(() => {
                if (need.kind !== 'tick_criterion' || !needsActions?.compare || !needsActions.showChanges) return null;
                const c = needsActions.compare(need.criterionId, need.stageId);
                return c ? { ...c, onOpen: () => needsActions.showChanges!(need.stageId, need.criterionId) } : null;
              })()}
              onDecline={
                need.kind === 'tick_criterion' && needsActions?.decline
                  ? async (by, note) => {
                      await needsActions.decline!(need.criterionId, need.stageId, by, note, need.checkedVersionId);
                      await resumeUnlessMoreWaits({ criterionIds: [need.criterionId] }, `“${need.label}”`, () => go.go());
                    }
                  : undefined
              }
              onChoose={
                need.kind === 'tick_criterion' && needsActions?.decide
                  ? async (choice) => {
                      await needsActions.decide!(need.criterionId, need.stageId, choice);
                      await resumeUnlessMoreWaits({ criterionIds: [need.criterionId] }, `“${choice}”`, () => go.go());
                    }
                  : undefined
              }
            />
          )}
          {need?.kind === 'tick_criterion' && refusedHere && refusedNote(refusedHere, need.label)}
          {go.phase === 'watching' && (
            <p role="status" className="text-body text-[var(--on-surface-variant)]">
              {t('go.otherTab')}
            </p>
          )}
          {go.error && (
            <div role="alert" className="flex items-start gap-3 rounded-xl bg-[var(--pm-tertiary)]/10 px-4 py-3 text-body text-[var(--on-surface)]">
              <span className="me-auto">{go.error}</span>
              <button onClick={go.dismissError} className="text-label text-[var(--on-surface-variant)]">{t('go.dismiss')}</button>
            </div>
          )}
          {go.pendingStep && (
            <DecisionPrompt
              step={go.pendingStep}
              stale={go.pendingStale}
              label={go.stepLabel(go.pendingStep)}
              effect={go.stepEffect(go.pendingStep)}
              onApprove={() => void go.approve()}
              onReplan={() => void go.replan()}
              onDecline={() => void go.decline()}
            />
          )}
          {askingUser && !need && !cleared && go.run?.stop_reason && go.run.needs?.kind === 'answer_question' && go.run.needs.folderChoice && folderChoice && (
            <section aria-label={t('qp.label')} data-folder-choice className="rounded-xl bg-[var(--surface-container-highest)] px-5 py-4">
              <p className="text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{t('qp.asks')}</p>
              <p className="mt-1 whitespace-pre-line text-body text-[var(--on-surface)]">{shownStopReason(locale, go.run.stop_reason, stageByEnglish)}</p>
              <div className="mt-3">{folderChoice(go.run.needs.folderChoice) ?? <p className="text-body text-[var(--on-surface)]">{t('frules.choiceMade')}</p>}</div>
            </section>
          )}
          {askingUser && !need && !cleared && go.run?.stop_reason && !(go.run.needs?.kind === 'answer_question' && go.run.needs.folderChoice && folderChoice) && (
            <QuestionPrompt
              key={go.run.stop_reason}
              question={shownStopReason(locale, go.run.stop_reason, stageByEnglish)}
              expertPackage={go.run.needs?.kind === 'answer_question' ? go.run.needs.expertPackage : undefined}
              // A choice that only repeats an offered tick's words is the tick (L-468): pressed as a choice it was a note.
              choices={go.run.needs?.kind === 'answer_question' && go.run.needs.choices
                ? needsActions
                  ? choicesBesideTicks(go.run.needs.choices, approvalsAskedFor(go.run.stop_reason, needContext?.openApprovals, { openChoice: Boolean(go.run.needs.openChoice) }))
                  : go.run.needs.choices
                : undefined}
              blocked={failingChoices(
                go.run.needs?.kind === 'answer_question' ? go.run.needs.choices ?? [] : [],
                [...Object.values(decisionOffers ?? {}), ...Object.values(queue?.offers ?? {})].filter((o) => !o.loading).map((o) => o.options)
              )}
              canLeaveToGo={!(go.run.needs?.kind === 'answer_question' && (go.run.needs.repeat || go.run.needs.openChoice)) && !asksForApproval(go.run.stop_reason)}
              reviewWaiting={needsActions?.reviewWaitingFor?.(go.run.needs?.kind === 'answer_question' ? go.run.needs.question : go.run.stop_reason) ?? null}
              change={latestChange ?? undefined}
              onAnswer={async (t, contradicted) => {
                // The answer may be the choice a waiting approval asks for: then it gives that approval.
                // A choice its stage shows failing a requirement is refused and said (L-274): never
                // recorded as an answer either, where it would stand as the user's word.
                const decided = decideByAnswer
                  ? await decideByAnswer(t).catch((e: unknown) => {
                      if (e instanceof Error && e.name === 'ChoiceRefused') throw e;
                      return false;
                    })
                  : false;
                return go.answer(t, contradicted, decided ? { decided: true } : undefined);
              }}
              checkAnswer={go.checkAnswer}
              approvals={approvalsAskedFor(go.run.stop_reason, needContext?.openApprovals, { openChoice: go.run.needs?.kind === 'answer_question' && Boolean(go.run.needs.openChoice) }).map((a) => {
                // The version each tick approves, said on the button (L-488): the one the question asked of.
                const asked = go.run?.needs?.kind === 'answer_question' ? go.run.needs.asks?.find((x) => x.criterionId === a.id) : undefined;
                const n = asked?.versionId ? needContext?.versionOf?.[asked.stageId] : undefined;
                return n ? { ...a, version: n } : a;
              })}
              // Each tick is for the version the question asked of (L-488): refused, and said, once the stage holds another.
              tickBlocked={(id) => {
                const asked = go.run?.needs?.kind === 'answer_question' ? go.run.needs.asks?.find((a) => a.criterionId === id) : undefined;
                return blocked(approvalBlock?.({ criterionId: id, ...(asked?.versionId ? { versionId: asked.versionId } : {}) }) ?? null);
              }}
              onTick={
                needsActions
                  ? async (a) => {
                      const askedOf = go.run?.needs?.kind === 'answer_question' ? go.run.needs.asks?.find((x) => x.criterionId === a.id) : undefined;
                      if ((await needsActions.tick(a.id, undefined, askedOf?.stageId, askedOf?.versionId ? { versionId: askedOf.versionId } : undefined)) === false) return;
                      // Every approval the question named, each ticked here: one answer for them all (17 Nov).
                      const here = tickedHere.current.runId === (go.run?.id ?? null) ? tickedHere.current : { runId: go.run?.id ?? null, ids: new Set<string>(), labels: [] };
                      here.ids.add(a.id);
                      here.labels.push(a.label);
                      tickedHere.current = here;
                      const asked = approvalsAskedFor(go.run?.stop_reason ?? '', needContext?.openApprovals, { openChoice: go.run?.needs?.kind === 'answer_question' && Boolean(go.run.needs.openChoice) });
                      const notYet = asked.filter((x) => !here.ids.has(x.id));
                      const answer = () => go.answer(`I ticked ${here.labels.map((l) => `“${l}”`).join(' and ')}.`);
                      const others = queue ? stillWaiting(queue.entries, { criterionIds: [...here.ids, ...notYet.map((x) => x.id)] }) : [];
                      if (notYet.length || others.length) {
                        setRecorded({ what: here.labels.map((l) => `“${l}”`).join(', '), open: notYet.length + others.length, resume: answer, steps: go.steps.length });
                        return;
                      }
                      setRecorded(null);
                      await answer();
                    }
                  : undefined
              }
            />
          )}
          {recorded && !go.active && (
            <div role="status" data-recorded className="flex flex-wrap items-center gap-3 rounded-xl bg-[var(--surface-container-low)] px-4 py-3 text-body text-[var(--on-surface)]">
              <span className="me-auto">{t('go.recorded', { what: recorded.what, count: recorded.open })}</span>
              <button
                onClick={() => {
                  const resume = recorded.resume;
                  setRecorded(null);
                  void resume();
                }}
                className="rounded-lg bg-[var(--pm-primary)] px-4 py-1.5 text-label text-[var(--on-primary)]"
              >
                {t('go.resume')}
              </button>
            </div>
          )}
          {queue && showsQueue({ entries: queue.entries.length, active: go.active, pendingStep: Boolean(go.pendingStep), need: Boolean(need), canResume: canResume || Boolean(recorded) }) && (
            <QuestionQueue
              entries={queue.entries} offers={queue.offers} onAnswer={queue.onAnswer} blockedFor={(stageId) => blocked(approvalBlock?.({ stageId }) ?? null)}
              refusedFor={(criterionId, stageId) => {
                const r = refusalOf(refusedApproval, criterionId, stageId, null);
                return r && r !== refusedHere ? refusedNote(r, queue.entries.flatMap((e) => e.items).find((i) => i.criterionId === criterionId)?.text ?? '') : null;
              }}
            />
          )}
          {/* "Use my mode on every stage" was here; how PromptMaster thinks is now chosen on the stage itself (26 Nov). */}
          <LatestUpdateCard update={latestUpdate} stageName={shownStage} onOpenStage={onOpenStage} />
          <RunAccountCard run={go.run} steps={go.steps} stageLabel={shownStage} stageByEnglish={stageByEnglish} choosing={choosesOnCard} left={leftForGo ? { forGo: leftForGo, forYou: queue?.entries.length ?? 0 } : undefined} />
          {(go.run || go.steps.length > 0) && (
            <TransparencyPanel
              run={go.run}
              step={current}
              next={next}
              stageLabel={stageLabel}
              mode={mode}
              stageMode={stageMode}
              stageModes={stageModes?.value}
              thinking={go.phase === 'thinking'}
              stageName={shownStage}
              stageByEnglish={stageByEnglish}
            />
          )}
          <StepTimeline steps={go.steps} stageName={shownStage} onApplyAnyway={onApplyAnyway} />
        </div>
      )}
    </section>
  );
}
