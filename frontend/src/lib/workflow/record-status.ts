/**
 * A record's approval as saved, in one line written by code (L-355). Pure.
 *
 * Sean, 28 Nov (Northline): "the exported memo implies the $62M bid has committee
 * approval while the sidebar still says Re-approve. Can we make the full-packet formats
 * include all four current records and show the saved approval status consistently?
 * For Northline, that's v1 approved historically, v3 pending." The reading view, the
 * print view, Word and Markdown each told the reader nothing of it; the only words
 * about the approval were the model's, inside the record.
 *
 * Read from the same saved approvals as the rail (`approvalsOnEarlierVersion`): a tick and
 * the version it was given on (`manual_check_versions`). An approval Go took back when it
 * went back to the stage (`reopenApprovals`) keeps its version, and stays on record as
 * given on that version; one the user unticked has none and is not shown.
 */
import { approvalStandsOn } from './approval-stands';
import type { ArtifactVersion, Project } from '@/types/project';
import { chosenFor } from './approvals';
import { briefSendsNothing, isOutgoing, outsideParty } from './left-to-go-approvals';
import type { Decline } from './declines';
import { correctionWords, type PendingCorrection } from './pending-corrections';
import type { StageDefinition, WorkflowTemplate } from './types';

export type RecordStatusKind = 'approved' | 'reapprove' | 'pending' | 'none' | 'declined';

export interface RecordStatus {
  kind: RecordStatusKind;
  /** The record's current version; 0 when nothing is saved. */
  current: number;
  /** The earliest version an approval on record was given on, when it is not the current one. */
  approvedOn: number | null;
  /** The approvals this record asks of the user, by label. */
  approvals: string[];
  /** The approval part alone: "approved on v1 (an earlier version) · v3 pending approval". */
  approval: string;
  /** The line, in words: "v3 current · approved on v1 (an earlier version) · v3 pending approval". */
  line: string;
  /** Awaiting a recheck (L-378). */
  stale?: boolean;
  /** Earlier records it rests on still awaiting approval, as "Receiving procedure v6" (L-490). */
  upstream?: string[];
  /** What else holds it from being used: a correction accepted and not applied, a change not taken up (L-505). */
  holds?: string[];
}

/** A status-only version, saved before L-364 stopped writing them. */
const DECISION_STATUS = 'decision_status';

/** How Go writes a version under the routine-decision policy (as `approvals.ts` reads it). */
const GO_ROUTINE_OPERATIONS: ReadonlySet<string> = new Set(['agent_revise', 'agent_apply', 'continuation']);

/** The approvals on this stage that are the user's to give: reserved ones, and delegable ones unless Go handles them. */
export function usersApprovals(stage: Pick<StageDefinition, 'exit_criteria'>, routine: Project['routine_decisions'] | undefined) {
  return stage.exit_criteria.filter((c) => c.check === 'manual' && !(c.authority === 'delegable' && routine === 'handle'));
}

/**
 * A record's status with what holds it up from being used (L-378, 29 Nov, Sean's Cedar Span: "Read the
 * full… and the PDF preview show the old drafts as current and approved by Go, without that warning.
 * Please show readiness next to each version label and distinguish wording approval from permission
 * to send."). Awaiting recheck is said on the line; an approval to send, release or publish is said as
 * permission to send, apart from the wording's approval.
 */
