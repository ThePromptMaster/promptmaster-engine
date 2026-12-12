/**
 * Share or hand off (the client's 6 Dec emails 11 and 12; L-484). Pure.
 *
 * What the message that goes with one saved version may say, read from the record in code: the approvals given
 * on that exact version (or through a later approval that covers it, L-480), what is still open, and, for an
 * update or a correction, what changed since the version the recipient already has. The model only words it
 * (`POST /api/share/draft`); it is told to state no approval this does not list.
 *
 * Approval and permission to send are kept apart: an approval says the version is right, never that the user
 * said to send it, and the dialog shows the two on separate lines.
 */
import { approvalsGivenByUser } from './record-status';
import type { ArtifactVersion, Project } from '@/types/project';
import { changeLine, lastSent, type SharedRecord } from './shared-versions';
import { versionChange } from './version-change';
import type { StageDefinition, WorkflowEvent } from './types';

export type SharePurpose = 'deliver' | 'decide' | 'update' | 'correct';

export interface ShareApproval {
  /** "Draft notice v4", as the page names it. */
  record: string;
  /** The approval's own words. */
  approval: string;
  by: string;
  /** Given through a later stage's approval that read this version (L-480), not on this stage itself. */
  through?: string;
}

type Version = Pick<ArtifactVersion, 'id' | 'version_number' | 'change_summary'> & { content?: string };

/**
 * The approvals that stand for this exact version: a tick on this stage given on it, and a later approval whose
 * `covers` names it. A tick given on an earlier version of this stage does not count for this one.
 */
export function approvalsOn(input: {
  stage: Pick<StageDefinition, 'id' | 'label' | 'exit_criteria'>;
  version: Pick<ArtifactVersion, 'id' | 'version_number'>;
  project: Pick<Project, 'manual_checks' | 'manual_check_versions'>;
  events: readonly (Pick<WorkflowEvent, 'type' | 'stage_id' | 'payload'> & { actor?: string | null })[];
  /** Every stage, for a covering approval's own words. */
  stages: readonly Pick<StageDefinition, 'id' | 'exit_criteria'>[];
  /** A stage's version number by id, for "through Human approval v3". */
  versionNumber: (stageId: string, versionId: string) => number | null;
  stageLabel: (id: string) => string;
  /** Who gave it, as the page says it ("you"). */
  you: string;
  /**
   * A routine approval Go gave under "Handle them for me", as the page says it (12 Dec hand pass, L-517: the message
   * said "given by me" of Check dates v4, which Go approved and whose own status line said so).
   */
  go?: string;
}): ShareApproval[] {
  const { stage, version, project, events } = input;
  const byUser = approvalsGivenByUser(events, project.manual_check_versions);
  // Go's only where the last record of that approval is Go's own commit on the version it stands on: a tick from
  // before approvals were events stays the user's.
  const lastBy = new Map<string, { go: boolean; version: unknown }>();
  for (const e of events) {
    const p = (e.payload ?? {}) as { criterion_id?: unknown; version_id?: unknown; evidence_version_id?: unknown };
    if (typeof p.criterion_id !== 'string') continue;
    if (e.type === 'approval_given') lastBy.set(p.criterion_id, { go: Boolean(e.actor) && e.actor !== 'user', version: p.version_id });
    else if (e.type === 'criterion_committed') lastBy.set(p.criterion_id, { go: true, version: p.evidence_version_id });
  }
  const who = (criterionId: string) => {
    const last = lastBy.get(criterionId);
    const goGave = !byUser.has(criterionId) && last?.go && last.version === project.manual_check_versions?.[criterionId];
    return goGave && input.go ? input.go : input.you;
  };
  const record = `${input.stageLabel(stage.id)} v${version.version_number}`;
  const standing = (criterionId: string, versionId: unknown) =>
    Boolean(project.manual_checks?.[criterionId]) && project.manual_check_versions?.[criterionId] === versionId;
  const out: ShareApproval[] = [];
  for (const c of stage.exit_criteria) {
    if (c.check === 'manual' && standing(c.id, version.id)) out.push({ record, approval: c.label, by: who(c.id) });
  }
  const seen = new Set<string>();
  for (const e of events) {
    if (e.type !== 'approval_given' || e.stage_id === stage.id) continue;
    const p = (e.payload ?? {}) as { covers?: unknown; criterion_id?: unknown; version_id?: unknown };
    const covers = Array.isArray(p.covers) ? (p.covers as { version_id?: unknown }[]) : [];
    if (typeof p.criterion_id !== 'string' || !covers.some((x) => x && x.version_id === version.id)) continue;
    // Only an approval that still stands, on the version it was given on.
    if (!standing(p.criterion_id, p.version_id) || seen.has(p.criterion_id)) continue;
    seen.add(p.criterion_id);
    const label = input.stages.find((s) => s.id === e.stage_id)?.exit_criteria.find((c) => c.id === p.criterion_id)?.label ?? '';
    const n = typeof p.version_id === 'string' ? input.versionNumber(e.stage_id, p.version_id) : null;
    out.push({ record, approval: label, by: who(p.criterion_id), through: `${input.stageLabel(e.stage_id)}${n ? ` v${n}` : ''}` });
  }
  return out;
}

