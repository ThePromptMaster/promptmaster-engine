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
 * words, when it asks for several deliverables or lists those names among others. A book's
 * chapters and an outreach batch stay one document, as does a brief that names one stage.
 */
import type { Project } from '@/types/project';
import { deliverableStage } from './engine';
import { listedAmongParts } from './measurable';
import { listsSeveralDeliverables } from './request-size';
import type { StageDefinition, WorkflowTemplate } from './types';

/** Renderers a record is written in: prose and lists, never a review, an assessment table, chapters or emails. */
const RECORD_RENDERERS: ReadonlySet<string> = new Set(['prose', 'list']);

function named(label: string, text: string): boolean {
  const words = label.trim();
  if (words.length < 3) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

export function recordStages(
  template: Pick<WorkflowTemplate, 'stages'>,
  project: Partial<Pick<Project, 'objective' | 'output_format'>>
): StageDefinition[] | null {
  const base = deliverableStage(template as WorkflowTemplate);
  if (!base || base.renderer === 'long_form' || base.renderer === 'outreach') return null;
  const brief = [project.objective ?? '', project.output_format ?? ''].join('\n');
  if (!brief.trim()) return null;
  const records = template.stages.filter((s) => s.required && RECORD_RENDERERS.has(s.renderer) && named(s.label, brief));
  if (records.length < 2) return null;
  const listed = records.filter((s) => listedAmongParts(s.label, brief)).length;
  return listsSeveralDeliverables(brief) || listed >= 2 ? records : null;
}
