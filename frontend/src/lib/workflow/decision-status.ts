/**
 * The decision status a record states, shown from the decision on record (28 Nov, L-346
 * follow-up; 30 Nov, L-364). Pure.
 *
 * Until 30 Nov the words were written into a status-only version the approval moved to. Sean's
 * Silver Fen (29 Nov): he approved memo v1, a v2 was saved with the decision line, and the checklist
 * and memo then said v2 was approved. An approval stays on the exact text approved, so the text is
 * left as it is and every view shows the decision in place of the words (`withRecordedDecision`).
 *
 * Writers say "Committee decision pending." where a record states a decision not yet made (L-346).
 * A peer's production pass (Northline rebuild, 28 Nov): the user approved Committee v3, the approved
 * text still said "Committee decision pending", and Go asked whether to reword it, which would have
 * made a v4 needing approval again. The words are now written in code from the decision itself, in a
 * status-only version the approval (or the decline) carries to: "Committee approved v3 (28 Nov)."
 */

import { approvalStandsOn } from './approval-stands';
import type { ArtifactVersion, Project } from '@/types/project';
import type { Decline } from './declines';
import { approverFor } from './pending-decisions';
import type { StageDefinition, WorkflowTemplate } from './types';

/** "the committee" → "Committee"; "" stays "". */
export function approverName(approver: string): string {
  const n = approver.trim().replace(/^the\s+/i, '').replace(/\s+/g, ' ');
  return n ? `${n.slice(0, 1).toUpperCase()}${n.slice(1)}` : '';
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words the writers are told to use for a decision still to be made. */
export function pendingWords(approver: string): string {
  const name = approverName(approver);
  // With nobody named it is the document's own approval (L-424): "Decision pending." was written under a
  // choice the handoff left open, and shown as "Approved on v2" beside that unanswered question.
  return name ? `${name} decision pending.` : 'Approval pending.';
}

/** Words of approving on the line a bare "Decision pending." stands on: only then is it the approval's. */
const ABOUT_APPROVAL = /\bapprov|\bsign[- ]?off\b/i;

/**
 * The record with its pending decision written as made, or `changed: false` when it states none.
 * Only the exact words the writers were given are replaced; anything else is the writer's and left.
 */
export function decisionWritten(
  content: string,
  approver: string,
  outcome: 'approved' | 'declined',
  version: number,
  date: string,
  /** Which record the text is: a bare phrase about another one is left as written (`aboutAnother`, L-491). */
  about?: RecordNames
): { content: string; changed: boolean } {
  const name = approverName(approver);
  // With no approver named the writers say "Approval pending." (L-424); before 4 Dec they said "Decision
  // pending." (L-415, a client's Ticket Stamp: the finished export said "v4 current · approved" above
  // "Approval of the fact-check: Decision pending."). That older bare phrase is the approval's only on a line
  // about approving: a client's Marsh Point wrote it under the source question the handoff left open, and the page
  // showed "Approved on v2" beside the unanswered question.
  const said = name
    ? new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}\\s+decision\\s+pending\\b\\.?`, 'giu')
    : /(?<![\p{L}\p{N}])(?:approval|decision)\s+pending\b\.?/giu;
  const plain = name ? `${name} ${outcome} v${version}${date ? ` (${date})` : ''}.` : `${outcome === 'approved' ? 'Approved' : 'Declined'} on v${version}${date ? ` (${date})` : ''}.`;
  const made = `${outcome === 'approved' ? 'Approved' : 'Declined'} on v${version}${date ? ` (${date})` : ''}`;
  let changed = false;
  const next = content
    .split('\n')
    .map((line) => {
      let out = line.replace(said, (m) => {
        if (!name && /^decision/i.test(m) && !ABOUT_APPROVAL.test(line.replace(m, ''))) return m;
        if (!name && about && aboutAnother(line, m, about)) return m;
        changed = true;
        return plain;
      });
      // "Approval status: Pending" and "**Approval:** awaiting approval" (L-518, a client's Birch Dock, 10 Dec: the memo
      // said "Approval status: Pending" under the approval it had).
      out = out.replace(LABEL_PENDING, (m, label: string, value: string, close: string) => {
        if (/^(?:\*\*|__)?status/i.test(label) && !/approv/i.test(value)) return m;
        if (about && aboutAnother(out, m, about)) return m;
        changed = true;
        return `${label}${made}${close}.`;
      });
      // "It has not been approved, sent or shared." (L-518, a client's Maple v6, approved on that very text).
      out = out.replace(NOT_APPROVED, (m, subject: string, rest: string) => {
        if (about && aboutAnother(out, m, about)) return m;
        changed = true;
        const others = rest.replace(/^(?:,\s*(?:or|and)?|\s+(?:or|and))\s*/i, '').trim();
        return `${subject} was ${outcome} on v${version}${date ? ` (${date})` : ''}${others ? `; it has not been ${others}` : ''}`;
      });
      return out;
    })
    .join('\n');
  return { content: next, changed };
}

/** A label saying the approval is still to come: "Approval status: Pending", "**Sign-off:** awaiting approval". */
const LABEL_PENDING =
  /((?:\*\*|__)?(?:approval(?:\s+status)?|sign[- ]?off(?:\s+status)?|status)(?:(?:\*\*|__)?\s*:|:(?:\*\*|__))\s*(?:\*\*|__)?)(pending(?:\s+approval)?|awaiting(?:\s+(?:your\s+)?approval)?|not\s+(?:yet\s+)?(?:given|approved))((?:\*\*|__)?)\.?/giu;

/** "It has not been approved", "This memo has not yet been approved, sent or shared". */
const NOT_APPROVED =
  /\b(it|this\s+(?:record|document|draft|memo|note|plan|handoff|version|report|summary|packet|procedure|guide))\s+has\s+not\s+(?:yet\s+)?been\s+approved\b((?:(?:,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+)(?:sent|shared|signed|issued|released|published|distributed))*)/giu;

/** Words saying an approval is missing or still to come, on a line about another record. */
const OTHER_PENDING = /not\s+given(?:\s+for\s+v\d+)?|approval\s+pending|pending\s+approval|awaiting\s+(?:your\s+)?approval|not\s+(?:yet\s+)?approved|(?:still\s+)?(?:needs|needed|requires|required)\s+(?:your\s+)?approval/giu;

/**
 * Lines naming another record whose approval stands, with that approval written as made (L-518, a client's Silver
 * Alder, 10 Dec: the handoff said of Outreach "Not given for v3" while Outreach v3 was approved). Only a line that
 * names that record and no other, at the approved version or at none.
 */
export function otherApprovalWritten(content: string, names: readonly string[], others: readonly string[], version: number): string {
  if (!names.length) return content;
  return content
    .split('\n')
    .map((line) => {
      if (!names.some((n) => nameIn(line, n))) return line;
      if (others.some((n) => nameIn(line, n) && !names.some((own) => own.toLowerCase().includes(n.toLowerCase())))) return line;
      const numbers = [...line.matchAll(/\bv(\d+)\b/gi)].map((m) => Number(m[1]));
      if (numbers.some((n) => n !== version)) return line;
      return line.replace(OTHER_PENDING, (m) =>
        /^(?:still|needs|needed|requires|required)/i.test(m) ? 'was approved on v' + version : `${/^[A-Z]/.test(m) ? 'Approved' : 'approved'} on v${version}`
      );
    })
    .join('\n');
}

/** The record a text is, and the workflow's other records, by name (L-491). */
export interface RecordNames {
  own: readonly string[];
  others: readonly string[];
  /** The workflow's last stage: "final" and "finished" are about it. */
  last: boolean;
}

/** The record names of a stage in its workflow, for `decisionWritten`. */
export function recordNamesOf(template: Pick<WorkflowTemplate, 'stages'>, stageId: string): RecordNames {
  const names = (s: Pick<StageDefinition, 'label' | 'short_label'>) => [s.label, s.short_label].filter((n): n is string => typeof n === 'string' && n.trim().length > 2);
  const at = template.stages.findIndex((s) => s.id === stageId);
  const own = at >= 0 ? names(template.stages[at]) : [];
  const others = template.stages.filter((s) => s.id !== stageId).flatMap(names).filter((n) => !own.some((o) => o.toLowerCase() === n.toLowerCase()));
  return { own, others, last: at === template.stages.length - 1 };
}

const nameIn = (line: string, name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, 'iu').test(line);

/**
 * A bare "Approval pending." that is not this record's own (L-491, a client's Cedar Span, 6 Dec: the Objective's
 * "5. The crew handoff is marked: **Schedule release — Approval pending.**" read "Approved on v1" once the Objective
 * was approved). Left as written when it is quoted, when its line names another record and not this one, or when
 * the line is about the final or finished work and this is not the last stage.
 */
function aboutAnother(line: string, match: string, about: RecordNames): boolean {
  const at = line.indexOf(match);
  const before = line.slice(0, at);
  const quotes = (before.match(/["“”]/g) ?? []).length;
  if (quotes % 2 === 1) return true;
  const rest = line.replace(match, ' ');
  if (about.own.some((n) => nameIn(rest, n))) return false;
  if (about.others.some((n) => nameIn(rest, n))) return true;
  return !about.last && /\b(?:final|finished)\b/i.test(rest);
}

/** The operation status-only versions were saved with before L-364: no longer written, still read. */
export const DECISION_STATUS_OPERATION = 'decision_status';

/** What a view needs of the record to show its decisions. */
export interface RecordedDecisionInput {
  stage: Pick<StageDefinition, 'label' | 'exit_criteria'>;
  versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'content'>[];
  /** The version shown: the decision is said only where it was made on that text. */
  shown: Pick<ArtifactVersion, 'id' | 'content'> | null | undefined;
  project: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions' | 'objective' | 'constraints'>>;
  declines?: Readonly<Record<string, Pick<Decline, 'versionId' | 'versionNumber' | 'at'>>>;
  /** The workflow, so a bare "Approval pending." about another record is left alone (L-491). */
  template?: Pick<WorkflowTemplate, 'stages'>;
  /** Every stage's versions, so a line about another record's standing approval says it (L-518). */
  stages?: Readonly<Record<string, { versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'content'>[] } | undefined>>;
}

/**
 * The shown text with each "… decision pending." the writers were given read as the decision on
 * record, when that decision was made on this very text: "Committee approved v1." For display and
 * export only; the saved version is never changed (L-364).
 */
export function withRecordedDecision(content: string, input: RecordedDecisionInput): string {
  const { stage, versions, shown, project } = input;
  if (!content || !shown) return content;
  const brief = [project.objective, project.constraints].filter(Boolean).join('\n');
  const own = input.template?.stages.find((s) => s.label === stage.label);
  const about = input.template && own ? recordNamesOf(input.template, own.id) : undefined;
  let out = content;
  for (const c of stage.exit_criteria) {
    // A routine approval given on this text is a decision on record too (L-415).
    if (c.check !== 'manual') continue;
    const approver = approverFor(stage, c, brief);
    const decline = input.declines?.[c.id];
    if (decline && decline.versionId === shown.id) {
      const when = decline.at ? new Date(decline.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
      out = decisionWritten(out, approver, 'declined', decline.versionNumber, when, about).content;
      continue;
    }
    if (!project.manual_checks?.[c.id]) continue;
    const on = versions.find((v) => v.id === project.manual_check_versions?.[c.id]);
    if (on && approvalStandsOn(versions, on.id, shown)) out = decisionWritten(out, approver, 'approved', on.version_number, '', about).content;
  }
  if (input.template && input.stages) {
    for (const other of input.template.stages) {
      if (other.label === stage.label) continue;
      const vs = input.stages[other.id]?.versions ?? [];
      const head = vs.at(-1);
      if (!head) continue;
      const names = recordNamesOf(input.template, other.id);
      for (const c of other.exit_criteria) {
        if (c.check !== 'manual' || !project.manual_checks?.[c.id]) continue;
        const on = vs.find((v) => v.id === project.manual_check_versions?.[c.id]);
        if (on && approvalStandsOn(vs, on.id, head)) out = otherApprovalWritten(out, names.own, names.others, on.version_number);
      }
    }
  }
  return out;
}

/** A record whose approval stands on its current version, by the names a text may call it (L-518). */
export interface StandingApproval {
  stageId: string;
  label: string;
  names: readonly string[];
  version: number;
}

/** Every record whose approval stands on its current version. */
export function standingApprovals(
  template: Pick<WorkflowTemplate, 'stages'>,
  stages: Readonly<Record<string, { versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'content'>[] } | undefined>>,
  project: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions'>>
): StandingApproval[] {
  const out: StandingApproval[] = [];
  for (const stage of template.stages) {
    const vs = stages[stage.id]?.versions ?? [];
    const head = vs.at(-1);
    if (!head) continue;
    const manual = stage.exit_criteria.filter((c) => c.check === 'manual');
    if (!manual.length) continue;
    const given = manual.map((c) => (project.manual_checks?.[c.id] ? vs.find((v) => v.id === project.manual_check_versions?.[c.id]) : undefined));
    // Every approval the record asks for stands on its current text.
    if (given.some((on) => !on || !approvalStandsOn(vs, on.id, head))) continue;
    out.push({ stageId: stage.id, label: stage.label, names: recordNamesOf(template, stage.id).own, version: head.version_number });
  }
  return out;
}
