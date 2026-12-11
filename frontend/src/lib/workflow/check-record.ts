/**
 * The record a check's decision rests on (L-505). Pure.
 *
 * The client's Silver Alder, 11 Dec: Outreach Variant A v4–v6 kept an approval history ("v1's wording was approved on
 * 10 Dec at 12:26 UTC… v3's wording, approved at 12:42 UTC, quoted $260,000–$300,000"). Each stage check called it
 * unsupported: "No supplied fact gives that time", "no saved text of v3 is shown", "No accepted fact gives the date of
 * the v1 approval or v1's text". The log held both approvals (by the user, at 12:26 and 12:42) and every version; the
 * check was sent the current text of the stages and one approval per criterion. The same day, Copper Lantern Replay:
 * the claim check read a fact Go recorded about Fact-check v2 as a requirement on Fact-check v3.
 *
 * Every check of a stage is now sent the same record: the stage's saved versions with when each was saved and how,
 * every approval and decline on record with who gave it, on which version and when, and the text of the earlier
 * versions the work cites. A fact that names a stage says which version it was said of.
 */
import type { ProjectFact } from '@/types/project';
import { referencedVersions } from '@/lib/agent/version-history';
import type { StageArtifactBundle } from './digest';
import { operationLabel } from './labels';
import type { WorkflowEvent, WorkflowTemplate } from './types';

/** Versions listed for the stage checked, newest kept. */
const VERSIONS_LISTED = 40;
/** Approvals and declines listed, newest kept. */
const DECISIONS_LISTED = 60;

/** "10 Dec 2026 12:26 UTC". */
export function whenUtc(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return 'at an unrecorded time';
  const month = d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${month} ${d.getUTCFullYear()} ${hh}:${mm} UTC`;
}

type Versions = readonly { id: string; version_number: number; created_at?: string | null; source_operation?: string | null; content?: string | null }[];

function versionNumberOf(versions: Versions | undefined, id: unknown, fallback: unknown): number | null {
  if (typeof fallback === 'number' && fallback > 0) return fallback;
  return versions?.find((v) => v.id === id)?.version_number ?? null;
}

/** Who acted, as the record says it: a reviewer's answer by link is recorded as the user's, with `via: 'review'`. */
function who(e: Pick<WorkflowEvent, 'actor'>, payload: Record<string, unknown>): string {
  if (payload.via === 'review') return 'by the reviewer';
  return e.actor === 'user' ? 'by you' : 'by Go';
}

/** Every approval and decline on record, oldest first, one line each. */
export function decisionsOnRecord(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle | undefined>,
  events: readonly WorkflowEvent[]
): string[] {
  const label = (id: string | null | undefined) => {
    const s = template.stages.find((x) => x.id === id);
    return s ? s.short_label || s.label : id ?? 'a stage';
  };
  const lines: string[] = [];
  const criterionLabel = (stageId: string, id: unknown) =>
    template.stages.find((x) => x.id === stageId)?.exit_criteria?.find((c) => c.id === id)?.label;
  for (const e of events) {
    // Go's routine approvals are `criterion_committed` under the routine policy, on the version it checked.
    const routine = e.type === 'criterion_committed' && e.actor === 'system';
    if (e.type !== 'approval_given' && e.type !== 'approval_declined' && !routine) continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const n = versionNumberOf(bundles[e.stage_id ?? '']?.versions, p.version_id ?? p.evidence_version_id, p.version_number);
    const named = typeof p.label === 'string' && p.label.trim() ? p.label.trim() : criterionLabel(e.stage_id, p.criterion_id);
    const what = named ? ` — "${named}"` : '';
    const verb = e.type === 'approval_declined' ? 'declined' : routine ? 'approved as a routine approval' : 'approved';
    const undone = p.undoes ? ' (taking back an earlier one)' : '';
    lines.push(`- ${label(e.stage_id)}${n ? ` v${n}` : ''}: ${verb} ${who(e, p)} on ${whenUtc(e.created_at)}${what}${undone}`);
  }
  return lines.slice(-DECISIONS_LISTED);
}

/** The stage's saved versions, oldest first: number, when, and how each was made. */
export function versionsOnRecord(label: string, versions: Versions): string {
  const listed = versions.slice(-VERSIONS_LISTED);
  const lines = listed.map((v) => `- v${v.version_number}: saved ${whenUtc(v.created_at)}, ${operationLabel(v.source_operation).toLowerCase()}`);
  return `${label}'s saved versions (${versions.length}, oldest first${versions.length > listed.length ? `; the latest ${listed.length} shown` : ''}):\n${lines.join('\n')}`;
}

