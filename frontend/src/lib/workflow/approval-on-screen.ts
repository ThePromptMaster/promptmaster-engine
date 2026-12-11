/**
 * Whether an approval may be given from what is on screen now (L-437). Pure.
 *
 * L-410 made the stage's own checklist wait while an earlier version was read. Go's pinned
 * copy of its stop did not: on production (4–6 Dec, a client's Juniper Depot and Maple
 * Annex) Final handoff v2 was on screen, "Approve and resume" in the dock recorded the
 * approval on v3, then v4, and finished the project. A stage waiting for its recheck was
 * approvable too (6 Dec, the Maple library move: v2 still listed the two boxes the change
 * had swapped). His acceptance test: every approval control brings the reviewer to the exact
 * version before it records anything, and approval opens only once the affected version is
 * updated and checked.
 *
 * One answer for every control (Go's card, its pinned copy, the ticks under Go's question,
 * the queue of what waits, the checklist, a review link) and for the write itself
 * (`handleToggleManual`, `decideApproval`), so no control can be the one that forgot.
 */
import type { MessageKey } from '@/lib/i18n/messages/en';
import type { Vars } from '@/lib/i18n/translate';

export type ApprovalBlock =
  /** An earlier version of the stage is on screen. */
  | { kind: 'older'; stageId: string; shown: number; current: number }
  /** Another stage is on screen. */
  | { kind: 'elsewhere'; stageId: string; current: number }
  /** The stage waits for its recheck after a change: its current text may be out of date. */
  | { kind: 'stale'; stageId: string; current: number; reason: string }
  /**
   * A check of the version is running, the page's or Go's (L-460, the client's Maple fixture: "Written v2,
   * checked v1, Checking Inventory", and the box for v2 was enabled): nothing is approved until it is done.
   */
  | { kind: 'checking'; stageId: string; current: number }
  /**
   * The control was drawn for a version the stage no longer holds (L-488, a client's Oak Hall: Go asked about v9,
   * v10 was saved and checked, and the Tick under the question saved the approval on v10). `asked` is 0 when the
   * page has not loaded the version the press names.
   */
  | { kind: 'moved'; stageId: string; asked: number; current: number }
  /**
   * Go is writing a new version of the stage right now (L-489, a client's Larch: Final v2 was approved while Go's
   * Apply was under way, and v3 was saved over it). Held wherever the control is, until the step ends.
   */
  | { kind: 'go_working'; stageId: string; current: number }
  /**
   * A change the user recorded with its impact shown first names this stage or one before it, and has been neither
   * taken up nor left (L-505, the client's Oak Hall copy: Final handoff v13 was approved while Lender clearance v4,
   * which the change named, still said "pending for both objects"). Held until the user decides the change.
   */
  | { kind: 'change_pending'; stageId: string; current: number; stages: string[] };

/** The stage and version the page shows: `shown` is null when the stage holds nothing yet. */
export interface OnScreen {
  stageId: string;
  shown: number | null;
}

/** The approval asked for: its stage, the version it would be given on, and the stage's recheck if one waits. */
export interface ApprovalTarget {
  stageId: string;
  /** The version the approval would be recorded on (the stage's current one). 0 when nothing is written. */
  current: number;
  /** Set while the stage waits for a recheck after a change: why, in plain words ("" when none is said). */
  staleReason?: string | null;
  /** A check of this stage, or a step of Go's that writes or checks its version, is running now (L-460). */
  checking?: boolean;
  /**
   * The version the pressed control was drawn for, when its approval would not stand on the current one
   * (`approvalStandsOn`): 0 when the page does not hold it yet. Unset when it is the current one.
   */
  asked?: number;
  /** A step of Go's that writes this stage's next version is running now (L-489). */
  goWriting?: boolean;
  /** The stages an undecided change would update, when it names this one or one before it (`changeHolds`, L-505). */
  changeWaiting?: readonly string[];
}

/**
 * The stages an undecided change holds this stage's approval on: those it names, when it names this stage or one
 * before it in the workflow. Empty when it holds nothing here.
 */
export function changeHolds(
  stages: readonly { id: string }[],
  stageId: string,
  change: { stageIds: readonly string[] } | null | undefined
): string[] {
  if (!change?.stageIds.length) return [];
  const at = stages.findIndex((s) => s.id === stageId);
  const first = Math.min(...change.stageIds.map((id) => stages.findIndex((s) => s.id === id)).filter((i) => i >= 0));
  return at >= 0 && Number.isFinite(first) && first <= at ? [...change.stageIds] : [];
}

export function approvalBlocker(target: ApprovalTarget, screen: OnScreen | null | undefined): ApprovalBlock | null {
  if (target.asked !== undefined && target.asked !== target.current) return { kind: 'moved', stageId: target.stageId, asked: target.asked, current: target.current };
  if (target.goWriting) return { kind: 'go_working', stageId: target.stageId, current: target.current };
  if (target.changeWaiting?.length) return { kind: 'change_pending', stageId: target.stageId, current: target.current, stages: [...target.changeWaiting] };
  if (!screen) return null;
  if (screen.stageId !== target.stageId) return { kind: 'elsewhere', stageId: target.stageId, current: target.current };
  if (screen.shown !== null && target.current > 0 && screen.shown !== target.current) {
    return { kind: 'older', stageId: target.stageId, shown: screen.shown, current: target.current };
  }
  if (target.staleReason !== undefined && target.staleReason !== null) {
    return { kind: 'stale', stageId: target.stageId, current: target.current, reason: target.staleReason };
  }
  if (target.checking) return { kind: 'checking', stageId: target.stageId, current: target.current };
  return null;
}

/** What the control says instead of approving, in the interface's words. */
export function approvalBlockLabel(
  block: ApprovalBlock,
  stageName: (id: string) => string,
  t: (key: MessageKey, vars?: Vars) => string
): string {
  if (block.kind === 'older') return t('cl.openToApprove', { shown: block.shown, n: block.current });
  if (block.kind === 'elsewhere') return t('ap.openStageToApprove', { stage: stageName(block.stageId), n: block.current });
  if (block.kind === 'checking') return t('ap.checkingNow', { n: block.current });
  if (block.kind === 'go_working') return t('ap.goWorking', { n: block.current, stage: stageName(block.stageId) });
  if (block.kind === 'moved') return block.asked ? t('ap.moved', { asked: block.asked, n: block.current }) : t('ap.notLoaded');
  if (block.kind === 'change_pending') return t('ap.changePending', { n: block.current, stages: block.stages.map(stageName).join(', ') });
  return block.reason.trim()
    ? t('ap.awaitingRecheckWhy', { n: block.current, reason: block.reason.trim().replace(/\.$/, '') })
    : t('ap.awaitingRecheck', { n: block.current });
}
