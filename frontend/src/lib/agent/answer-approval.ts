/**
 * The approval an answer at Go's question would give or decline, read before anything is recorded (L-438). Pure.
 *
 * 7 Dec hand pass, a Kestrel Hall rebuild: with Chair count v1 on screen and v2 current, "I approve the chair
 * count" at Go's question was refused ("Nothing was recorded"), yet the answer stood in the run as the user's, for
 * Go's memory and its repeated-question check to read. The page asks this first, and an answer it would refuse is
 * not recorded at all. The same reading as the answer's own (`use-go-loop.ts`): rows the answer decides take it,
 * then the reserved approval the question asks for, given or declined in the answer's words.
 */
import { decisionsFromAnswer, type NamedRow } from './left-to-go';
import { isDelegatedAnswer } from '@/lib/workflow/answers';
import { answerNamesOtherRecord, approvesApproval, declinesApproval } from '@/lib/workflow/declines';
import { namedVersionOf, reservedApprovalAsked } from '@/lib/workflow/left-to-go-approvals';
import type { WorkflowTemplate } from '@/lib/workflow/types';

export interface AnswerApproval {
  criterionId: string;
  stageId: string;
  /** The version the question or the answer names, when one does; else the stage's current one. */
  versionId?: string;
  gives: 'approval' | 'decline';
}

export function approvalInAnswer(args: {
  template: Pick<WorkflowTemplate, 'stages'>;
  /** The stage Go asked on. */
  stageId: string;
  question: string;
  answer: string;
  rows?: readonly NamedRow[];
  choices?: readonly string[];
  /** The control Go named beside the question (L-480). */
  control?: string;
  /** Whether an approval is still to be given. */
  open: (criterionId: string) => boolean;
  versions: (stageId: string) => readonly { id: string; version_number: number }[];
}): AnswerApproval | null {
  const { template, answer, question } = args;
  const rows = args.rows ?? [];
  if (rows.length && (isDelegatedAnswer(answer) || decisionsFromAnswer(answer, rows, args.choices ?? [], question) !== null)) return null;
  const target = reservedApprovalAsked(template, question, { stageId: args.stageId, open: args.open, anyAuthority: true, written: (id) => args.versions(id).length > 0, ...(args.control ? { control: args.control } : {}) });
  if (!target) return null;
  const gives = declinesApproval(answer)
    ? 'decline'
    : approvesApproval(answer, target.criterion.label) && !answerNamesOtherRecord(answer, target.stage, template.stages, target.criterion.label)
      ? 'approval'
      : null;
  if (!gives) return null;
  const named = namedVersionOf(answer, target.stage, template.stages) ?? namedVersionOf(question, target.stage, template.stages);
  const versionId = named !== null ? args.versions(target.stage.id).find((v) => v.version_number === named)?.id : undefined;
  return { criterionId: target.criterion.id, stageId: target.stage.id, ...(versionId ? { versionId } : {}), gives };
}

/** An answer that approves in so many words: "approve" or "sign off", never a bare "yes" or "agreed". */
const SAYS_APPROVE = /\b(?:approv(?:e|es|ed|ing)|sign(?:s|ed)?\s+(?:it\s+)?off)\b/i;

/**
 * The reserved approval an answer gives in its own words under a question that did not ask for one: an answer
 * typed in the list of what is waiting (8 Dec hand pass, a Willow rebuild: "I approve v2 (11:45 a.m.) for the
 * final handoff", under a question kept from Draft notice about which opening time to carry, was saved as a fact
 * and approved nothing). The question's own approval comes first; otherwise the answer and the question are read
 * together for the approval meant, never one with nothing written.
 */
export function approvalGivenInAnswer(args: Parameters<typeof approvalInAnswer>[0]): AnswerApproval | null {
  const asked = approvalInAnswer(args);
  if (asked) return asked;
  const { template, answer, question } = args;
  if (!SAYS_APPROVE.test(answer) || !approvesApproval(answer) || declinesApproval(answer)) return null;
  const target = reservedApprovalAsked(template, `${answer}\n${question}`, {
    open: args.open, anyAuthority: true, written: (id) => args.versions(id).length > 0,
  });
  if (!target || !args.open(target.criterion.id)) return null;
  if (answerNamesOtherRecord(answer, target.stage, template.stages, target.criterion.label)) return null;
  const named = namedVersionOf(answer, target.stage, template.stages);
  const versionId = named !== null ? args.versions(target.stage.id).find((v) => v.version_number === named)?.id : undefined;
  return { criterionId: target.criterion.id, stageId: target.stage.id, ...(versionId ? { versionId } : {}), gives: 'approval' };
}