/** "v3", "v1 and v3": the versions of its own stage a text names without the stage's name. */
function ownVersionsCited(text: string, head: number): number[] {
  const out = new Set<number>();
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.-])v(\d{1,3})\b/giu)) {
    const n = Number(m[1]);
    if (n >= 1 && n < head) out.add(n);
  }
  return [...out];
}

/**
 * What a check of `stageId`'s text is sent besides the text: its versions, the approvals and declines on record, and
 * the earlier versions the text cites (of its own stage by number alone, or of any stage by name and number).
 */
export function checkRecord(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle | undefined>,
  events: readonly WorkflowEvent[],
  stageId: string,
  content: string,
  /** Also the current versions it cites, for a check sent no digest of the stages (the claim check). */
  opts: { heads?: boolean } = {}
): string[] {
  const stage = template.stages.find((s) => s.id === stageId);
  if (!stage) return [];
  const label = stage.short_label || stage.label;
  const versions = bundles[stageId]?.versions ?? [];
  const head = versions.at(-1)?.version_number ?? 0;
  const out: string[] = [];
  if (versions.length) out.push(versionsOnRecord(label, versions));
  const decisions = decisionsOnRecord(template, bundles, events);
  if (decisions.length) out.push(`Approvals and declines on record (oldest first):\n${decisions.join('\n')}`);
  // Its own earlier versions named by number alone ("v3's wording, approved at 12:42"), as "<label> vN".
  const own = ownVersionsCited(content, head).map((n) => `${label} v${n}`).join('\n');
  const cited = referencedVersions(template, bundles as Record<string, StageArtifactBundle>, content, own, opts);
  if (cited.length) out.push(`${opts.heads ? 'The versions this text cites' : 'The earlier versions this text cites'}, as saved:\n\n${cited.join('\n\n')}`);
  return out;
}

/**
 * Which version of each stage a fact was said of, when that stage has moved on since (L-505, Copper Lantern Replay: a
 * fact Go recorded about Fact-check before v3 was read as a requirement on v3). Empty when it names no stage, or none
 * has a later version than it had then.
 */
export function factSaidOf(
  fact: Pick<ProjectFact, 'statement' | 'created_at'>,
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle | undefined>
): string {
  if (!fact.created_at) return '';
  const at = Date.parse(fact.created_at);
  if (Number.isNaN(at)) return '';
  const text = fact.statement.toLowerCase();
  const notes: string[] = [];
  for (const s of template.stages) {
    const names = [s.label, s.short_label].filter((x): x is string => !!x && x.length >= 4).map((x) => x.toLowerCase());
    if (!names.some((n) => text.includes(n))) continue;
    const versions = bundles[s.id]?.versions ?? [];
    const then = versions.filter((v) => v.created_at && Date.parse(v.created_at) <= at).at(-1)?.version_number;
    const now = versions.at(-1)?.version_number;
    if (!then || !now || now <= then) continue;
    const name = s.short_label || s.label;
    notes.push(`said of ${name} v${then}; ${name} is now v${now}`);
  }
  return notes.length ? ` (recorded ${whenUtc(fact.created_at)}, ${notes.join('; ')})` : '';
}

/** The bundles with `version` as its stage's latest, when the page's copy does not hold it yet (L-475). */
export function withHead<B extends { versions: readonly { id: string; version_number: number }[] }>(
  bundles: Record<string, B | undefined>,
  stageId: string,
  version: B['versions'][number] | undefined
): Record<string, B | undefined> {
  const b = bundles[stageId];
  if (!version || !b || b.versions.some((v) => v.id === version.id)) return bundles;
  return { ...bundles, [stageId]: { ...b, versions: [...b.versions.filter((v) => v.version_number < version.version_number), version] } };
}

/** What `writtenClaimFindings` is sent of the record for `stageId`'s text (L-505). */
export function claimRecord(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle | undefined>,
  events: readonly WorkflowEvent[],
  stageId: string,
  content: string
): { history: string[]; saidOf: (fact: Pick<ProjectFact, 'statement' | 'created_at'>) => string } {
  return { history: checkRecord(template, bundles, events, stageId, content, { heads: true }), saidOf: (f) => factSaidOf(f, template, bundles) };
}