export function recordStatus(
  stage: Pick<StageDefinition, 'exit_criteria'> & Partial<Pick<StageDefinition, 'label'>>,
  versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'content' | 'source_operation'>[],
  project: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions' | 'routine_decisions' | 'facts' | 'objective' | 'constraints'>>,
  /** Standing declines by criterion (`declinedNow`): a declined record says so (L-347). */
  declines: Readonly<Record<string, Decline>> = {},
  /**
   * The stage waits for a recheck because something it used changed (L-378): true, or the reason the stage
   * was reopened. Said as "Outdated" (4 Dec, L-429, a client's Willow Room: an export of the four-table draft
   * after the change took the fourth table away read as current).
   */
  stale: boolean | string = false,
  /**
   * The stage's current version when `versions` ends at an earlier one the user chose to read or export (L-382;
   * 1 Dec production pass, Copper Fern: v4 chosen read "v4 current · pending approval" while v8 was current).
   */
  latest?: number,
  /**
   * The approvals whose standing tick the user gave, on the version it stands on (`approvalsGivenByUser`). A routine
   * approval Go stopped to ask about and the user gave is the user's (5 Dec, hand pass on Willow Room: the export
   * said "approved by Go" of an approval given on Go's card).
   */
  byUser: ReadonlySet<string> = new Set(),
  /**
   * The user's standing approvals given without a passing check of their version, by criterion
   * (`approvalCheckNotes`, L-461; a client's Maple fixture, 6 Dec: "Written v6 · checked v5 · approved v6").
   */
  checkNotes: Readonly<Record<string, 'over_check' | 'unchecked'>> = {},
  /**
   * A later stage's standing approval that approves a version of this record (`approvedThrough`, L-480, the client's
   * Willow Room: Draft notice v3 was approved on Human approval v3 and every export said nothing of it).
   */
  through: { version: number; through: string } | null = null,
  /**
   * The earlier records this one rests on that still await approval on their current version (`upstreamAwaiting`,
   * L-490, a client's Maple and Alder Park: Final handoff read "Ready" while Receiving procedure v6 awaited approval).
   */
  upstream: readonly string[] = [],
  /**
   * What else holds the record from being used, in words (`recordHolds`, L-505): a correction a check accepted that
   * its text does not have yet (Cedar Span), a change the user recorded that has not reached it (Oak Hall copy).
   */
  holds: readonly string[] = [],
  /**
   * The earlier version the user approved of each criterion whose standing approval Go gave since (`earlierUserApprovals`,
   * L-520, the client's Cedar Span, 9 Dec: the Timeline kept "you approved Step dates v1" apart from Go's routine
   * approval of v3, and the handoff folded both into one line).
   */
  earlierByUser: Readonly<Record<string, number>> = {}
): RecordStatus {
  const base = recordStatusOnly(stage, versions, project, declines, byUser, earlierByUser);
  const throughWords = through ? (through.version === base.current ? `approved through ${through.through}` : `v${through.version} approved through ${through.through}`) : '';
  // A record that asks no approval of its own is approved through the later one ("no approval asked" would deny it).
  const withThrough = (a: string) => (throughWords ? [a === 'no approval asked' ? '' : a, throughWords].filter(Boolean).join(' · ') : a);
  if (latest && base.current && latest > base.current) {
    const approval = withThrough(base.kind === 'approved' ? 'approved' : base.kind === 'none' ? '' : 'not approved');
    return { ...base, approval, line: [`v${base.current} (an earlier version; v${latest} is current)`, approval].filter(Boolean).join(' · ') };
  }
  // A permission to send only where the approval lets something out and the brief does not say nothing is sent;
  // the stage's own name and another party's approval are neither (L-450, the client's North Pier).
  const brief = [project.objective, project.constraints].filter(Boolean).join('\n');
  const mine = usersApprovals(stage, project.routine_decisions);
  const sends = !briefSendsNothing(brief) && mine.some((c) => isOutgoing(c.label, stage.label) && SENDING.test(c.label));
  let approval = base.approval;
  if (sends) approval = approval.replace(/\bpending approval\b/, 'permission to send pending').replace(/^approved$/, 'approved to send');
  // What the user's tick does not record: another party's own approval, which stays theirs to give.
  const party = mine.map((c) => outsideParty(c.label, brief)).find(Boolean);
  if (party && approval) approval = `${approval} · ${party}'s approval not recorded here`;
  // The wording approved by Go under the routine policy, said beside a permission still the user's.
  const routine = stage.exit_criteria.filter((c) => c.check === 'manual' && c.authority === 'delegable' && project.routine_decisions === 'handle');
  const head = versions.at(-1);
  const wordingByGo = sends && routine.length && head && routine.every((c) => project.manual_checks?.[c.id] && approvalStandsOn(versions, project.manual_check_versions?.[c.id], head));
  if (wordingByGo) approval = `wording approved by Go (routine) · ${approval}`;
  // An approval without a passing check of its version says so, wherever the record is read (L-461).
  const noted = mine.map((c) => checkNotes[c.id]).filter(Boolean);
  if (approval && noted.includes('unchecked')) approval = `${approval} · given without a check`;
  else if (approval && noted.includes('over_check')) approval = `${approval} · given over its check`;
  approval = withThrough(approval);
  if (stale) approval = `${approval ? `${approval} · ` : ''}Outdated: ${typeof stale === 'string' && stale.trim() ? stale.trim().replace(/\.$/, '') : 'something it used has changed'}`;
  if (upstream.length && base.current) approval = `${approval ? `${approval} · ` : ''}${listed(upstream)} still awaiting approval`;
  if (holds.length && base.current) approval = [approval, ...holds].filter(Boolean).join(' · ');
  const here = base.current ? `v${base.current} current` : 'not written yet';
  return {
    ...base, approval, line: [here, approval].filter(Boolean).join(' · '), ...(stale ? { stale: true } : {}),
    ...(upstream.length && base.current ? { upstream: [...upstream] } : {}), ...(holds.length && base.current ? { holds: [...holds] } : {}),
  };
}

