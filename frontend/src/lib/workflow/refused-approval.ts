/**
 * An approval press that recorded nothing, kept so the control that was pressed can say why (L-506). Pure.
 *
 * The client's Silver Alder, 11 Dec: "Approve and resume" on Go's card did nothing visible. The approval was held by
 * its check's findings (`heldByItsCheck`), which the page shows only in the stage's own checklist, and Go's card asked
 * from another stage. Every refusal in `handleToggleManual` is now kept here; Go's card, its pinned copy and the queue
 * of what waits on the user read it, with what can still be done: open the version, or approve it anyway on purpose.
 */
export interface RefusedApproval {
  stageId: string;
  criterionId: string;
  /** The version the press was for, when there was one. */
  versionId: string | null;
  version: number | null;
  /** What held it, in the user's language, ending without a full stop. */
  why: string;
  /** Can be given anyway from where it was pressed: over the check's findings, or over an earlier record still open. */
  anyway: 'check' | 'upstream' | null;
  /** Every stage's version when it was refused (`headsKey`): what held it may be on another stage. */
  heads?: string;
}

type Stages = Readonly<Record<string, { versions: readonly { id: string }[] } | undefined>>;
type Approvals = { manual_checks?: Readonly<Record<string, boolean>> | null; manual_check_versions?: Readonly<Record<string, string | null | undefined>> | null };

/** Every stage's current version, and every approval with the version it was given on, as one key. */
export function headsKey(stages: Stages, approvals?: Approvals): string {
  const heads = Object.keys(stages).sort().map((id) => `${id}:${stages[id]?.versions.at(-1)?.id ?? ''}`).join('|');
  if (!approvals) return heads;
  const ticked = Object.keys(approvals.manual_checks ?? {}).filter((id) => approvals.manual_checks?.[id]).sort();
  return `${heads}#${ticked.map((id) => `${id}@${approvals.manual_check_versions?.[id] ?? ''}`).join(',')}`;
}

/**
 * The refusal, while every stage still holds the version it was refused against. A newer version anywhere retires
 * it, since what held it may be on another stage (12 Dec production pass, a Cedar copy: the queue still said Schedule
 * v11 "rests on work still awaiting approval: Step dates v6" after Go had saved Step dates v7). Pressed again, the
 * reason is read afresh. So does an approval given or taken back anywhere: "rests on work still awaiting approval:
 * Step dates v7" is no longer true once Step dates v7 is approved, and that saves no version.
 */
export function refusalStands(refused: RefusedApproval | null | undefined, stages: Stages, approvals?: Approvals): RefusedApproval | null {
  if (!refused) return null;
  if (refused.versionId && stages[refused.stageId]?.versions.at(-1)?.id !== refused.versionId) return null;
  if (refused.heads !== undefined && refused.heads !== headsKey(stages, approvals)) return null;
  return refused;
}

/** The refusal of this approval, while it still speaks of the version the stage holds. */
export function refusalOf(
  refused: RefusedApproval | null | undefined,
  criterionId: string,
  stageId: string | undefined,
  headId: string | null | undefined
): RefusedApproval | null {
  if (!refused || refused.criterionId !== criterionId) return null;
  if (stageId && refused.stageId !== stageId) return null;
  // A newer version came: the refusal was about the one before it.
  if (refused.versionId && headId && refused.versionId !== headId) return null;
  return refused;
}
