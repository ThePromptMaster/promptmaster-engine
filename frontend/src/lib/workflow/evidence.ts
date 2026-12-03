/**
 * What a stage can show for being complete (PM-13), for every renderer.
 *
 * `stage_marked_complete` carries an `evidence_version_id`, and the database
 * checks it belongs to an artifact of that stage (20260927000000). For prose,
 * list and review stages that is the head version. Long-form stages had none:
 * the chapters live in `artifacts.long_form`, written section by section by
 * the job queue, and no version row ever existed — so Drafting could only
 * ever be "complete" without evidence, Go mode's advance always left it open,
 * and the export had nothing to print (Sean, 28 Sep, items 1, 2 and 15).
 *
 * Rule: `artifacts.long_form` is the live text; `artifact_versions` rows on
 * a long-form stage are its saved snapshots. Completing the stage saves one —
 * the assembled manuscript, `source_operation: 'long_form_complete'` — unless
 * the head already holds exactly that text. Revision and Editing work on
 * Drafting's manuscript and get their own snapshot on their own artifact, so
 * "the manuscript as Revision left it" is a version too.
 *
 * Used by every path that completes a stage: the transition bar, "Mark this
 * stage complete", the tick that closes a left-open stage, and Go mode's
 * advance. One function, so they cannot disagree about what counts.
 */

import type { NewVersion } from '@/lib/supabase/versions';
import type { Project } from '@/types/project';
import { manuscriptArtifactFor } from './context';
import { formatManuscript, type StageArtifactBundle } from './digest';
import type { StageDefinition, WorkflowTemplate } from './types';

export const LONG_FORM_COMPLETE = 'long_form_complete';
export const FINISHED_VERSION = 'finished_version';

export interface EvidenceInput {
  template: WorkflowTemplate;
  stage: StageDefinition;
  bundles: Record<string, StageArtifactBundle>;
  project: Pick<Project, 'mode'>;
  /** Appends a version to the stage's artifact, creating the artifact if needed. */
  appendStageVersion?: (stageId: string, name: string, version: NewVersion) => Promise<unknown>;
}

/** The written manuscript a long-form stage works on, or null if it is not all written. */
export function completedManuscript(
  template: WorkflowTemplate,
  stage: StageDefinition,
  bundles: Record<string, StageArtifactBundle>
): { text: string; sections: number; words: number } | null {
  if (stage.renderer !== 'long_form') return null;
  const outline = manuscriptArtifactFor(template, stage, bundles)?.long_form?.outline ?? [];
  if (outline.length === 0 || outline.some((s) => s.status !== 'complete')) return null;
  const text = formatManuscript(outline, Number.POSITIVE_INFINITY);
  if (!text.trim()) return null;
  return { text, sections: outline.length, words: text.split(/\s+/).filter(Boolean).length };
}

/**
 * The content a stage's summary is written from: the head version, or for a
 * long-form stage the manuscript itself (its versions are snapshots, and may
 * not exist yet).
 */
export function stageContentForSummary(
  template: WorkflowTemplate,
  stage: StageDefinition,
  bundles: Record<string, StageArtifactBundle>
): string {
  if (stage.renderer === 'long_form') {
    const outline = manuscriptArtifactFor(template, stage, bundles)?.long_form?.outline ?? [];
    return formatManuscript(outline, Number.POSITIVE_INFINITY);
  }
  return bundles[stage.id]?.versions.at(-1)?.content ?? '';
}

/**
 * The version id to cite as evidence, or undefined when there is nothing to
 * cite — in which case the caller records a plain completion, as before.
 */