/**
 * What holds a record from being used besides its own approval and the records before it (L-505), in the words its
 * status line says: each check whose accepted correction its text does not have yet, and a change the user recorded
 * with its impact shown first that names it and has not been taken up or left.
 */
export function recordHolds(
  stageId: string,
  corrections: Readonly<Record<string, readonly PendingCorrection[]>> | null | undefined,
  changeWaiting: { stageIds: readonly string[] } | null | undefined
): string[] {
  return [
    ...correctionWords(corrections?.[stageId] ?? []),
    ...(changeWaiting?.stageIds.includes(stageId) ? ['your recorded change has not reached it yet'] : []),
  ];
}

/** "A", "A and B", "A, B and C". */
function listed(items: readonly string[]): string {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/**
 * The earlier stages a record rests on whose required approval is not on their current version, as "Draft release
 * packet v3" (L-490, a client's Maple and Alder Park, 6 Dec: the record set's table said Final handoff "Ready" while
 * Receiving procedure v6 waited for approval, and Final release packet was approved over a Draft release packet v3
 * nobody had approved). Every earlier stage with a version counts, since a writer reads every earlier stage; a stage
 * skipped, and an approval the workflow leaves optional (`blocking` not true), do not.
 */
export function upstreamAwaiting(
  template: Pick<WorkflowTemplate, 'stages'>,
  stageId: string,
  bundles: Readonly<Record<string, { versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'content'>[] } | undefined>> | null | undefined,
  project: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions'>>,
  skipped: ReadonlySet<string> = new Set()
): UpstreamOpen[] {
  const at = template.stages.findIndex((s) => s.id === stageId);
  if (at <= 0) return [];
  const out: UpstreamOpen[] = [];
  for (const stage of template.stages.slice(0, at)) {
    if (skipped.has(stage.id)) continue;
    const versions = bundles?.[stage.id]?.versions ?? [];
    const head = versions.at(-1);
    if (!head) continue;
    const open = stage.exit_criteria.some((c) => c.check === 'manual' && c.blocking === true
      && !(project.manual_checks?.[c.id] && approvalStandsOn(versions, project.manual_check_versions?.[c.id], head)));
    if (open) out.push({ stage_id: stage.id, label: stage.label, version_number: head.version_number });
  }
  return out;
}

/** An earlier record still awaiting approval, as `approval_given.payload.upstream_open` records it (L-490). */
export interface UpstreamOpen {
  stage_id: string;
  label: string;
  version_number: number;
}

/** "Draft release packet v3", for each. */
export function upstreamWords(list: readonly UpstreamOpen[]): string[] {
  return list.map((u) => `${u.label} v${u.version_number}`);
}

/**
 * The criteria whose standing approval the user gave: the latest record of who approved each one, read from the
 * events, is the user's `approval_given` on the version the tick now stands on. Go's commits are
 * `criterion_committed` events, so a later commit by Go makes it Go's again.
 */
export function approvalsGivenByUser(
  events: readonly { type: string; actor?: string | null; payload?: unknown }[],
  versionsByCriterion: Readonly<Record<string, string>> | null | undefined
): Set<string> {
  const last = new Map<string, { user: boolean; version: unknown }>();
  for (const e of events) {
    const p = (e.payload ?? {}) as { criterion_id?: unknown; version_id?: unknown; evidence_version_id?: unknown };
    if (typeof p.criterion_id !== 'string') continue;
    if (e.type === 'approval_given') last.set(p.criterion_id, { user: e.actor === 'user', version: p.version_id });
    else if (e.type === 'criterion_committed') last.set(p.criterion_id, { user: false, version: p.evidence_version_id });
  }
  const out = new Set<string>();
  for (const [id, l] of last) if (l.user && l.version && versionsByCriterion?.[id] === l.version) out.add(id);
  return out;
}

/** An approval that lets the work go out, not only says the wording is right. */
const SENDING = /\b(?:send|sending|sent|release|publish|distribut\w*|issue|circulat\w*|go out)\b/i;

/** Whether a record is ready to use: approved where it asks for approval, and not awaiting a recheck. */
export function recordReady(status: RecordStatus): boolean {
  return !status.stale && !status.upstream?.length && !status.holds?.length && (status.kind === 'approved' || status.kind === 'none');
}

function recordStatusOnly(
  stage: Pick<StageDefinition, 'exit_criteria'>,
  versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'content' | 'source_operation'>[],
  project: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions' | 'routine_decisions' | 'facts'>>,
  declines: Readonly<Record<string, Decline>> = {},
  byUser: ReadonlySet<string> = new Set(),
  earlierByUser: Readonly<Record<string, number>> = {}
): RecordStatus {
  const head = versions.at(-1);
  const current = head?.version_number ?? 0;
  const criteria = usersApprovals(stage, project.routine_decisions);
  const approvals = criteria.map((c) => c.label);
  const here = current ? `v${current} current` : 'not written yet';
  const status = (kind: RecordStatusKind, approval: string, approvedOn: number | null = null): RecordStatus => ({
    kind, current, approvedOn, approvals, approval, line: [here, approval].filter(Boolean).join(' · '),
  });
  if (!criteria.length) {
    // An approval the user left to Go under "Handle them for me" is still an approval, given
    // by Go (28 Nov, hand pass: Legal's rail said "Your approval" while this said "no approval
    // asked"). It is said as Go's, never as the user's.
    const routine = stage.exit_criteria.filter((c) => c.check === 'manual');
    if (!routine.length || !current) return status('none', current ? 'no approval asked' : '');
    const byGo = routine.map((c) => versions.find((v) => v.id === project.manual_check_versions?.[c.id] && project.manual_checks?.[c.id]));
    if (byGo.every((v) => v && approvalStandsOn(versions, v.id, head))) {
      if (routine.every((c) => byUser.has(c.id))) return status('approved', 'approved by you');
      // Go's approval of this version and the user's of an earlier one, each said as itself (L-520).
      const goOn = byGo.map((v) => v!.version_number);
      const yours = routine.map((c) => earlierByUser[c.id]).filter((n): n is number => typeof n === 'number' && !goOn.includes(n));
      return yours.length
        ? status('approved', `approved by Go on v${Math.min(...goOn)} (routine) · you approved v${Math.max(...yours)}`)
        : status('approved', 'approved by Go (a routine approval left to it)');
    }
    const on = byGo.filter((v): v is NonNullable<typeof v> => Boolean(v)).map((v) => v.version_number);
    return on.length
      // Not "checked": the version's check is a separate record, which the same export can show passing (L-426).
      ? status('pending', `approved by Go on v${Math.min(...on)} (routine) · v${current} awaiting Go's re-approval`)
      : status('pending', 'routine approval left to Go, not given yet');
  }
  if (!head) return status('pending', 'pending approval');

  // Declined (28 Nov, Sean's Northline acceptance test; L-347): "v6 current · declined on v3
  // (Investment committee, 28 Nov) · approved on v1 (an earlier version)".
  const no = criteria.map((c) => declines[c.id]).find(Boolean);
  if (no) {
    const when = no.at ? new Date(no.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
    const who = [no.by, when].filter(Boolean).join(', ');
    const given = criteria.map((c) => versions.find((v) => v.id === project.manual_check_versions?.[c.id])?.version_number).filter((n): n is number => typeof n === 'number' && n !== no.versionNumber);
    const before = given.length ? ` · approved on v${Math.min(...given)} (an earlier version)` : '';
    return status('declined', `declined on v${no.versionNumber}${who ? ` (${who})` : ''}${before}`, given.length ? Math.min(...given) : null);
  }

  const chosen = chosenFor(project.facts);
  const onHead: boolean[] = [];
  // Given on another version with the head's exact text (29 Nov, Sean's Pine Bell: v3 approved, v4
  // the same text, and the reader and print said "v4 current · approved"; L-365). Named, by number.
  const sameText: number[] = [];
  // Given on a status-only version saved before L-364: the version it was written from is the one
  // the user approved, and a head that is that status version records the decision only.
  const statusOnly: number[] = [];
  const earlier: number[] = [];
  for (const c of criteria) {
    let on = versions.find((v) => v.id === project.manual_check_versions?.[c.id]);
    if (!on) continue;
    const ticked = Boolean(project.manual_checks?.[c.id]);
    if (on.source_operation === DECISION_STATUS) {
      const from = [...versions].reverse().find((v) => v.version_number < on!.version_number);
      if (ticked && on.id === head.id && from) {
        statusOnly.push(from.version_number);
        continue;
      }
      if (from) on = from;
    }
    // As the rail reads it: a decision made by choosing an option is not asked again for Go
    // writing that decision in.
    const later = versions.filter((v) => v.version_number > on!.version_number);
    if (ticked && on.id === head.id) onHead.push(true);
    else if (ticked && approvalStandsOn(versions, on.id, head)) sameText.push(on.version_number);
    else if (ticked && chosen.has(c.id) && later.every((v) => GO_ROUTINE_OPERATIONS.has(v.source_operation))) onHead.push(true);
    else earlier.push(on.version_number);
  }
  if (onHead.length === criteria.length) {
    return status('approved', 'approved');
  }
  if (!earlier.length && onHead.length + sameText.length + statusOnly.length === criteria.length) {
    if (statusOnly.length) {
      const first = Math.min(...statusOnly);
      return status('approved', `approved on v${first} · v${current} records the decision only`, first);
    }
    const first = Math.min(...sameText);
    return status('approved', `approved on v${first} · v${current} has the same text`, first);
  }
  if (earlier.length) {
    const first = Math.min(...earlier);
    return status('reapprove', `approved on v${first} (an earlier version) · v${current} pending approval`, first);
  }
  const part = onHead.length ? ` (${onHead.length} of ${criteria.length} approvals given)` : '';
  return status('pending', `pending approval${part}`);
}

/**
 * For each criterion whose standing approval is Go's, the latest earlier version the user approved themselves (L-520).
 * Read from `approval_given` events by the user, by version id, numbered from the stage's versions.
 */
export function earlierUserApprovals(
  events: readonly { type: string; actor?: string | null; payload?: unknown }[],
  versions: readonly Pick<ArtifactVersion, 'id' | 'version_number'>[],
  byUser: ReadonlySet<string>
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of events) {
    if (e.type !== 'approval_given' || e.actor !== 'user') continue;
    const p = (e.payload ?? {}) as { criterion_id?: unknown; version_id?: unknown };
    if (typeof p.criterion_id !== 'string' || byUser.has(p.criterion_id)) continue;
    const n = versions.find((v) => v.id === p.version_id)?.version_number;
    if (n) out[p.criterion_id] = n;
  }
  return out;
}
