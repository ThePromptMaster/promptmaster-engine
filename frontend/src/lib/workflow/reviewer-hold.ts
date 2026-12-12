/**
 * The original is left as it is until reviewer comments arrive (11 Dec, the client's Cobalt Workshop; L-522):
 * "Save the first written version as my original. You may check it and report any issues, but do not edit,
 * rewrite, apply findings to it, or create a replacement version until I provide reviewer comments … Wait if no
 * reviewer comments have arrived." Go saved Original reminder v2 and v3 as "Applied from the stage check", and on a
 * replay asked "I choose which reviewer changes to accept" with no comment anywhere.
 *
 * Read in code from the brief's own sentence. While it holds, Go checks the original and reports what it finds,
 * but offers no revision or apply of findings on it, writes nothing on the reviewer stage, and stops with
 * "Waiting for reviewer comments" there. The comments arrive when the user writes them on the reviewer stage,
 * records them as a fact, or a reviewer answers a review link.
 */
import type { ProjectFact } from '@/types/project';

import type { StageDefinition, WorkflowEvent, WorkflowTemplate } from './types';

export interface ReviewerHold {
  /** The stage holding the user's original. */
  originalStageId: string;
  /** Stages that take the reviewers' changes ("Reviewer changes to accept"). */
  reviewerStageIds: string[];
  /** The brief's sentence that holds it, as written. */
  quote: string;
  /** No reviewer comment has arrived yet. */
  waiting: boolean;
}

const COMMENTS = String.raw`reviewer(?:s'|'s|s)?\s+(?:comments?|feedback|notes?|changes?)`;
const UNTIL = new RegExp(String.raw`\b(?:until|before|unless|wait(?:ing)?(?:\s+(?:for|if no|until))?)\b[^.\n]{0,80}?\b${COMMENTS}\b`, 'i');
const NO_EDIT = /\b(?:do not|don'?t|never|must not|should not|may not)\b[^.\n]{0,120}?\b(?:edit|rewrite|revise|apply|replace|replacement|change|alter)\b/i;
const WAIT = new RegExp(String.raw`\bwait\b[^.\n]{0,40}?\b(?:no|for|until)\b[^.\n]{0,20}?\b${COMMENTS}\b`, 'i');
/** "I will provide a reviewer's comments in a later session. Wait for those comments before revising" (Juniper Room). */
const WAIT_FOR_THOSE = /\bwait\b[^.\n]{0,20}?\b(?:for|until)\s+(?:those|these|the|their|that|his|her)\s+(?:comments?|feedback|notes?)\b/i;
/** A sentence that says comments have come, not that they have not. */
const ARRIVED = new RegExp(String.raw`\b${COMMENTS}\b|\bcomments?\s+from\s+(?:the\s+)?reviewers?\b|\breviewers?\s+(?:said|asked|wants?|suggests?|commented|noted)\b`, 'i');
// Not arrived, or still to come: "I will provide a reviewer's comments in a later session".
const NEGATED = /\b(?:no|not|none|nothing|yet to|have not|haven'?t|has not|hasn'?t|until|before|wait|if|will|shall|later|once|when|expect(?:ed|s)?|going to|upcoming)\b/i;
/** What the user saved by their own hand or accepted from the chat. */
const USER_OPS = new Set(['stage_edit', 'outline_edit', 'chat_rows', 'chat_instruct', 'applied_recommendations', 'assess_batch']);

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

/** The brief's sentence that holds the original for reviewer comments, or null. */
export function holdSentence(brief: readonly (string | null | undefined)[]): string | null {
  const text = brief.filter(Boolean).join('\n');
  const reviewers = /\breviewer/i.test(text);
  for (const s of sentences(text)) {
    if ((UNTIL.test(s) && NO_EDIT.test(s)) || WAIT.test(s) || (reviewers && WAIT_FOR_THOSE.test(s))) return s;
  }
  return null;
}

/** A fact the user recorded that brings reviewer comments ("Reviewer comments: …", "The reviewer asked for …"). */
export function bringsComments(statement: string): boolean {
  return sentences(statement).some((s) => {
    const m = ARRIVED.exec(s);
    // Read up to the mention and a few words past it: "No reviewer comments …", "Reviewer comments have not arrived".
    return Boolean(m) && !NEGATED.test(s.slice(0, m!.index + m![0].length + 25));
  });
}

// "Original reminder" (Cobalt), else the first draft (Juniper Room's "First draft"); never the stage that holds the
// revision beside it ("Original and revised note").
const writes = (s: Pick<StageDefinition, 'label' | 'renderer'>) => s.renderer !== 'review' && !/\brevis|\bfinal\b/i.test(s.label);
const originalOf = (stages: readonly StageDefinition[]) =>
  stages.find((s) => writes(s) && /\boriginal\b/i.test(s.label)) ?? stages.find((s) => writes(s) && /\b(?:first\s+)?draft\b/i.test(s.label));
const isReviewers = (s: Pick<StageDefinition, 'label' | 'exit_criteria'>) =>
  /\breviewer/i.test(s.label) || s.exit_criteria.some((c) => c.check === 'manual' && /\breviewer/i.test(c.label));

/** The original the brief keeps as written, once it has a version: nothing is ever carried into it (L-522). */
export function keptOriginal(input: Parameters<typeof reviewerHold>[0]): Set<string> {
  const hold = reviewerHold(input);
  return hold && input.versions(hold.originalStageId).length ? new Set([hold.originalStageId]) : new Set();
}

export function reviewerHold(input: {
  brief: readonly (string | null | undefined)[];
  template: Pick<WorkflowTemplate, 'stages'>;
  /** Each stage's versions, oldest first. */
  versions: (stageId: string) => readonly { source_operation: string; content?: string | null; created_at?: string }[];
  facts?: readonly (Pick<ProjectFact, 'statement' | 'retired_at'> & { created_at?: string })[];
  events?: readonly Pick<WorkflowEvent, 'type'>[];
}): ReviewerHold | null {
  const quote = holdSentence(input.brief);
  if (!quote) return null;
  const original = originalOf(input.template.stages);
  if (!original) return null;
  const reviewerStageIds = input.template.stages.filter((s) => s.id !== original.id && isReviewers(s)).map((s) => s.id);
  const written = reviewerStageIds.some((id) => input.versions(id).some((v) => USER_OPS.has(v.source_operation) && (v.content ?? '').trim()));
  // Facts recorded at setup restate the brief; only what the user recorded after the original was written counts
  // (12 Dec production pass: a comment typed into the Facts panel is saved as "added to the brief", and was missed).
  const since = input.versions(original.id)[0]?.created_at;
  const recorded = (input.facts ?? []).some((f) => !f.retired_at && (!since || !f.created_at || f.created_at > since) && bringsComments(f.statement));
  const answered = (input.events ?? []).some((e) => e.type === 'review_answered');
  return { originalStageId: original.id, reviewerStageIds, quote, waiting: !(written || recorded || answered) };
}
