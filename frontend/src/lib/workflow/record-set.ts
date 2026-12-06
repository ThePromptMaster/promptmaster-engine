/**
 * The records a project delivers when it delivers several (L-355). Pure.
 *
 * Sean, 28 Nov (Northline): "'Read the full set of deal records' shows only the Legal
 * Checklist, even when opened from Committee", and Export → PDF and Word did the same. The
 * brief asked for "four independently openable, versioned records: Valuation, Investment
 * Memo, Committee Recommendation, and Legal Checklist"; the reader and every document export
 * printed `deliverableDocument`, which for a workflow with no chapters is its last required
 * prose stage: Legal.
 *
 * Derived, so a project already made reads the same: the stages the brief names, as whole
 * words (a letter off allowed, `namedAs`), when it asks for several deliverables or lists
 * those names among others. A book's
 * chapters and an outreach batch stay one document, as does a brief that names one stage.
 */
import type { Project } from '@/types/project';
import { deliverableStage } from './engine';
import { listedAmongParts } from './measurable';
import { listsSeveralDeliverables } from './request-size';
import type { StageDefinition, WorkflowTemplate } from './types';

/** Renderers a record is written in: prose and lists, never chapters or emails. */
const RECORD_RENDERERS: ReadonlySet<string> = new Set(['prose', 'list']);
/** A check's findings or an assessment's table: a record when the brief names it among the records (L-446). */
const CHECK_RENDERERS: ReadonlySet<string> = new Set(['review', 'assess']);

/** Whether two words differ by at most one letter added, dropped or changed. */
function nearly(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Where the brief names this label, as the brief writes it: the same words in order, each
 * word of five letters or more allowed one letter off ("Invetment Memo", "Legal Checlist":
 * a brief typed in a hurry still names its records). Null when it does not.
 */
export function namedAs(label: string, text: string): string | null {
  const want = label.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!want.length || want.join('').length < 3) return null;
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
  for (let at = 0; at + want.length <= words.length; at += 1) {
    const hit = want.every((w, k) => {
      const got = words[at + k][0].toLowerCase();
      return w.length >= 5 && got.length >= 5 ? nearly(w, got) : w === got;
    });
    if (hit) {
      const start = words[at].index!;
      const last = words[at + want.length - 1];
      return text.slice(start, last.index! + last[0].length);
    }
  }
  return null;
}

export function recordStages(
  template: Pick<WorkflowTemplate, 'stages'>,
  project: Partial<Pick<Project, 'objective' | 'output_format'>>
): StageDefinition[] | null {
  const base = deliverableStage(template as WorkflowTemplate);
  if (!base || base.renderer === 'long_form' || base.renderer === 'outreach') return null;
  // A stage the user asked for by name while the project ran is a record of its own, in order (L-402,
  // the client's Oak Hall: the handoff and Word left Lender clearance out, while the handoff sent readers to it).
  const asked = template.stages.filter((s) => s.asked && (RECORD_RENDERERS.has(s.renderer) || CHECK_RENDERERS.has(s.renderer)));
  const withAsked = (records: StageDefinition[] | null): StageDefinition[] | null => {
    if (!asked.length) return records;
    const ids = new Set([...(records ?? [base]).map((s) => s.id), ...asked.map((s) => s.id)]);
    return template.stages.filter((s) => ids.has(s.id));
  };
  const brief = [project.objective ?? '', project.output_format ?? ''].join('\n');
  if (!brief.trim()) return withAsked(null);
  const found = template.stages.flatMap((s) => {
    const as = s.required && RECORD_RENDERERS.has(s.renderer) ? namedAs(s.label, brief) : null;
    return as ? [{ stage: s, as }] : [];
  });
  if (found.length < 2) return withAsked(null);
  const listed = found.filter((f) => listedAmongParts(f.as, brief)).length;
  if (!(listsSeveralDeliverables(brief) || listed >= 2)) return withAsked(null);
  // A check the brief names among them is a record too, its decided findings printed as a table (L-446, the
  // client's Maple library move and Cedar Span: the handoff and Word left Reconciliation and Check dates out,
  // while Markdown printed them). It joins a set the written records make; it never makes one by itself.
  const ids = new Set(found.map((f) => f.stage.id));
  for (const s of template.stages) if (s.required && CHECK_RENDERERS.has(s.renderer) && namedAs(s.label, brief)) ids.add(s.id);
  return withAsked(template.stages.filter((s) => ids.has(s.id)));
}
