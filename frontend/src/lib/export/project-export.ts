/**
 * FR-20: getting the work back out.
 *
 * There was already an export in this codebase — `api.exportSession()` calling
 * `export_session_json()` — and it is not reusable. It serialises the retired
 * `Session` shape (a `PMInput` and an array of `Iteration`s) and knows nothing
 * about projects, artifacts, versions, stages, workflow events or evaluations.
 * Pointing it at a Book project would produce a file describing a data model
 * that project has never been stored in.
 *
 * So: two formats, deliberately, because they answer two different questions.
 *
 * **Markdown** is the thing a user actually wants out — the artifact, readable,
 * pasteable into the document it was always going to become. It is the
 * "at least one text-based export format" FR-20 requires.
 *
 * **JSON** is the whole record: project, stages, every version with its
 * provenance, every evaluation, and the workflow event log. That is FR-01's
 * durability claim made inspectable — a user (or an auditor) can open the file
 * and see that the skipped stage, its reason, and the score attached to v3 are
 * all really there, rather than taking the interface's word for it.
 *
 * Both are pure functions over data already in memory. No API call, no second
 * source of truth, and nothing that can fail halfway and leave a partial file.
 */

import { keptOriginal } from '@/lib/workflow/reviewer-hold';
import { approvedThrough } from '@/lib/workflow/approval-covers';
import { declinedNow } from '@/lib/workflow/declines';
import { parseAssessment, sortByVerdict } from '@/lib/workflow/assess';
import { isCutSection } from '@/lib/jobs/continuation';
import { chosenLongFormVersion, deliverableDocument } from '@/lib/workflow/deliverable';
import { recordStages } from '@/lib/workflow/record-set';
import { approvalsGivenByUser, earlierUserApprovals, recordHolds, recordReady, recordStatus, upstreamAwaiting, upstreamWords, type RecordStatus } from '@/lib/workflow/record-status';
import { pendingCorrections, type PendingCorrection } from '@/lib/workflow/pending-corrections';
import { proposedChange } from '@/lib/workflow/offered-change';
import { approvalCheckNotes, resolvedApprovalChecks } from '@/lib/workflow/approval-check';
import { standingApprovals, withRecordedDecision, type StandingApproval } from '@/lib/workflow/decision-status';
import { versionHref, withVersionLinks } from '@/lib/workflow/version-refs';
import { missingApprovalFlags, recordFlags } from '@/lib/workflow/record-flags';
import { factValues } from '@/lib/workflow/fact-values';
import { replacedClause } from '@/lib/workflow/facts';
import { decisionsPending, routineAwaiting, type PendingDecision } from '@/lib/workflow/pending-decisions';
import { formatManuscript } from '@/lib/workflow/digest';
import { isProposed, parseItems, positiveVerdict, primaryArtifactKind, replacedByLaterRows, rendererHoldsItems, statusOption, itemSchemaFor } from '@/lib/workflow/stage-artifact';
import { STAMP_NOTE, stampFor } from '@/lib/workflow/version-stamp';
import { forReader } from '@/lib/workflow/reader-text';
import { sourcesSection, withoutSourcesList } from '@/lib/workflow/sources';
import { asksForChangeLog, asksForReviewNote } from '@/lib/workflow/requested-parts';
import type { StageDefinition, WorkflowEvent, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import type { Artifact, ArtifactVersion, Evaluation, Project } from '@/types/project';

export interface ExportBundle {
  project: Project;
  template: WorkflowTemplate;
  state: WorkflowState;
  events: WorkflowEvent[];
  /** Every stage's artifact and version history, keyed by stage id. */
  /** `latest_version`: the stage's current version when `versions` ends at an earlier one chosen on the page (L-382). */
  stages: Record<string, { artifact: Artifact | null; versions: ArtifactVersion[]; latest_version?: number }>;
  /** Stored evaluations, keyed by the version they scored. */
  evaluations: Record<string, Evaluation>;
  /** Every saved check of the project, newest first, where the full record loaded them (L-519). */
  allEvaluations?: Evaluation[];
  /** The app's address ("https://…"): version links are full addresses a copy or a file opens from (L-449). */
  origin?: string;
  /** What each version read of the earlier stages, by version id (`readVersionsOf`, L-493); loaded where it is needed. */
  reads?: Readonly<Record<string, readonly { stage: string; number: number }[]>>;
}

/**
 * The stages in the order the project runs them, and the ones added since setup with when and why:
 * "Inventory → Draft labels → Lender clearance → Final handoff (Lender clearance added 1 Dec, at your
 * request)".
 */
export function stageSequence(template: Pick<WorkflowTemplate, 'stages'>, events: readonly Pick<WorkflowEvent, 'type' | 'stage_id' | 'created_at'>[]): string {
  const order = template.stages.map((s) => s.label).join(' → ');
  const added = template.stages.filter((s) => s.added).map((s) => {
    const at = events.find((e) => e.type === 'stage_added' && e.stage_id === s.id)?.created_at;
    const when = at ? new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
    return `${s.label} added${when ? ` ${when}` : ''}${s.asked ? ', at your request' : ''}`;
  });
  return added.length ? `${order} (${added.join('; ')})` : order;
}

/** `Objective — a field guide.md`, minus everything a filesystem dislikes. */
export function exportFilename(project: Project, extension: 'md' | 'json'): string {
  const stem =
    (project.title || 'untitled project')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'project';
  const day = new Date().toISOString().slice(0, 10);
  return `${stem}-${day}.${extension}`;
}

function head(version: ArtifactVersion[] | undefined): ArtifactVersion | undefined {
  return version?.at(-1);
}

function stageStatus(state: WorkflowState, stage: StageDefinition): string {
  return state.stages[stage.id]?.status ?? 'not_started';
}

/**
 * The chapters a long-form stage holds, as one document — the live text in
 * `artifacts.long_form`, not a version. Until 2026-09-28 the export printed
 * the head *version* for every stage, and a long-form stage had none, so a
 * finished Book exported as "_Started, but nothing was written._" under
 * Drafting (Sean, 28 Sep, item 15: "I do not yet understand exactly what it
 * exports or whether it gives me the assembled manuscript").
 */
function manuscriptOf(bundle: ExportBundle, stage: StageDefinition): string {
  if (stage.renderer !== 'long_form') return '';
  const own = bundle.stages[stage.id]?.artifact;
  // Revision and Editing work on Drafting's manuscript; only the stage that
  // holds the text prints it, so the document has the book once.
  if (!own?.long_form?.outline?.length) return '';
  // An earlier version chosen on the page prints in place of the live chapters (L-477).
  const chosen = chosenLongFormVersion(bundle.template, bundle.stages);
  if (chosen) return chosen.version.content.trim();
  return formatManuscript(own.long_form.outline, Number.POSITIVE_INFINITY);
}

/** The status a closing review gives an issue that stays open and goes out with the work. */
const CARRIED = 'deferred';
export const CARRIED_HEADING = 'Open issues carried forward';

/**
 * The open issues the user carried forward on the closing review (Sean, 3 Oct:
 * "what does Carry forward actually do?"). Read from the head version of the
 * stage whose artifact is the final evaluation — by kind, never by workflow —
 * and only rows the user decided: a proposal they have not confirmed is not
 * their decision yet.
 */
export function carriedForward(bundle: Pick<ExportBundle, 'template' | 'stages'>): { item: string; reason: string }[] {
  const stage = bundle.template.stages.find((s) => primaryArtifactKind(s) === 'final_evaluation');
  if (!stage) return [];
  const schema = itemSchemaFor(stage);
  if (!statusOption(schema, CARRIED)) return [];
  const rows = parseItems(head(bundle.stages[stage.id]?.versions)?.content) ?? [];
  // Nor one a later row of the same table replaced or closed, by its id (8 Dec).
  const replaced = replacedByLaterRows(rows);
  return rows
    .filter((r) => r.status === CARRIED && !isProposed(r) && (r.item ?? '').trim() && !replaced.has(r.id))
    // Not a row the user's answer settled or a later fact replaced, nor one that reports a fix now in the text
    // (L-479, the client's Amber Compass: the handoff listed the cut the user had decided as still open).
    .filter((r) => !r.settled_by?.trim() && !r.superseded_by?.trim() && !positiveVerdict(r))
    .map((r) => ({ item: (r.item ?? '').trim(), reason: (r.reason ?? '').trim() }));
}

/** Whether any stage is shown at an earlier version than it holds (L-382): the page's choice. */
function showsAnEarlierVersion(bundle: Pick<ExportBundle, 'stages'>): boolean {
  return Object.values(bundle.stages).some((own) => own?.latest_version !== undefined && own.versions.at(-1)?.version_number !== own.latest_version);
}

/**
 * The carried-forward issues as a closing section of the document. Never under an earlier version chosen
 * on the page: today's open issues are not that version's (L-477).
 */
function carriedSection(bundle: ExportBundle): string {
  if (showsAnEarlierVersion(bundle)) return '';
  const open = carriedForward(bundle);
  if (!open.length) return '';
  return `\n## ${CARRIED_HEADING}\n\n${open.map((o) => `- ${o.item}${o.reason ? ` — ${o.reason}` : ''}`).join('\n')}\n`;
}

/**
 * A stage that holds rows (a list, a check's findings) as a table to read, not the JSON it is stored
 * as (3 Dec production pass: Oak Hall's Inventory printed as `{ "kind": "stage_items", …` in the
 * handoff and Word; a client's Check dates findings did the same in Markdown). Each field the rows
 * use is a column, and a row's decision is its last. Null for a stage that holds no rows.
 */
export function rowsAsMarkdown(stage: StageDefinition, content: string | null | undefined): string | null {
  if (!rendererHoldsItems(stage.renderer) || stage.renderer === 'assess' || stage.renderer === 'outreach') return null;
  const items = parseItems(content);
  if (!items?.length) return null;
  const schema = itemSchemaFor(stage);
  const has = (key: string) => items.some((it) => typeof it[key] === 'string' && String(it[key]).trim());
  const known = schema.fields.filter((f) => has(f.key));
  const fields = known.length ? known : [...new Set(items.flatMap((it) => Object.keys(it)))].filter((k) => !['id', 'status', 'reason', 'status_source', 'status_history', 'settled_by', 'settled_source', 'settled_ref'].includes(k) && has(k)).map((key) => ({ key, label: key }));
  const decided = items.some((it) => it.status);
  const cell = (v: unknown) => String(v ?? '').replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').trim();
  const decision = (it: (typeof items)[number]) => {
    if (!it.status) return '';
    // A status the table does not name is said in words, not as its stored key ("candidate source").
    const label = statusOption(schema, it.status)?.label ?? String(it.status).replace(/_/g, ' ');
    // A row closed since, by the user's answer or by a later version, says so (8 Dec hand pass, a test story: Continuity
    // check i3 and Critique i3, settled by one answer, printed "Defer — …" and nothing more, as if still open).
    const closed = it.settled_by?.trim()
      ? ` · Settled by your answer: "${it.settled_by.trim().replace(/[.\s]+$/, '')}"`
      : it.superseded_by?.trim() ? ` · Superseded by: ${it.superseded_by.trim()}` : '';
    return `${isProposed(it) ? `Proposed: ${label}` : label}${it.reason ? ` — ${String(it.reason).trim()}` : ''}${closed}`;
  };
  return [
    `| ${['#', ...fields.map((f) => f.label || f.key), ...(decided ? ['Decision'] : [])].map(cell).join(' | ')} |`,
    `|${['---', ...fields.map(() => '---'), ...(decided ? ['---'] : [])].join('|')}|`,
    ...items.map((it, i) => `| ${[it.id ? String(it.id) : String(i + 1), ...fields.map((f) => it[f.key]), ...(decided ? [decision(it)] : [])].map(cell).join(' | ')} |`),
  ].join('\n');
}

/**
 * An assessment as a table to read, not the JSON it is stored as (15 Nov, Sean: "summarize, and export the
 * full list"). Best first, everyone in it. Null for any other stage, or one with no scale yet.
 */
export function assessmentAsMarkdown(stage: Pick<StageDefinition, 'renderer'>, content: string | null | undefined): string | null {
  const assessed = stage.renderer === 'assess' && content ? parseAssessment(content) : null;
  if (!assessed?.scale) return null;
  const cell = (v: unknown) => String(v ?? '').replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').trim();
  return [
    `${assessed.items.length} assessed.`,
    '',
    '| Assessed | Verdict | Why | Gaps |',
    '|---|---|---|---|',
    ...sortByVerdict(assessed.scale, assessed.items).map((i) => `| ${cell(i.subject)} | ${cell(i.verdict)} | ${cell(i.rationale)} | ${cell(i.gaps)} |`),
  ].join('\n');
}

/** A saved text for its reader: no notes about the revision (28 Oct) unless asked for; a list stage's JSON as stored. */
function readerBody(project: Project, raw: string): string {
  return /^\s*[{[]/.test(raw) ? raw : withoutSourcesList(forReader(raw, asksForChangeLog(project), asksForReviewNote(project)));
}

/**
 * A record's headings moved under its own heading in the packet: its top level becomes
 * `top` (`###` under the record's `##`), so the set reads as one document with one title.
 */
export function nestHeadings(text: string, top = 3): string {
  const lines = text.split('\n');
  let fenced = false;
  const levels: number[] = [];
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const m = !fenced && /^(#{1,6})\s/.exec(line);
    if (m) levels.push(m[1].length);
  }
  if (!levels.length) return text;
  const shift = top - Math.min(...levels);
  if (shift <= 0) return text;
  fenced = false;
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      const m = !fenced && /^(#{1,6})(\s.*)$/.exec(line);
      return m ? `${'#'.repeat(Math.min(6, m[1].length + shift))}${m[2]}` : line;
    })
    .join('\n');
}

/** The approvals the user gave themselves, read from the bundle's events: a record says whose approval it is. */
function byUserIn(bundle: { events?: ExportBundle['events']; project?: ExportBundle['project'] }) {
  return approvalsGivenByUser(bundle.events ?? [], bundle.project?.manual_check_versions);
}

/** The user's approvals that stand without a passing check of their version (L-461), read from the bundle. */

/** A later stage's standing approval that approves a version of this record (L-480). */
function throughIn(bundle: Pick<ExportBundle, 'project' | 'template'> & { events?: ExportBundle['events'] }, stageId: string) {
  return approvedThrough(bundle.events ?? [], bundle.template.stages, stageId, bundle.project.manual_checks, bundle.project.manual_check_versions);
}

function checkNotesIn(bundle: Pick<ExportBundle, 'template' | 'stages'> & Partial<Pick<ExportBundle, 'events' | 'evaluations' | 'project'>>) {
  const versions = Object.fromEntries(Object.entries(bundle.stages ?? {}).map(([id, s]) => [id, (s?.versions ?? []) as { id: string; source_operation?: string | null }[]]));
  return approvalCheckNotes(bundle.template.stages, bundle.events ?? [], bundle.evaluations ?? {}, bundle.project?.manual_check_versions, bundle.project?.manual_checks, versions);
}

/** The earlier versions the user approved where Go's approval stands now, for the status line (L-520). */
function earlierIn(bundle: { stages: ExportBundle['stages']; events?: ExportBundle['events']; project?: ExportBundle['project'] }, stageId: string) {
  return earlierUserApprovals(bundle.events ?? [], bundle.stages[stageId]?.versions ?? [], byUserIn(bundle));
}

/** The declines that stand, read from the bundle's events (L-347). */
function declinesIn(bundle: { stages: ExportBundle['stages']; events?: ExportBundle['events']; project?: ExportBundle['project'] }) {
  return declinedNow(bundle.events ?? [], bundle.stages as unknown as Parameters<typeof declinedNow>[1], bundle.project);
}

/** The reserved decisions not on record for their stage's current text, declines included (L-346/L-347). */
function pendingIn(bundle: Pick<ExportBundle, 'project' | 'template' | 'stages'> & Partial<Pick<ExportBundle, 'events'>>) {
  return decisionsPending(bundle.project, bundle.template, bundle.stages as unknown as Parameters<typeof decisionsPending>[2], declinesIn(bundle));
}

/**
 * What still waits on other stages, for the handoff's line: reserved approvals, then routine ones not on their head
 * (L-467). Only required approvals, on stages not skipped (L-492, a client's Birch Hall: "I accept this output as
 * finished", which the workflow leaves optional, was listed as awaited, inside a deliverable of exactly one line).
 */
function awaitingIn(bundle: Pick<ExportBundle, 'project' | 'template' | 'stages'> & Partial<Pick<ExportBundle, 'events' | 'state'>>, pending: ReturnType<typeof pendingIn>) {
  const required = new Set(bundle.template.stages
    .filter((s) => bundle.state?.stages?.[s.id]?.status !== 'skipped')
    .flatMap((s) => s.exit_criteria.filter((c) => c.check === 'manual' && c.blocking === true).map((c) => `${s.label}\u0000${c.label.slice(0, 400)}`)));
  return [...pending, ...routineAwaiting(bundle.project, bundle.template, bundle.stages as unknown as Parameters<typeof routineAwaiting>[2])]
    .filter((p) => required.has(`${p.stage}\u0000${p.approval}`));
}

/**
 * The approvals still awaited on stages the delivered document does not print, as one sentence for the interface
 * and the full record, never inside the document itself (L-492, a client's Birch Hall: the deliverable had to be
 * exactly one line, and every export printed the line above it). Empty when nothing waits.
 */
export function awaitingElsewhere(bundle: ExportBundle): string {
  const records = recordStages(bundle.template, bundle.project);
  const doc = records ? null : deliverableDocument(bundle.template, bundle.stages as Parameters<typeof deliverableDocument>[1]);
  const printed = new Set(records ? records.map((r) => r.label) : doc ? [doc.stage.label] : []);
  return pendingElsewhereLine(awaitingIn(bundle, pendingIn(bundle)), printed).replace(/\*\*/g, '');
}

/**
 * The records the delivered version was made from, by the version it read: "Source: Draft manuscript v4" (L-493, a
 * client's Ticket Stamp: the fact-check quoted the draft, and the handoff and print never said which version). The
 * first stage (the setup) and a review are not sources: Birch Hall's one-line output read both and prints no line.
 * "(now v5)" when the record has moved on since. Empty when nothing is known or nothing qualifies.
 */
export function sourceLine(bundle: Pick<ExportBundle, 'template' | 'stages' | 'reads'> & Partial<Pick<ExportBundle, 'project' | 'origin'>>, stageId: string, versionId: string | undefined): string {
  const read = versionId ? bundle.reads?.[versionId] : undefined;
  if (!read?.length) return '';
  const first = bundle.template.stages[0]?.id;
  const latest = new Map<string, number>();
  for (const r of read) if (r.stage !== stageId) latest.set(r.stage, Math.max(latest.get(r.stage) ?? 0, r.number));
  const named = bundle.template.stages
    .filter((s) => latest.has(s.id) && s.id !== first && s.renderer !== 'review')
    .map((s) => {
      const n = latest.get(s.id)!;
      const now = bundle.stages[s.id]?.latest_version ?? bundle.stages[s.id]?.versions.at(-1)?.version_number;
      // Each a link to the exact version read, where the project is known (L-520).
      const label = bundle.project?.id ? `[${s.label} v${n}](${versionHref(bundle.project.id, s.id, n, bundle.origin)})` : `${s.label} v${n}`;
      return `${label}${now && now > n ? ` (now v${now})` : ''}`;
    });
  return named.length ? `Source: ${named.join(', ')}` : '';
}

/**
 * When the objective was last judged on an earlier version of the delivered work than the one shown: "Objective last
 * checked on Final release packet v4; v7 not checked yet" (L-492, a client's Alder Park: the packet was handed over at
 * v7 with the objective last judged on v4, and nothing said so). Empty when it was judged on this version, or never.
 */
export function objectiveCheckNote(bundle: Pick<ExportBundle, 'template' | 'stages' | 'events'>): string {
  const doc = deliverableDocument(bundle.template, bundle.stages as Parameters<typeof deliverableDocument>[1]);
  const shown = doc?.version;
  if (!doc || !shown) return '';
  const last = [...(bundle.events ?? [])].reverse().find((e) => e.type === 'objective_assessed');
  const basis = (last?.payload as { basis?: { version_id?: string; version_number?: number; stage_label?: string; stage_id?: string } } | undefined)?.basis;
  if (!basis?.version_id || basis.version_id === shown.id) return '';
  const at = basis.stage_label && basis.version_number ? `${basis.stage_label} v${basis.version_number}` : 'an earlier version';
  const sameStage = !basis.stage_id || basis.stage_id === doc.stage.id;
  return `Objective last checked on ${at}; ${sameStage ? '' : `${doc.stage.label} `}v${shown.version_number} not checked yet.`;
}

/** A record's flags as lines under its status (L-361): what it says of a decision the record does not hold. */
function flagLines(text: string, pending: ReturnType<typeof pendingIn>, project: Pick<Project, 'objective' | 'constraints'>, standing: readonly StandingApproval[] = []): string[] {
  const brief = [project.objective, project.constraints].filter(Boolean).join('\n');
  return [...recordFlags(text, pending, brief), ...missingApprovalFlags(text, standing)].flatMap((f) => [`**${f.slice(0, 5)}**${f.slice(5)}`, '']);
}

/** The records whose approval stands on their current version, for `missingApprovalFlags` (L-518). */
function standingIn(bundle: Pick<ExportBundle, 'project' | 'template' | 'stages'>): StandingApproval[] {
  return standingApprovals(bundle.template, bundle.stages, bundle.project);
}

/**
 * The approvals still waiting on stages the document does not print, as one line under its status (L-448, the
 * client's Bay Fern: Final draft review v2 approved while Count v3 waited for its confirmation, and the
 * handoff said nothing of it). Only stages with a version; a decline is said as one. Empty when nothing waits.
 */
export function pendingElsewhereLine(pending: readonly PendingDecision[], printed: ReadonlySet<string>): string {
  const items = pending.filter((p) => p.current > 0 && !printed.has(p.stage)).map((p) => {
    const quote = p.approval.trim().replace(/\s+/g, ' ');
    if (p.declined_on) return `${p.stage} v${p.declined_on} declined${p.declined_by ? ` by ${p.declined_by}` : ''}`;
    // A routine approval Go gives is said as not yet given, never as the user's (L-467).
    const whose = p.routine === 'go' ? 'routine approval not yet given' : p.approver ? `${p.approver}'s approval` : 'your approval';
    return `${p.stage} v${p.current}, ${whose}${quote ? ` ("${quote.length > 160 ? `${quote.slice(0, 157)}…` : quote}")` : ''}`;
  });
  return items.length ? `**Still awaiting on other stages:** ${items.join('; ')}.` : '';
}

/** The shown text with its "… decision pending." read as the decision on record, when made on it (L-364). */
function decidedText(bundle: Pick<ExportBundle, 'project' | 'stages'> & Partial<Pick<ExportBundle, 'events' | 'template'>>, stage: StageDefinition, shown: ArtifactVersion | null | undefined, content: string): string {
  return withRecordedDecision(content, { stage, versions: bundle.stages[stage.id]?.versions ?? [], shown, project: bundle.project, declines: declinesIn(bundle), template: bundle.template, stages: bundle.stages });
}

/** The text with each other record's "vN" a link to that saved version, and "(now vM)" when newer (L-381). */
function linkedText(bundle: Pick<ExportBundle, 'project' | 'template' | 'stages' | 'origin'>, stageId: string, text: string): string {
  const current = Object.fromEntries(bundle.template.stages.flatMap((s) => {
    const n = bundle.stages[s.id]?.versions.at(-1)?.version_number;
    return n ? [[s.id, n]] : [];
  }));
  return withVersionLinks(text, { projectId: bundle.project.id, template: bundle.template, current, ownStageId: stageId, origin: bundle.origin });
}

/** The earlier records a stage rests on still awaiting approval (L-490); skipped stages are left out. */
function upstreamIn(bundle: Pick<ExportBundle, 'project' | 'template' | 'stages'> & Partial<Pick<ExportBundle, 'state'>>, stageId: string): string[] {
  const skipped = new Set(Object.entries(bundle.state?.stages ?? {}).filter(([, st]) => st?.status === 'skipped').map(([id]) => id));
  return upstreamWords(upstreamAwaiting(bundle.template, stageId, bundle.stages, bundle.project, skipped));
}

/** What else holds a stage's record from being used (L-505): an accepted correction not applied, a change not taken up. */
function holdsIn(bundle: Pick<ExportBundle, 'template' | 'stages'> & Partial<Pick<ExportBundle, 'events' | 'state' | 'project'>>, stageId: string): string[] {
  const skipped = new Set(Object.entries(bundle.state?.stages ?? {}).filter(([, st]) => st?.status === 'skipped').map(([id]) => id));
  const kept = bundle.project
    ? keptOriginal({ brief: [bundle.project.objective, bundle.project.constraints], template: bundle.template, versions: (id) => bundle.stages[id]?.versions ?? [], facts: bundle.project.facts ?? [] })
    : new Set<string>();
  const corrections: Record<string, PendingCorrection[]> = {};
  for (const c of pendingCorrections(bundle.template, bundle.stages, skipped, kept)) (corrections[c.stageId] ??= []).push(c);
  const offered = bundle.events?.length ? proposedChange(bundle.events) : null;
  return recordHolds(stageId, corrections, offered ? { stageIds: offered.affected.map((a) => a.stage_id) } : null);
}

/** The stage waits for a recheck in the state the bundle carries (L-378): the reason it was reopened, or false. */
function isStaleIn(bundle: Partial<Pick<ExportBundle, 'state'>>, stageId: string): string | false {
  const st = bundle.state?.stages?.[stageId];
  return st?.status === 'stale' ? st.stale?.reason?.trim() || 'something it used has changed' : false;
}

/** Each record's saved approval status, by stage id: what the packet prints under every record (L-355). */
export function recordStatuses(bundle: Pick<ExportBundle, 'project' | 'template' | 'stages'> & Partial<Pick<ExportBundle, 'events' | 'state'>>): Record<string, RecordStatus> {
  const out: Record<string, RecordStatus> = {};
  const declines = declinesIn(bundle);
  for (const stage of bundle.template.stages) out[stage.id] = recordStatus(stage, bundle.stages[stage.id]?.versions ?? [], bundle.project, declines, isStaleIn(bundle, stage.id), bundle.stages[stage.id]?.latest_version, byUserIn(bundle), checkNotesIn(bundle), throughIn(bundle, stage.id), upstreamIn(bundle, stage.id), holdsIn(bundle, stage.id), earlierIn(bundle, stage.id));
  return out;
}

/** A record's Ready column: ready, outdated, an earlier record still awaiting approval (L-490), or its own approval. */
export function readyWords(st: RecordStatus): string {
  if (recordReady(st)) return 'Ready';
  if (st.stale) return 'Not yet: outdated';
  if (st.upstream?.length && (st.kind === 'approved' || st.kind === 'none')) return `Not yet: ${st.upstream.join(', ')} awaiting approval`;
  if (st.holds?.length && (st.kind === 'approved' || st.kind === 'none')) return `Not yet: ${st.holds.join('; ')}`;
  return 'Not yet: awaiting approval';
}

/**
 * Several records, as one document (L-355): a table of them with their status, then each
 * record under its own heading with its status line, written by code from the saved
 * approvals, and its current text. Empty when none is written.
 */
function recordSetMarkdown(bundle: ExportBundle, records: readonly StageDefinition[]): string {
  const { project, stages } = bundle;
  const cell = (v: string) => v.replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').trim();
  const statuses = recordStatuses(bundle);
  const pending = pendingIn(bundle);
  const parts: string[] = [];
  let written = 0;
  for (const stage of records) {
    const status = statuses[stage.id];
    const shown = head(stages[stage.id]?.versions);
    const rows = rowsAsMarkdown(stage, shown?.content) ?? assessmentAsMarkdown(stage, shown?.content);
    const body = rows ?? readerBody(project, linkedText(bundle, stage.id, decidedText(bundle, stage, shown, shown?.content ?? ''))).trim();
    if (body) written += 1;
    parts.push(`## ${stage.label}`, '', `_${status.line}_`, '', ...flagLines(body, pending, project, standingIn(bundle)), body ? nestHeadings(body) : '_Not written yet._', '');
  }
  if (!written) return '';
  // Ready to use, or what holds it (L-378): approved where approval is asked, and not awaiting a recheck.
  const table = [
    // The version each record is shown at: the current one, or the one chosen on the page (L-415).
    '| Record | Version shown | Approval | Ready |',
    '|---|---|---|---|',
    // Each version a link to the saved version itself (L-381): the current one, and the one approved.
    ...records.map((s) => {
      const st = statuses[s.id];
      const current = st.current ? `[v${st.current}](${versionHref(project.id, s.id, st.current, bundle.origin)})` : 'not written yet';
      const approved = st.approvedOn && st.approvedOn !== st.current ? ` ([open v${st.approvedOn}](${versionHref(project.id, s.id, st.approvedOn, bundle.origin)}))` : '';
      return `| ${cell(s.label)} | ${current} | ${cell(st.approval || '—')}${approved} | ${readyWords(st)} |`;
    }),
  ];
  const all = parts.join('\n');
  const cited = sourcesSection(all, project.sources);
  // What still waits on other stages is said beside the document, never in it (L-492): `awaitingElsewhere`.
  return `# ${project.title || 'Untitled project'}

${table.join('\n')}

${all.trim()}
${cited ? `\n${cited}` : ''}${carriedSection(bundle)}`;
}

/**
 * A chosen version of a stage the document does not hold, printed on its own with its status (L-415, a
 * client's Cedar Span: print said "Printed: Step dates v2" over the final Schedule v1). Null when the stage
 * is part of the document, which then prints with the version in place.
 */
export function chosenStageDocument(bundle: ExportBundle, stageId: string): string | null {
  const { project, template, stages } = bundle;
  const stage = template.stages.find((s) => s.id === stageId);
  if (!stage) return null;
  const records = recordStages(template, project);
  const holder = records ? null : deliverableDocument(template, stages as Parameters<typeof deliverableDocument>[1])?.stage.id;
  if (records?.some((r) => r.id === stageId) || holder === stageId) return null;
  const versions = stages[stageId]?.versions ?? [];
  const shown = head(versions);
  if (!shown?.content.trim()) return null;
  const status = recordStatus(stage, versions, project, declinesIn(bundle), isStaleIn(bundle, stageId), stages[stageId]?.latest_version, byUserIn(bundle), checkNotesIn(bundle), throughIn(bundle, stageId), upstreamIn(bundle, stageId), holdsIn(bundle, stageId), earlierIn(bundle, stageId));
  return `# ${project.title || 'Untitled project'}\n\n## ${stage.label}\n\n${status.kind !== 'none' || status.stale ? `_${status.line}_\n\n` : ''}${versionBody(bundle, stage, shown).trim()}\n`;
}

/**
 * A version's text as a reader gets it: a review or list stage's rows as a table, never their JSON; a
 * decision the record holds in place of the text's "… pending"; and each other record's "vN" a full link.
 */
function versionBody(bundle: ExportBundle, stage: StageDefinition, shown: ArtifactVersion): string {
  return (
    rowsAsMarkdown(stage, shown.content) ??
    assessmentAsMarkdown(stage, shown.content) ??
    readerBody(bundle.project, linkedText(bundle, stage.id, decidedText(bundle, stage, shown, shown.content)))
  );
}

/**
 * One saved version of one stage, as a document (L-517, the client's Birch Hall and Pine Dock, 10 Dec: Share's
 * "Download (Word)" wrote the version's saved text, so a review went out as `{"kind":"stage_items"…}` with no
 * approval line, and the share message was written from that same text and contradicted it). The same document
 * whatever sends it: Share's download, the share message's text and every export of a chosen version. Null when
 * the version is not this stage's or holds nothing.
 */
export function versionDocument(bundle: ExportBundle, stageId: string, versionId: string): string | null {
  const { project, template, stages } = bundle;
  const stage = template.stages.find((s) => s.id === stageId);
  const all = stages[stageId]?.versions ?? [];
  const at = all.findIndex((v) => v.id === versionId);
  if (!stage || at < 0) return null;
  const shown = all[at];
  if (!shown.content.trim()) return null;
  const head = all.at(-1)!;
  const latest = stages[stageId]?.latest_version ?? head.version_number;
  // An earlier version is read with the approvals as they stood on it, and says which version is current.
  const status = recordStatus(stage, all.slice(0, at + 1), project, declinesIn(bundle), shown.id === head.id && isStaleIn(bundle, stageId), latest, byUserIn(bundle), checkNotesIn(bundle), throughIn(bundle, stageId), upstreamIn(bundle, stageId), holdsIn(bundle, stageId), earlierIn(bundle, stageId));
  const body = versionBody(bundle, stage, shown).trim();
  const rows = /^\s*[{[]/.test(shown.content);
  const cited = rows ? '' : sourcesSection(body, project.sources);
  const flags = rows ? [] : flagLines(body, pendingIn(bundle), project, standingIn(bundle));
  const link = versionHref(project.id, stageId, shown.version_number, bundle.origin);
  return `# ${stage.label} v${shown.version_number}

_${project.title || 'Untitled project'} · [open v${shown.version_number}](${link})_

${status.kind !== 'none' || status.stale ? `_${status.line}_\n\n` : ''}${flags.length ? `${flags.join('\n')}\n` : ''}${body}
${cited ? `\n${cited}` : ''}`;
}

/**
 * The manuscript alone: title and chapters, for reading, copying and the
 * Word/PDF exports. Empty when nothing has been written. A project that delivers
 * several records (`recordStages`) gets all of them, each with its status (L-355).
 */
export function toManuscriptMarkdown(bundle: ExportBundle): string {
  const { project, template, stages } = bundle;
  const records = recordStages(template, project);
  if (records) return recordSetMarkdown(bundle, records);
  // The same text the objective check reads (5 Nov): one deliverable.
  const doc = deliverableDocument(template, stages as Parameters<typeof deliverableDocument>[1]);
  if (!doc) return '';
  const raw = doc.text;
  const body = rowsAsMarkdown(doc.stage, raw) ?? readerBody(project, linkedText(bundle, doc.stage.id, doc.version ? decidedText(bundle, doc.stage, doc.version as ArtifactVersion, raw) : raw));
  if (!body.trim()) return '';
  // The sources the work cites, listed once at the end (31 Oct).
  const cited = /^\s*[{[]/.test(raw) ? '' : sourcesSection(body, project.sources);
  // The approval the deliverable asks for, as saved, when it asks for one (L-355).
  // Every renderer: a table or a manuscript that is out of date says so too (L-429).
  const status = recordStatus(doc.stage, stages[doc.stage.id]?.versions ?? [], project, declinesIn(bundle), isStaleIn(bundle, doc.stage.id), stages[doc.stage.id]?.latest_version, byUserIn(bundle), checkNotesIn(bundle), throughIn(bundle, doc.stage.id), upstreamIn(bundle, doc.stage.id), holdsIn(bundle, doc.stage.id), earlierIn(bundle, doc.stage.id));
  const line = status && (status.kind !== 'none' || status.stale) ? `_${status.line}_\n\n` : '';
  // The records it was made from, by the version it read (L-493), beside its status line and only with it: a deliverable
  // that asks for no approval carries no record lines (9 Dec hand pass, Birch Hall: "Source: Review the plan v1" sat
  // above the one line the note was to be).
  const source = line ? sourceLine(bundle, doc.stage.id, doc.version?.id) : '';
  const pending = pendingIn(bundle);
  const flags = /^\s*[{[]/.test(raw) ? [] : flagLines(body, pending, project, standingIn(bundle));
  // What still waits on other stages is said beside the document, never in it (L-492): `awaitingElsewhere`.
  return `# ${project.title || 'Untitled project'}

${source ? `_${source}_\n\n` : ''}${line}${flags.length ? `${flags.join('\n')}\n` : ''}${body.trim()}
${cited ? `\n${cited}` : ''}`;
}

/**
 * What the brief above says that a later fact replaced, and the facts that stand now (L-415, a client's
 * Northline and Cedar Span: the opening Constraints still said to exclude candidates without an active
 * CPA, and still gave the old delivery date, while every stage below followed the change).
 */
export function briefSinceSetup(project: Pick<Project, 'facts'>): string[] {
  const facts = project.facts ?? [];
  const byId = new Map(facts.map((f) => [f.id, f]));
  const current = facts.filter((f) => !f.retired_at).sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
  if (!current.length) return [];
  // A fact a later one replaces in its own words ("…, replacing Monday, March 1") is replaced too, though
  // nobody retired it (3 Dec production pass: three delivery dates all read as current).
  const valuesOf = (text: string) => {
    const v = factValues(text);
    return new Set([...v.dates, ...v.money, ...v.times, ...v.limits].map(String));
  };
  const replacedBy = new Map<string, (typeof current)[number]>();
  current.forEach((g, i) => {
    const clause = replacedClause(g.statement);
    if (!clause) return;
    const was = valuesOf(clause.was);
    if (!was.size) return;
    for (const f of current.slice(0, i)) {
      if (replacedBy.has(f.id)) continue;
      if ([...valuesOf(f.statement)].some((x) => was.has(x))) replacedBy.set(f.id, g);
    }
  });
  const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
  const out = ['', '**Facts and requirements now** (they replace anything above that says otherwise):', ''];
  for (const f of current.filter((x) => !replacedBy.has(x.id))) out.push(`- ${flat(f.statement)}`);
  const changed = [
    ...current.filter((f) => f.supersedes && byId.has(f.supersedes)).map((f) => ({ was: byId.get(f.supersedes!)!.statement, now: f.statement })),
    ...[...replacedBy.entries()].map(([id, g]) => ({ was: byId.get(id)!.statement, now: g.statement })),
  ];
  if (changed.length) {
    out.push('', '**Changed since setup:**', '');
    for (const c of changed) out.push(`- ~~${flat(c.was)}~~ — superseded by: ${flat(c.now)}`);
  }
  return out;
}

/**
 * The artifact, as a document.
 *
 * Every stage the project actually reached appears in template order, under its
 * own heading, holding the content of its head version. A skipped stage is not
 * omitted — it appears with its reason, because "we deliberately did not do
 * this, and here is why" is a finding, and the whole point of recording a skip
 * reason is that someone reads it later.
 *
 * Stages that were never started are dropped entirely: a Book template has
 * thirteen of them, and a file that is mostly empty headings is a file nobody
 * scrolls to the bottom of.
 */
export function toMarkdown(bundle: ExportBundle): string {
  const { project, template, state, stages, evaluations } = bundle;
  const lines: string[] = [];
  const pending = pendingIn(bundle);

  lines.push(`# ${project.title || 'Untitled project'}`, '');

  const meta: Array<[string, string]> = [
    ['Workflow', `${template.name} (v${template.version})`],
    // The stages as the project runs them, with those added at the user's request named (L-402, the client's Oak
    // Hall: the export kept the brief's three-stage list and nothing said a fourth had been added).
    ['Stages', stageSequence(template, bundle.events)],
    ['Objective', project.objective],
    ['Audience', project.audience],
    ['Constraints', project.constraints],
    ['Output format', project.output_format],
    ['Mode', project.mode],
    ['Exported', new Date().toISOString()],
  ];
  for (const [label, value] of meta) {
    if (value) lines.push(`**${label}:** ${value}  `);
  }
  lines.push(...briefSinceSetup(project));
  // A stage shown at an earlier version than it holds, said once at the top (L-415, Cedar Span: Step dates v2
  // sat among the current versions of every other stage with nothing saying so).
  const chosen = template.stages.filter((st) => {
    const own = stages[st.id];
    return own?.latest_version !== undefined && own.versions.at(-1)?.version_number !== own.latest_version;
  });
  if (chosen.length) {
    lines.push('', `_${chosen.map((st) => `${st.label} is shown at v${stages[st.id].versions.at(-1)?.version_number}, an earlier version (v${stages[st.id].latest_version} is current)`).join('; ')}; every other stage at its current version._`);
  }
  // Kept in the full record (L-492): what still waits elsewhere, and an objective check older than the work.
  const awaiting = awaitingElsewhere(bundle);
  const checkedOn = objectiveCheckNote(bundle);
  if (awaiting || checkedOn) lines.push('', ...[awaiting && `**${awaiting.replace(/^Still awaiting on other stages:/, 'Still awaiting on other stages:**')}`, checkedOn && `_${checkedOn}_`].filter(Boolean).map((l) => `${l}  `));
  lines.push('', `_${STAMP_NOTE}_`, '');

  for (const stage of template.stages) {
    const status = stageStatus(state, stage);
    const versions = stages[stage.id]?.versions ?? [];
    const current = head(versions);
    const manuscript = manuscriptOf(bundle, stage);

    if (status === 'not_started' && !current?.content.trim() && !manuscript) continue;

    lines.push(`## ${stage.label}`, '');

    if (status === 'skipped') {
      const reason = state.stages[stage.id]?.skipped_reason;
      lines.push(
        reason
          ? `_Skipped deliberately — ${reason}_`
          : '_Skipped deliberately, with no reason recorded._',
        ''
      );
      if (!current?.content.trim()) continue;
    }

    const chosenBook = manuscript ? chosenLongFormVersion(template, stages) : null;
    if (chosenBook) {
      // The saved copy chosen on the page, said so where it prints (L-477).
      lines.push(manuscript, '');
      lines.push(`_The chapters as saved in ${chosenBook.stage.label} v${chosenBook.version.version_number} (${chosenBook.version.source_operation}), the version chosen; v${stages[chosenBook.stage.id]?.latest_version} is current._`, '');
      continue;
    }
    if (manuscript) {
      lines.push(manuscript, '');
      const sections = stages[stage.id]?.artifact?.long_form?.outline ?? [];
      const written = sections.filter((s) => s.status === 'complete').length;
      lines.push(
        `_${written} of ${sections.length} sections written` +
          (current ? ` · last saved as version ${current.version_number} (${current.source_operation})` : '') +
          '_',
        ''
      );
      // The reader of the file is told, as the page tells the user (8 Nov).
      const cut = sections.filter((s) => isCutSection(s, true)).map((s) => s.title);
      if (cut.length) lines.push(`_Cut off mid-sentence: ${cut.join('; ')}_`, '');
      continue;
    }

    if (stage.renderer === 'long_form') {
      // Revision and Editing: their work is in the manuscript printed above.
      lines.push(
        status === 'not_started'
          ? '_Not started._'
          : '_Worked on the manuscript above; its current text is what is printed there._',
        ''
      );
      if (current) lines.push(`_last saved as version ${current.version_number} (${current.source_operation})_`, '');
      continue;
    }

    if (!current?.content.trim()) {
      lines.push(
        stage.expected_artifacts.length === 0
          ? '_A checkpoint: nothing is written at this stage._'
          : '_Started, but nothing was written._',
        ''
      );
      continue;
    }

    const assessed = assessmentAsMarkdown(stage, current.content);
    if (assessed) {
      lines.push(assessed, '');
    } else {
      lines.push(rowsAsMarkdown(stage, current.content) ?? linkedText(bundle, stage.id, decidedText(bundle, stage, current, current.content)).trim(), '');
    }

    // Provenance sits under the content, not above it: the reader came for the
    // work, and the attribution is what they check afterwards.
    const provenance = [
      // The stage's own count, not the chosen cut (L-415, a client's Cedar Span: "version 2 of 2" while v3 existed).
      (() => {
        const latest = stages[stage.id]?.latest_version ?? versions.at(-1)?.version_number ?? current.version_number;
        // The version itself a full link, which Markdown and Word both keep (L-520, the client's Cedar Span).
        const at = `[version ${current.version_number}](${versionHref(project.id, stage.id, current.version_number, bundle.origin)})`;
        return latest !== current.version_number
          ? `${at} of ${latest} — an earlier version, chosen; v${latest} is current`
          : `${at} of ${latest}, current`;
      })(),
      current.model && `model ${current.model}`,
      current.source_operation,
    ].filter(Boolean);
    lines.push(`_${provenance.join(' · ')}_`, '', `_${stampFor(stage.id, current)}_`, '');
    // The approval as saved, the line every export prints (L-355).
    const approval = recordStatus(stage, versions, project, declinesIn(bundle), isStaleIn(bundle, stage.id), stages[stage.id]?.latest_version, byUserIn(bundle), checkNotesIn(bundle), throughIn(bundle, stage.id), upstreamIn(bundle, stage.id), holdsIn(bundle, stage.id), earlierIn(bundle, stage.id));
    if (approval.kind !== 'none' || approval.stale) lines.push(`_Approval: ${approval.approval}_`, '');
    // A record's own words, not a review's table quoting them.
    if (stage.renderer === 'prose' || stage.renderer === 'list') lines.push(...flagLines(current.content, pending, project, standingIn(bundle)));

    const evaluation = evaluations[current.id];
    if (evaluation) {
      lines.push(
        `> **Evaluated** — alignment ${evaluation.alignment_score}, ` +
          `clarity ${evaluation.clarity_score}, drift ${evaluation.drift_score} ` +
          '(drift is inverted: Low is good).',
        ''
      );
      if (evaluation.findings?.length) {
        lines.push('> Findings:');
        for (const finding of evaluation.findings) {
          lines.push(`> - ${finding.summary}`);
        }
        lines.push('');
      }
    }
  }

  // Every saved source the document cites, listed once (31 Oct).
  const cited = sourcesSection(lines.join('\n'), project.sources, 'Sources cited');
  if (cited) lines.push(cited);
  // The open issues go out with the record, not with the document alone (L-477).
  const carried = carriedSection(bundle);
  if (carried) lines.push(carried);

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

/**
 * The full record, as data.
 *
 * Versions are exported whole rather than head-only. That is the expensive
 * choice and the right one: `artifact_versions` is append-only precisely so
 * that the history is trustworthy, and an export that flattened it to the
 * current text would throw away the only evidence that it is.
 */
export function toJson(bundle: ExportBundle): string {
  const { project, template, state, events, stages, evaluations } = bundle;

  const payload = {
    schema: 1,
    exported_at: new Date().toISOString(),
    project: {
      id: project.id,
      title: project.title,
      objective: project.objective,
      audience: project.audience,
      constraints: project.constraints,
      output_format: project.output_format,
      mode: project.mode,
      model: project.model,
      workflow: project.workflow,
      workflow_template_id: project.workflow_template_id,
      stage: project.stage,
      status: project.status,
      manual_checks: project.manual_checks,
      // Which version each approval was given on (L-355): without it a tick cannot say what it approved.
      manual_check_versions: project.manual_check_versions ?? {},
      session_facts: project.session_facts,
      // The accepted facts and requirements, current and replaced, as recorded (L-415).
      facts: (project.facts ?? []).map((f) => ({ id: f.id, statement: f.statement, kind: f.kind, origin: f.origin, supersedes: f.supersedes ?? null, retired_at: f.retired_at ?? null, created_at: f.created_at })),
      created_at: project.created_at,
      updated_at: project.updated_at,
    },
    workflow_template: {
      key: template.key,
      version: template.version,
      name: template.name,
      outline_stage: template.outline_stage,
      stages: template.stages.map((s) => ({
        id: s.id,
        label: s.label,
        renderer: s.renderer,
        status: stageStatus(state, s),
        skipped_reason: state.stages[s.id]?.skipped_reason ?? null,
        approval_status: (({ kind, current, approvedOn, line }) => ({ kind, current, approved_on: approvedOn, line }))(recordStatus(s, stages[s.id]?.versions ?? [], project, declinesIn(bundle), isStaleIn(bundle, s.id), stages[s.id]?.latest_version, byUserIn(bundle), checkNotesIn(bundle), throughIn(bundle, s.id), upstreamIn(bundle, s.id), holdsIn(bundle, s.id), earlierIn(bundle, s.id))),
        // Out of date: something it used changed after it was written (L-429).
        outdated: isStaleIn(bundle, s.id) !== false,
        stale_reason: isStaleIn(bundle, s.id) || null,
      })),
    },
    // Each approval with the check it rests on: named by the approval, or for one given before approvals named their
    // check, the newest check of that version made before it (L-519).
    approvals: resolvedApprovalChecks(events, bundle.allEvaluations ?? Object.values(evaluations)),
    // The record itself. `projects.stage` is a denormalised cursor; this is
    // what it was derived from.
    workflow_events: events,
    stages: template.stages
      .map((stage) => {
        const bundleForStage = stages[stage.id];
        const longForm = bundleForStage?.artifact?.long_form ?? null;
        if (!bundleForStage?.versions.length && !longForm?.outline?.length) return null;
        return {
          stage_id: stage.id,
          label: stage.label,
          artifact: bundleForStage.artifact
            ? {
                id: bundleForStage.artifact.id,
                kind: bundleForStage.artifact.kind,
                name: bundleForStage.artifact.name,
                summary: bundleForStage.artifact.summary,
                version_count: bundleForStage.artifact.version_count,
                // The live manuscript, section by section, with its status and
                // the outline each was written against. Versions below are its
                // saved snapshots.
                long_form: longForm
                  ? {
                      state: longForm.state ?? null,
                      sections: (longForm.outline ?? []).map((s) => ({
                        id: s.id,
                        title: s.title,
                        status: s.status,
                        revision: s.revision ?? null,
                        outline_version_id: s.outline_version_id ?? null,
                        content: s.content ?? '',
                      })),
                    }
                  : null,
              }
            : null,
          versions: bundleForStage.versions.map((v) => ({
            id: v.id,
            version_number: v.version_number,
            parent_version_id: v.parent_version_id,
            restored_from_version_id: v.restored_from_version_id,
            source_operation: v.source_operation,
            instruction: v.instruction,
            model: v.model,
            mode: v.mode,
            change_summary: v.change_summary,
            finish_reason: v.finish_reason,
            user_rating: v.user_rating,
            content: v.content,
            created_at: v.created_at,
            // Every saved check of this version, newest first, each by its id (L-519).
            checks: (bundle.allEvaluations ?? []).filter((e) => e.version_id === v.id).map((e) => ({
              id: e.id,
              created_at: e.created_at,
              completeness: e.completeness_status,
              findings: (e.findings ?? []).length,
              source: e.source ?? null,
            })),
            evaluation: evaluations[v.id]
              ? {
                  id: evaluations[v.id].id,
                  alignment: {
                    score: evaluations[v.id].alignment_score,
                    explanation: evaluations[v.id].alignment_explanation,
                  },
                  clarity: {
                    score: evaluations[v.id].clarity_score,
                    explanation: evaluations[v.id].clarity_explanation,
                  },
                  drift: {
                    score: evaluations[v.id].drift_score,
                    explanation: evaluations[v.id].drift_explanation,
                  },
                  completeness: {
                    status: evaluations[v.id].completeness_status,
                    reason: evaluations[v.id].completeness_reason,
                  },
                  findings: evaluations[v.id].findings ?? [],
                  needs_realignment: evaluations[v.id].needs_realignment,
                  evaluator_model: evaluations[v.id].evaluator_model,
                  source: evaluations[v.id].source,
                  created_at: evaluations[v.id].created_at,
                }
              : null,
          })),
        };
      })
      .filter(Boolean),
  };

  return JSON.stringify(payload, null, 2);
}
