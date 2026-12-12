/**
 * The stages a request sets out itself, read in code (L-400, 3 Dec). Pure.
 *
 * A client, 1 Dec: "Build a plan with me" showed Cedar Span's four stages — Objective, Step dates,
 * Check dates, Schedule — and "Make it a project" opened a one-stage Quick answer. Birch Room
 * asked for "exactly one clickable stage called Final handoff" with his explicit approval, and
 * got the Quick answer with "Approved: Not asked for"; asked for two stages, it got the five-stage
 * Single output with an optional box. The stages a request names are the workflow: the setup
 * never sizes them away, the designer keeps them word for word, and when it cannot, they are
 * built here. `request_size.stated_stages` reads the same phrasings.
 *
 * The same reading finds a stage a later requirement adds ("Use exactly four … stages …: Room
 * facts, Setup plan, Readiness check, Final handoff"), in `added-stages.ts`.
 */

import type { DesignedStage, DesignedWorkflow } from './custom';
import type { WorkflowTemplate } from './types';

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const COUNT = String.raw`(?:one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})`;
// "five separately actionable, clickable workflow stages" (a client's Alder, 6 Dec): words a request puts
// before "stages", commas between them allowed (L-441).
const ADJ = String.raw`(?:separate(?:ly)?|clickable|saved|project|named|distinct|workflow|new|own|actionable|real|actual|individual|independent|additional|extra|dedicated|standalone|explicit|proper),?`;

/** "Stages discussed: A › B › C", the start conversation's outline as the setup is given it. */
const DISCUSSED = /^\s*Stages discussed:\s*(.+)$/im;
/** "Use exactly four separately saved project stages in this order, with these exact titles: A, B, C, D." */
const LISTED = new RegExp(
  String.raw`\b(?:use|uses|using|with|has|have|in|into|needs?|keep|create)\s+(?:exactly\s+|only\s+|these\s+)?(?:(${COUNT})\s+)?(?:${ADJ}\s+){0,4}stages\b([^:\n.]{0,80}):\s*([^\n]+?)(?:\.(?=\s|$)|\n|$)`,
  'i'
);
/**
 * "Stages: A, B, C." on a line of its own (8 Dec hand pass: a request set out "Stages: My draft, Continuity check,
 * Critique, Revision, Final review." and was sized a one-stage Quick answer, as the client's Cedar Span was, L-400).
 * The plainest way to name them; "Workflow stages (in order): …" and a bulleted "- Stages: …" too, and a sentence of its
 * own inside a paragraph ("… Keep release blocked. Stages: Draft release packet, Final release packet.", 9 Dec hand pass).
 */
const HEADED = /(?:^|(?<=[.!?][ \t]))[ \t]*(?:[-*•][ \t]*)?(?:the[ \t]+)?(?:(?:workflow|project|my|our)[ \t]+)?stages(?:[ \t]+in[ \t]+order|[ \t]*\(in[ \t]+order\))?[ \t]*:[ \t]*([^\n]+?)(?:\.(?=\s|$)|\n|$)/im;
/**
 * "Four stages in this order: Object list, Draft labels, Lender clearance, Final handoff." (a client's Oak Hall,
 * 6 Dec: the brief as "Change it" rewrote it, with no verb before the count, so no stage was read and none added).
 */
const ORDERED = new RegExp(
  String.raw`(?:^|[.!?:]\s+|\n)[ \t]*(?:(?:the|use|uses|with)\s+)?(?:exactly\s+|only\s+)?(${COUNT})\s+(?:${ADJ}\s+){0,4}stages\s+in\s+(?:this|the\s+following|that|the\s+same)\s+order\s*:\s*([^\n]+?)(?:\.(?=\s|$)|\n|$)`,
  'i'
);
/**
 * "Use two stages, Screening Guide then Outreach Draft." (11 Dec, the client's Silver Alder; L-524): a count, then the
 * names after a comma or dash. Read only when the count matches the names, so no other sentence is taken for stages.
 */