/** This stage's approvals not given on this version: what a message may only call still open. */
export function pendingOn(input: {
  stage: Pick<StageDefinition, 'id' | 'exit_criteria'>;
  version: Pick<ArtifactVersion, 'id'>;
  project: Pick<Project, 'manual_checks' | 'manual_check_versions'>;
  stageLabel: (id: string) => string;
  notYet: string;
}): string[] {
  return input.stage.exit_criteria
    .filter((c) => c.check === 'manual' && c.authority !== 'delegable')
    .filter((c) => !(input.project.manual_checks?.[c.id] && input.project.manual_check_versions?.[c.id] === input.version.id))
    .map((c) => `${input.stageLabel(input.stage.id)}: "${c.label}" — ${input.notYet}`);
}

/**
 * What changed after `from`, up to and including `to`: each version's own change note, then the lines that differ
 * between the version they have and this one, worked out in code (8 Dec, production pass: a hand edit's note is only
 * "Edited by hand", and the correction said "the record does not list the individual edits").
 */
export function changesBetween(versions: readonly Version[], from: number, to: number): string[] {
  const notes = versions
    .filter((v) => v.version_number > from && v.version_number <= to)
    .sort((a, b) => a.version_number - b.version_number)
    .map((v) => {
      const line = changeLine(v.change_summary);
      return line ? `v${v.version_number}: ${line}` : '';
    })
    .filter(Boolean);
  const had = versions.find((v) => v.version_number === from)?.content;
  const now = versions.find((v) => v.version_number === to)?.content;
  if (typeof had !== 'string' || typeof now !== 'string' || had === now) return notes;
  const d = versionChange(had, now, 6);
  return [
    ...notes,
    ...d.removed.map((l) => `Since v${from}, taken out: "${l}"`),
    ...d.added.map((l) => `Since v${from}, added: "${l}"`),
    ...(d.more > 0 ? [`Since v${from}, ${d.more} more line${d.more === 1 ? '' : 's'} changed.`] : []),
  ];
}

/** The version a recipient already has, for a correction or an update: the last one recorded as sent before this one. */
export function receivedBefore(records: readonly SharedRecord[] | undefined, versionNumber: number): SharedRecord | null {
  return lastSent((records ?? []).filter((r) => r.versionNumber < versionNumber));
}

/** A `mailto:` link the person's own email program opens, with the message filled in and nothing sent. */
export function mailtoHref(to: string, subject: string, body: string): string {
  const address = to.trim().split(/[\s,;]+/)[0] ?? '';
  const q = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return `mailto:${encodeURIComponent(address).replace(/%40/g, '@')}?${q}`;
}

/** The brief says the project is internal: the dialog warns before anything leaves. */
export function saysInternal(project: Pick<Project, 'objective' | 'audience' | 'constraints'>): boolean {
  return /\b(?:internal(?:[- ]only)?|kept internal|not for (?:external|outside)|confidential)\b/i.test(
    [project.objective, project.audience, project.constraints].filter(Boolean).join('\n')
  );
}

/** An approval of this stage stands on an earlier version than the one being shared. */
export function approvedEarlier(
  stage: Pick<StageDefinition, 'exit_criteria'>,
  version: Pick<ArtifactVersion, 'id'>,
  project: Pick<Project, 'manual_checks' | 'manual_check_versions'>,
  versions: readonly Pick<ArtifactVersion, 'id' | 'version_number'>[]
): number | null {
  for (const c of stage.exit_criteria) {
    if (c.check !== 'manual' || !project.manual_checks?.[c.id]) continue;
    const on = project.manual_check_versions?.[c.id];
    if (on && on !== version.id) return versions.find((v) => v.id === on)?.version_number ?? null;
  }
  return null;
}

/** One email address, as the send route takes it. */
export function oneAddress(text: string): string | null {
  const t = text.trim().toLowerCase();
  return /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(t) ? t : null;
}