export async function stageEvidence(input: EvidenceInput): Promise<string | undefined> {
  const { template, stage, bundles, project, appendStageVersion } = input;
  const own = bundles[stage.id];
  const head = own?.artifact?.stage_id === stage.id ? own.versions.at(-1) : undefined;

  if (stage.renderer !== 'long_form') return head?.id;

  const manuscript = completedManuscript(template, stage, bundles);
  if (!manuscript) return undefined;
  // Idempotent: completing the same finished manuscript twice cites one snapshot.
  if (head && head.content === manuscript.text) return head.id;
  if (!appendStageVersion) return undefined;

  const created = await appendStageVersion(stage.id, stage.label, {
    content: manuscript.text,
    source_operation: LONG_FORM_COMPLETE,
    instruction: `${stage.label}: every section written`,
    model: '',
    mode: project.mode,
    change_summary: `Full draft saved — ${manuscript.sections} sections, ${manuscript.words.toLocaleString()} words.`,
  });
  const id = (created as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : undefined;
}

/**
 * Keep the finished work before a new version of it is started (1 Oct, item
 * 26: "create new version"). Prose, list and review stages need nothing: their
 * versions are append-only, so the finished one stays in the history whatever
 * is written next. A long-form stage is edited in place, so the manuscript as
 * it stands is saved as a snapshot — unless the head already holds exactly
 * that text. Resolves to whether the finished work is in the history.
 */
export async function keepFinishedVersion(input: EvidenceInput): Promise<boolean> {
  const { template, stage, bundles, project, appendStageVersion } = input;
  const own = bundles[stage.id];
  const head = own?.artifact?.stage_id === stage.id ? own.versions.at(-1) : undefined;
  if (stage.renderer !== 'long_form') return Boolean(head);
  const text = stageContentForSummary(template, stage, bundles);
  if (!text.trim()) return false;
  if (head && head.content === text) return true;
  if (!appendStageVersion) return false;
  await appendStageVersion(stage.id, stage.label, {
    content: text,
    source_operation: FINISHED_VERSION,
    instruction: 'Kept before a new version was started',
    model: '',
    mode: project.mode,
    change_summary: `The finished work as it stood — ${text.split(/\s+/).filter(Boolean).length.toLocaleString()} words.`,
  });
  return true;
}

/**
 * The stages after `stageId` whose current version was written once `evidenceId` existed: they were
 * made from it, so completing the stage on it changes nothing they used (L-409, a client's Ticket
 * Stamp: marking Manuscript v4 complete reopened Fact-check, whose v4 was written from Manuscript v4
 * thirteen seconds after it, and Go then "repaired" it with no new version). Read from the versions'
 * saved times; a version with no time says nothing.
 */
export function writtenFrom(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Readonly<Record<string, Pick<StageArtifactBundle, 'versions'> | undefined>>,
  stageId: string,
  evidenceId: string | undefined
): string[] {
  if (!evidenceId) return [];
  const evidence = bundles[stageId]?.versions.find((v) => v.id === evidenceId);
  const at = evidence?.created_at ? Date.parse(evidence.created_at) : NaN;
  if (Number.isNaN(at)) return [];
  const from = template.stages.findIndex((s) => s.id === stageId);
  return template.stages.slice(from + 1).flatMap((s) => {
    const head = bundles[s.id]?.versions.at(-1);
    const written = head?.created_at ? Date.parse(head.created_at) : NaN;
    return !Number.isNaN(written) && written >= at ? [s.id] : [];
  });
}


/**
 * The stages after `stageId` still in progress whose current version was written before `evidenceId`:
 * drafts made from what the stage said before (3 Dec second pass, Oak Hall: Draft labels was edited and
 * closed on v3, and Go asked for approval of a Final handoff assembled from Draft labels v1). Completing
 * the stage on a new version reopens them, as it reopens the finished stages after it. Read from the
 * versions' saved times; a version with no time says nothing.
 */
export function writtenBefore(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Readonly<Record<string, Pick<StageArtifactBundle, 'versions'> | undefined>>,
  state: { stages: Record<string, { status?: string } | undefined> },
  stageId: string,
  evidenceId: string | undefined
): string[] {
  if (!evidenceId) return [];
  const evidence = bundles[stageId]?.versions.find((v) => v.id === evidenceId);
  const at = evidence?.created_at ? Date.parse(evidence.created_at) : NaN;
  if (Number.isNaN(at)) return [];
  const from = template.stages.findIndex((s) => s.id === stageId);
  return template.stages.slice(from + 1).flatMap((s) => {
    if (state.stages[s.id]?.status !== 'in_progress') return [];
    const head = bundles[s.id]?.versions.at(-1);
    const written = head?.created_at ? Date.parse(head.created_at) : NaN;
    return !Number.isNaN(written) && written < at ? [s.id] : [];
  });
}