const COUNTED = new RegExp(
  String.raw`\b(?:use|uses|using|with|has|have|create|needs?|keep|make)\s+(?:exactly\s+|only\s+|just\s+)?(${COUNT})\s+(?:${ADJ}\s+){0,4}stages\s*(?:,|—|–|-)\s*(?:in\s+(?:this|that)\s+order\s*,?\s*|namely\s+|first\s+)?([^\n]+?)(?:\.(?=\s|$)|\n|$)`,
  'i'
);
/** "Use exactly one clickable stage called Final handoff." */
const SINGLE = new RegExp(
  String.raw`\b(?:exactly\s+one|one|a\s+single|only\s+one)\s+(?:${ADJ}\s+){0,4}stage\s+(?:called|named|titled)\s+["“']?([A-Za-z][^"”'.,;:\n]{1,40}?)["”']?(?=[.,;:\n]|\s+(?:with|and|that|which|for)\b|$)`,
  'i'
);

function cleanLabel(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/["“”'‘’]/g, '')
    .replace(/^\s*(?:then|and|finally|lastly|first|next)\s+/i, '')
    .replace(/[.;:!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A stage name begins with a letter, in any alphabet (L-482: an example's stages in Chinese or Arabic are kept too). */
function usable(label: string): boolean {
  return /^\p{L}/u.test(label) && label.length <= 40 && label.split(' ').length <= 6;
}

/**
 * A stage's name as the start conversation's outline gives it: the outline writes "Clearance facts:
 * record the rule that …", and the name is the part before the colon or dash (3 Dec production pass).
 * '' when what is left does not read as a stage name.
 */
export function stageLabelOf(raw: string): string {
  const name = cleanLabel(raw.split(/\s*:\s+|\s+[—–-]\s+/)[0] ?? '');
  return usable(name) ? name : '';
}

/** The outline's stages as names, or [] when any of them does not read as one. */
export function outlineStageLabels(stages: readonly string[]): string[] {
  const labels = stages.map(stageLabelOf);
  return labels.length && labels.every(Boolean) ? labels : [];
}

function split(list: string, count: number | null): string[] {
  const parts = list.split(/\s*(?:›|→|->|>|,|;|\bthen\b)\s*/i).map((p) => p.trim()).filter(Boolean);
  // "A, B and C" / "A, B, and C": the last part holds two; "A and B" holds two when two are said.
  const last = parts.at(-1) ?? '';
  if (/\s+and\s+/i.test(last) && (parts.length >= 2 || count === 2)) {
    parts.splice(parts.length - 1, 1, ...last.split(/\s+and\s+/i));
  }
  return parts.map(cleanLabel).filter(Boolean);
}

/**
 * The stages the text sets out, in order, as it names them; [] when it names none, or when what
 * follows does not read as a list of short stage names (better no stages than invented ones).
 */
export function statedStages(text: string): string[] {
  const source = text ?? '';
  const discussed = DISCUSSED.exec(source);
  if (discussed) {
    const labels = discussed[1].split(/\s*(?:›|→|->|>)\s*/).map(stageLabelOf).filter(Boolean);
    if (labels.length && labels.length <= 10 && labels.every(usable)) return labels;
  }
  const listed = LISTED.exec(source);
  if (listed) {
    const count = listed[1] ? NUM[listed[1].toLowerCase()] ?? Number(listed[1]) : null;
    const labels = split(listed[3], count);
    if (labels.length && labels.length <= 10 && labels.every(usable) && (count === null || count === labels.length)) return labels;
  }
  const ordered = ORDERED.exec(source);
  if (ordered) {
    const count = NUM[ordered[1].toLowerCase()] ?? Number(ordered[1]);
    const labels = split(ordered[2], count);
    if (labels.length >= 2 && labels.length <= 10 && labels.every(usable) && count === labels.length) return labels;
  }
  const counted = COUNTED.exec(source);
  if (counted) {
    const count = NUM[counted[1].toLowerCase()] ?? Number(counted[1]);
    const labels = split(counted[2], count);
    if (labels.length >= 2 && labels.length <= 10 && labels.every(usable) && count === labels.length) return labels;
  }
  const headed = HEADED.exec(source);
  if (headed) {
    const labels = split(headed[1], null);
    if (labels.length >= 2 && labels.length <= 10 && labels.every(usable)) return labels;
  }
  const single = SINGLE.exec(source);
  if (single) {
    const label = cleanLabel(single[1]);
    if (usable(label)) return [label];
  }
  return [];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The index of the stage an approval is about: the one it names, else the last. */
export function approvalStageIndex(approval: string, stages: readonly string[]): number {
  const text = approval.toLowerCase();
  let best = -1;
  stages.forEach((label, i) => {
    if (text.includes(label.toLowerCase()) && (best < 0 || label.length > stages[best].length)) best = i;
  });
  return best >= 0 ? best : stages.length - 1;
}

/** An approval in the user's first-person words, for the stage it is on. */
export function approvalWording(label: string, last: boolean): string {
  const name = label.charAt(0).toLowerCase() + label.slice(1);
  return last ? `I approve the ${name} as final.` : `I approve the ${name}.`;
}

/**
 * The approvals a request requires and where, when it sets its stages but no "Approvals wanted"
 * line says which: each sentence asking for an approval is on the stage it names, else the last.
 */
export function approvalsFromText(text: string, stages: readonly string[]): string[] {
  if (!stages.length) return [];
  return (text ?? '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => /\b(?:approv\w*|sign-?off)\b/i.test(s) && /\b(?:require|requires|required|need|needs|explicit|human|exact)\b/i.test(s));
}

/**
 * The workflow the stated stages make, built in code: what is used when the designer could not
 * keep them. Every stage writes; each required approval is the user's, blocking, on its stage.
 */
export function designFromStages(stages: readonly string[], approvals: readonly string[], objective: string, deliverable = 'piece'): DesignedWorkflow {
  const on = new Set(approvals.map((a) => approvalStageIndex(a, stages)));
  const goal = objective.replace(/\s+/g, ' ').trim();
  const designed: DesignedStage[] = stages.map((label, i) => ({
    label,
    short_label: shortLabel(label),
    kind: 'write',
    purpose: i === 0 && stages.length > 1 ? `The first of the stages you set: ${label}.` : `${label}, as you set it.`,
    instruction: `Produce the ${label} for this work${goal ? `: ${goal}` : ''}. Keep to what this stage is for, as its name says; the other stages you set (${stages.join(', ')}) do their own parts.`,
    required: true,
    approval: on.has(i) ? approvalWording(label, i === stages.length - 1) : '',
    approval_kind: 'decision',
  }));
  return {
    name: stages.join(' → ').slice(0, 60),
    description: `The stages you set: ${stages.join(', ')}.`,
    deliverable,
    inquiry: false,
    stages: designed,
  };
}

/** The template's own stages (a chapters stage's plan aside), as labels. */
function topLabels(template: Pick<WorkflowTemplate, 'stages'>): string[] {
  return template.stages.filter((s) => s.renderer !== 'outline').map((s) => s.label);
}

/**
 * The template keeps the stated stages: the same names in the same order, and every required
 * approval a blocking approval of the user's on the stage it is about.
 */
export function keepsStatedStages(template: Pick<WorkflowTemplate, 'stages'>, stages: readonly string[], approvals: readonly string[] = []): boolean {
  const labels = topLabels(template);
  if (labels.length !== stages.length || !labels.every((l, i) => same(l, stages[i]))) return false;
  const top = template.stages.filter((s) => s.renderer !== 'outline');
  return approvals.every((a) => {
    const stage = top[approvalStageIndex(a, stages)];
    return Boolean(stage?.exit_criteria.some((c) => c.check === 'manual' && c.blocking && c.authority !== 'delegable'));
  });
}

/**
 * A stage a later requirement lists that the workflow does not have yet, and the stage it comes
 * after in that list: "Use exactly four … stages …: Room facts, Setup plan, Readiness check, Final
 * handoff" on a workflow of three. Only when every other stage listed is already in the workflow,
 * so a list that renames stages adds nothing.
 */
export function missingStatedStage(text: string, template: Pick<WorkflowTemplate, 'stages'>): { title: string; after: string | null } | null {
  const stages = statedStages(text);
  if (stages.length < 2) return null;
  const ids = stages.map((label) => template.stages.find((s) => same(s.label, label) || same(s.short_label ?? '', label))?.id ?? null);
  const missing = ids.map((id, i) => (id ? -1 : i)).filter((i) => i >= 0);
  if (missing.length !== 1) return null;
  const at = missing[0];
  return { title: stages[at], after: at > 0 ? ids[at - 1] : null };
}

/** A rail name for a longer label, cut at a word with an ellipsis: never "Reviewer changes to acce" (12 Dec). */
export function shortLabel(label: string, n = 20): string {
  const text = label.replace(/\s+/g, ' ').trim();
  if (text.length <= n) return text;
  let cut = text.slice(0, n - 1);
  if (cut.includes(' ') && !/\s/.test(text[n - 1])) cut = cut.slice(0, cut.lastIndexOf(' '));
  return `${cut.replace(/[\s,;:-]+$/, '')}…`;
}
