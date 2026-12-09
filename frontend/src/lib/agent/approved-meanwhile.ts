import type { Project } from '@/types/project';
import type { StageDefinition } from '@/lib/workflow/types';

type Approvals = Partial<Pick<Project, 'manual_checks' | 'manual_check_versions'>>;

/**
 * The approval the user gave on `headId` after a Go step began, if any (7 Dec, L-465).
 *
 * Production pass on a Maple Room rebuild: Go began applying the check's findings to Final handoff v6, the user
 * ticked "I approve this one-page setup handoff" on v6 fourteen milliseconds later, and fifteen seconds after that
 * Go saved v7 over the version just approved. A version the user approved is left alone (L-320); a step already
 * under way when the approval came is no exception. `before` is the approvals as Go read them when it chose the step
 * (L-489: not when the step began, which in a client's Larch came 0.8 s after the approval), `now` as the page holds
 * them at the moment of saving.
 */
export function approvedMeanwhile(stage: Pick<StageDefinition, 'exit_criteria'>, headId: string, before: Approvals, now: Approvals): string | null {
  for (const c of stage.exit_criteria) {
    if (c.check !== 'manual') continue;
    const onHeadNow = Boolean(now.manual_checks?.[c.id]) && now.manual_check_versions?.[c.id] === headId;
    const onHeadBefore = Boolean(before.manual_checks?.[c.id]) && before.manual_check_versions?.[c.id] === headId;
    if (onHeadNow && !onHeadBefore) return c.id;
  }
  return null;
}

/** Raised instead of saving over a version the user approved meanwhile: nothing is saved, and the approval stands. */
export class ApprovedWhileWorking extends Error {
  readonly short: string;
  constructor(label: string, version: number) {
    super(`You approved ${label} v${version} while this was being written, so nothing was saved: v${version} stays as you approved it.`);
    this.name = 'ApprovedWhileWorking';
    this.short = `${label} v${version} was approved while this was being written`;
  }
}
