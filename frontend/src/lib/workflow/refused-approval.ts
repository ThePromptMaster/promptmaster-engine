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
