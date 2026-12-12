/**
 * What an approval approves beyond its own stage's text, and the answers it replaces (L-480). Pure.
 *
 * The client's Willow Room and Juniper Room (6 Dec): a "Human approval" stage asks "I approve the current draft
 * notice for the final handoff". Ticked on Human approval v3, it approves the Draft notice that version read
 * (Draft notice v3), and Draft notice v3 said "not approved" because nothing on that version recorded it. The
 * approval names it: `approval_given.payload.covers`, the earlier stages its label names, at the version the
 * approved version read (`inputs_used.read_versions`).
 */
import type { ProjectFact } from '@/types/project';
import { approvesApproval } from './declines';
import { reservedApprovalAsked } from './left-to-go-approvals';
import type { StageDefinition, WorkflowTemplate } from './types';

export interface ApprovalCover {
  stage_id: string;
  version_id: string;
  version_number: number;
}

const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()} `;

const FILLER = new Set(['the', 'and', 'for', 'of', 'a', 'an', 'to', 'in', 'on']);

/**
 * Every word of a stage's name is in the label, in any order, other words between (8 Dec hand pass, a Willow
 * rebuild: "I approve the current draft of the notice" names Draft notice without the two words side by side).
 */
function everyWordIn(name: string, label: string): boolean {
  const own = words(name).trim().split(' ').filter((w) => w.length > 2 && !FILLER.has(w));
  return own.length > 0 && own.every((w) => label.includes(` ${w} `));
}

/** The earlier stages an approval's label names, at the versions the approved version read. */
export function approvalCovers(
  template: Pick<WorkflowTemplate, 'stages'>,
  stageId: string,
  criterionLabel: string,
  read: readonly { stage: string; id: string; number: number }[] | null | undefined
): ApprovalCover[] {
  const at = template.stages.findIndex((s) => s.id === stageId);
  if (at <= 0 || !read?.length) return [];
  const label = words(criterionLabel);
  const out: ApprovalCover[] = [];
  for (const stage of template.stages.slice(0, at)) {
    const named = [stage.label, stage.short_label].some((n) => typeof n === 'string' && n.trim().length > 2 && (label.includes(words(n)) || everyWordIn(n, label)));
    if (!named) continue;
    const used = [...read].reverse().find((r) => r.stage === stage.id);
    if (used) out.push({ stage_id: stage.id, version_id: used.id, version_number: used.number });
  }
  return out;
}

/** The covers an approval event carries, read safely. */
export function coversOf(payload: unknown): ApprovalCover[] {
  const raw = (payload as { covers?: unknown } | null)?.covers;
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is ApprovalCover => Boolean(c) && typeof (c as ApprovalCover).stage_id === 'string' && typeof (c as ApprovalCover).version_id === 'string' && typeof (c as ApprovalCover).version_number === 'number');
}

/** How an approving answer retired by the approval it gave says so (L-480). */
export const REPLACED_BY_APPROVAL = 'Replaced by your approval of ';

/**
 * Whether a fact was retired because the approval its answer gave was given (L-480). Nothing about the work
 * changed: the approval is the record, so a watcher of the facts reads it as still there (8 Dec hand pass,
 * Maple Room: retiring "I ticked 'I approve this one-page setup handoff…'", whose question mentioned doors at
 * 9:15, was read as a change to the facts and reopened all four stages).
 */
export function replacedByApproval(f: Pick<ProjectFact, 'retired_at' | 'retired_reason'>): boolean {
  return Boolean(f.retired_at) && (f.retired_reason ?? '').startsWith(REPLACED_BY_APPROVAL);
}

/**
 * Answers to Go's approval questions kept as facts before this, that gave the approval now recorded (L-480, the
 * client's Juniper Room: "I approve Draft notice v3 as shown" stayed a fact with no date that outranked the later
 * approval of v4 in the objective check). The approval replaces them; the history keeps them.
 */
export function approvalAnswersReplaced(
  /** The current facts (`currentFacts`). */
  facts: readonly Pick<ProjectFact, 'id' | 'statement' | 'source_ref' | 'retired_at'>[],
  template: Pick<WorkflowTemplate, 'stages'>,
  criterionId: string,
  /** Whether a stage has a version written: an answer approving in its own words is read as the page reads it. */
  written?: (stageId: string) => boolean
): string[] {
  const out: string[] = [];
  for (const f of facts) {
    if (f.retired_at) continue;
    const ref = (f.source_ref ?? {}) as { via?: unknown; question?: unknown; stage_id?: unknown };
    if (ref.via !== 'go answer' || typeof ref.question !== 'string') continue;
    const answer = f.statement.split(/, answered: /).slice(1).join(', answered: ').trim();
    if (!answer) continue;
    const asked = reservedApprovalAsked(template, ref.question, { stageId: typeof ref.stage_id === 'string' ? ref.stage_id : undefined, anyAuthority: true });
    if (asked?.criterion.id === criterionId && approvesApproval(answer, asked.criterion.label)) {
      out.push(f.id);
      continue;
    }
    // An approval given in the answer's own words under a question that asked for none (8 Dec hand pass).
    if (!asked && SAYS_APPROVE.test(answer) && approvesApproval(answer)) {
      const given = reservedApprovalAsked(template, `${answer}\n${ref.question}`, { anyAuthority: true, answerApproves: true, ...(written ? { written } : {}) });
      if (given?.criterion.id === criterionId) out.push(f.id);
    }
  }
  return out;
}

const SAYS_APPROVE = /\b(?:approv(?:e|es|ed|ing)|sign(?:s|ed)?\s+(?:it\s+)?off)\b/i;

/** "Human approval v3": the approving version, said on the version it covers. */
export function throughLabel(stages: readonly Pick<StageDefinition, 'id' | 'label' | 'short_label'>[], stageId: string, n: unknown): string {
  const s = stages.find((x) => x.id === stageId);
  return `${s?.short_label ?? s?.label ?? stageId}${typeof n === 'number' ? ` v${n}` : ''}`;
}

/**
 * The standing approval elsewhere that approves a version of this stage (L-480): the newest `approval_given` that
 * covers it and whose tick still stands. "Draft notice v3 approved through Human approval v3".
 */
export function approvedThrough(
  events: readonly { type: string; stage_id?: string | null; payload?: Record<string, unknown> | null }[],
  stages: readonly Pick<StageDefinition, 'id' | 'label' | 'short_label'>[],
  stageId: string,
  manualChecks?: Readonly<Record<string, boolean>> | null,
  /**
   * Which version each approval stands on: an approval counts only while it stands on the version it was given on
   * (L-520, the client's Cedar Span: an approval moved to a later version still read as approving through the earlier).
   */
  manualCheckVersions?: Readonly<Record<string, string>> | null
): { version: number; versionId: string; through: string } | null {
  for (const e of [...events].reverse()) {
    if (e.type !== 'approval_given') continue;
    const cover = coversOf(e.payload).find((c) => c.stage_id === stageId);
    if (!cover) continue;
    const criterion = e.payload?.criterion_id;
    if (manualChecks && typeof criterion === 'string' && !manualChecks[criterion]) continue;
    if (manualCheckVersions && typeof criterion === 'string' && typeof e.payload?.version_id === 'string' && manualCheckVersions[criterion] && manualCheckVersions[criterion] !== e.payload.version_id) continue;
    return { version: cover.version_number, versionId: cover.version_id, through: throughLabel(stages, e.stage_id ?? '', e.payload?.version_number) };
  }
  return null;
}
