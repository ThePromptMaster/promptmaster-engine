/**
 * Written, checked, approved, and done in the world: one line on a stage when they differ (L-321).
 *
 * Sean, 27 Nov: "I'm also wondering what Complete means at the stage level. Is the draft finished,
 * has the current version passed its checks, has the user approved it, or has the actual work
 * happened? The museum test made that distinction pretty clear. The revised records could be
 * finished while the replacement shipment was still open. I'd like the UI to make that easy to see
 * whenever those statuses differ." Pure.
 */

import type { ProjectTask } from '@/lib/supabase/tasks';
import type { StageDefinition, WorkflowEvent } from './types';
import { approvedThrough } from './approval-covers';

export interface StageStatusSummary {
  written: number;
  /** The newest version a check covered: the stage check, or Go's re-confirmation after a change. */
  checked: number | null;
  /** The version the user's own approval is on; null when none is given. */
  approved: number | null;
  /** Real-world actions this stage still asks for (open tasks), the first few. */
  openInWorld: string[];
  openMore: number;
  /** Approved on an earlier version, and only some sections changed since (L-342). */
  sections?: { changed: string[]; unchanged: string[] };
  /** Declined, on which version and by whom (L-347). */
  declined?: { version: number; by: string };
  /** With a decline: the earlier version the approval stays on ("approved v1"). */
  approvedBefore?: number;
  /**
   * The latest version Go gave a routine approval on, said apart from the check (L-408, a client's
   * Cedar Span: Objective v2 was re-confirmed by Go with only v1 checked, and the line said "checked v2").
   */
  goApproved?: number;
  /**
   * The user's approval stands without a passing check of its version (L-461, a client's Maple fixture, 6 Dec:
   * "Written v6 · checked v5 · approved v6"): given before the rule or with the check unable to run, or over
   * what its check found.
   */
  approvedNote?: 'unchecked' | 'over_check';
  /**
   * Approved through a later stage's approval that names this record (L-480, the client's Willow Room: Draft
   * notice v3 said "not approved" after Human approval v3 approved it): its version and the approving version.
   */
  approvedThrough?: { version: number; through: string };
  /** Earlier records it rests on still awaiting approval, said beside this one's approval (L-490). */
  upstream?: string[];
  /** A correction accepted and not applied, or the user's change not taken up, holding this record (L-505). */
  holds?: string[];
}

export function stageStatusSummary(input: {
  stage: Pick<StageDefinition, 'id' | 'exit_criteria'>;
  versions: readonly { id: string; version_number: number }[];
  /** Completed stage checks by version id (failed ones left out by the caller). */
  checkedVersionIds: ReadonlySet<string>;
  events: readonly Pick<WorkflowEvent, 'type' | 'stage_id' | 'payload'>[];
  manualChecks: Readonly<Record<string, boolean>> | null | undefined;
  manualCheckVersions: Readonly<Record<string, string>> | null | undefined;
  /** Open tasks to act on now (`currentTasks(...).actionable`). */
  actionable: readonly ProjectTask[];
  /** The sections changed since the approval and those still as approved (`sectionsSinceApproval`). */
  sections?: { changed: string[]; unchanged: string[] };
  /** This stage's standing declines (`declinedNow`), L-347. */
  declined?: readonly { criterionId: string; versionNumber: number; by: string }[];
  /** The user's approvals without a passing check of their version, by criterion (`approvalCheckNotes`), L-461. */
  checkNotes?: Readonly<Record<string, 'unchecked' | 'over_check'>>;
  /** The workflow's stages, to name an approval given through a later stage (L-480). */
  stages?: readonly Pick<StageDefinition, 'id' | 'label' | 'short_label'>[];
  /** Earlier records still awaiting approval on their current version (`upstreamAwaiting`, L-490). */
  upstream?: readonly string[];
  /** What else holds the record (`recordHolds`, L-505), said whether or not it is approved. */
  holds?: readonly string[];
}): StageStatusSummary | null {
  const head = input.versions.at(-1);
  if (!head) return null;
  const numberOf = (id: unknown) => input.versions.find((v) => v.id === id)?.version_number;
  // Only a check of the stage counts as checked; Go's routine approval of a version is said as that (L-408).
  const checkedNumbers = input.versions.filter((v) => input.checkedVersionIds.has(v.id)).map((v) => v.version_number);
  const checked = checkedNumbers.length ? Math.max(...checkedNumbers) : null;
  const goNumbers = input.events
    .filter((e) => e.type === 'criterion_committed' && e.stage_id === input.stage.id)
    .map((e) => numberOf(e.payload?.evidence_version_id))
    .filter((n): n is number => typeof n === 'number');
  const goApproved = goNumbers.length ? Math.max(...goNumbers) : null;
  const reserved = input.stage.exit_criteria.filter((c) => c.check === 'manual' && c.authority !== 'delegable' && input.manualChecks?.[c.id]);
  const approvedNumbers = reserved.map((c) => numberOf(input.manualCheckVersions?.[c.id])).filter((n): n is number => typeof n === 'number');
  const approved = approvedNumbers.length ? Math.min(...approvedNumbers) : null;
  const open = input.actionable.filter((t) => t.origin === 'system' && t.stage === input.stage.id).map((t) => t.title);
  const notes = reserved.map((c) => input.checkNotes?.[c.id]).filter(Boolean);
  const approvedNote = notes.includes('unchecked') ? 'unchecked' as const : notes.includes('over_check') ? 'over_check' as const : undefined;
  const line: StageStatusSummary = {
    written: head.version_number, checked, approved, openInWorld: open.slice(0, 2), openMore: Math.max(0, open.length - 2),
    ...(goApproved !== null && goApproved !== checked ? { goApproved } : {}),
    ...(approvedNote && approved !== null ? { approvedNote } : {}),
    ...(input.sections && approved !== null && approved !== head.version_number ? { sections: input.sections } : {}),
  };
  // Declined (28 Nov, Sean's Northline; L-347): "the original approval should stay on v1".
  const no = input.declined?.[0];
  if (no) {
    line.declined = { version: no.versionNumber, by: no.by };
    // The approval is named once, after the decline, as the earlier one it is (29 Nov pass).
    line.approved = null;
    const before = numberOf(input.manualCheckVersions?.[no.criterionId]);
    if (typeof before === 'number' && before !== no.versionNumber) line.approvedBefore = before;
  }
  // The newest standing approval elsewhere that names a version of this stage (L-480).
  const through = approvedThrough(input.events, input.stages ?? [], input.stage.id, input.manualChecks, input.manualCheckVersions);
  if (through) line.approvedThrough = { version: through.version, through: through.through };
  // Approved while an earlier record it rests on still waits (L-490, a client's Alder Park): said beside the approval.
  if (input.upstream?.length && approved !== null) line.upstream = [...input.upstream];
  if (input.holds?.length) line.holds = [...input.holds];
  const differs = Boolean(line.upstream) || Boolean(line.holds) || (checked !== null && checked !== line.written) || (approved !== null && approved !== line.written) || open.length > 0 || Boolean(no) || (goApproved !== null && goApproved !== checked) || Boolean(line.approvedNote) || Boolean(line.approvedThrough);
  return differs ? line : null;
}
