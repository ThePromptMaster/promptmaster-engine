/**
 * The stage digest: what a stage is allowed to know about the work before it.
 *
 * The backend is stateless, so the client assembles this. The rule that makes
 * it affordable is a size bound: **O(stages x constant), never O(project)**.
 * Sending the whole manuscript to generate a claim table would grow without
 * limit across thirteen stages and bury the instruction that matters, so the
 * earlier stages' saved documents share one budget (DOCUMENTS_MAX), and only
 * a stage past it falls back to a few hundred characters of summary.
 *
 * The objective is carried in full — it is short, and every stage is judged
 * against it. The manuscript is the other exception: stages after drafting
 * (continuity, critique, fact-check, final review) exist to read the chapters,
 * and given only summaries they reviewed the summaries. It is bounded by
 * MANUSCRIPT_MAX, and only those stages get it.
 *
 * Summaries are read off the artifact when one has been stored (written when
 * the stage completes) and projected from the artifact's head version
 * otherwise, so a project that predates stored summaries still produces a
 * digest rather than an empty one.
 */

import type { Artifact, ArtifactVersion, Project } from '@/types/project';
import type { OutlineSection } from '@/types';
import { manuscriptSourceFor, reviewedStage } from './context';

/** Ids of stages added while a project runs begin with this (`added-stages.newStageId`). */
export const ADDED_STAGE_PREFIX = 'added_';

/** The version a quick answer becomes when its project is taken into a full workflow (`take-full-process.tsx`). */
export const CARRIED_FROM_QUICK = 'carried_from_quick';
import type { StageDefinition, WorkflowState, WorkflowTemplate } from './types';
import { itemSchemaFor, parseItems, primaryArtifactKind, rendererHoldsItems } from './stage-artifact';
import type { StageItem } from './stage-artifact';
import { addressedInText } from './quoted-wording';
import { carriesForward, isDone } from './types';
import { supersededFactValues } from './facts';
import { leftoverValues, type SupersededValue } from './fact-values';
import { outreachText } from '@/lib/outreach/digest-text';

/** Per-stage budget for a summary, used only where no saved text is sent. */
export const SUMMARY_MAX = 320;

/**
 * The earlier stages' saved documents, all together: roughly 30k tokens.
 *
 * Until 8 Oct each earlier stage reached later ones as a 320-character summary
 * written when it was completed. A consistency check then called facts missing
 * that the saved FAQ stated, a research report said its cycles were "not run"
 * while Analysis held the proofs, and a final review judged Output v1 after the
 * user had saved v2. The documents are the record; the budget is filled from
 * the latest stage backwards, since that is the work the next stage builds on.
 */
export const DOCUMENTS_MAX = 120_000;
/** Below this much room a document is not worth cutting; its summary goes instead. */
const DOCUMENT_MIN_SHARE = 2_000;

export interface StageDigestEntry {
  stage_id: string;
  label: string;
  summary: string;
  /**
   * The latest saved version, in full (rows as lines for a table stage), within
   * DOCUMENTS_MAX across every stage. Empty when the stage has no saved text,
   * holds the manuscript (sent separately) or fell outside the budget.
   */
  text?: string;
  version?: number;
  /** Its approval as saved (L-341): "approved on v1; v3 not yet approved". Absent when the stage asks for none. */
  approval?: string;
  truncated?: boolean;
}

export interface StageDigest {
  objective: string;
  audience: string;
  prior_stages: StageDigestEntry[];
  /** The drafted chapters; empty for every stage up to and including drafting. */
  manuscript: string;
  /**
   * The project's data files, by name, shape and first rows. Without this a
   * stage planned its runs as though no data existed and marked every one
   * "not run" with data sitting in the project.
   */
  data_files: DataFileBrief[];
  /**
   * The instruction the user reviewed for the deliverable — the head of the
   * latest earlier stage whose artifact is a prompt. Sent in full: it is what
   * the deliverable is produced from (3 Oct, Single Output: the prompt and the
   * deliverable are separate artifacts).
   */
  reviewed_prompt?: string;
  /** Figures earlier stages established, to be quoted rather than worked out again. */
  figures: { stage: string; name: string; value: string; context: string }[];
  /**
   * The stages after this one, by label: their content is out of scope here.
   * A Diagnosis draft spent much of itself on Turnaround Options and the
   * 12-month plan, two stages later (4 Oct).
   */
  later_stages?: string[];
}

/** What a prompt is told about one data file. Never the file. */
export interface DataFileBrief {
  name: string;
  kind: string;
  columns: string[];
  sample: string[][];
  rows: number;
}

export function dataFileBriefs(project: Pick<Project, 'data_files'>): DataFileBrief[] {
  // Images are placed in the work, not read by code; they reach prompts as
  // captions (lib/data/images.ts), never as "data the project holds".
  return (project.data_files ?? []).filter((f) => f.preview && f.preview.kind !== 'image').map((f) => ({
    name: f.name, kind: f.preview.kind, columns: f.preview.columns, sample: f.preview.sample, rows: f.preview.rows,
  }));
}

/**
 * Roughly 30k tokens. A short book fits whole; past this each chapter is cut to
 * an equal share, and the cut is marked so the model does not review a
 * truncation as if the chapter ended there.
 */
export const MANUSCRIPT_MAX = 120_000;

/** The written chapters as one text, bounded. Pure; no model call. */
export function formatManuscript(
  sections: Pick<OutlineSection, 'title' | 'content' | 'status'>[],
  max = MANUSCRIPT_MAX
): string {
  const written = sections
    .map((s, i) => ({ heading: `## ${i + 1}. ${s.title || 'Untitled section'}`, body: (s.content ?? '').trim() }))
    .filter((s) => s.body);
  if (!written.length) return '';

  const whole = written.map((s) => `${s.heading}\n\n${s.body}`).join('\n\n');
  if (whole.length <= max) return whole;

  const marker = '\n\n[… the rest of this section is omitted to fit the review budget …]';
  const share = Math.max(200, Math.floor(max / written.length) - marker.length - 80);
  return written
    .map((s) => {
      if (s.body.length <= share) return `${s.heading}\n\n${s.body}`;
      const cut = s.body.slice(0, share);
      const space = cut.lastIndexOf(' ');
      return `${s.heading}\n\n${(space > share * 0.8 ? cut.slice(0, space) : cut).trimEnd()}${marker}`;
    })
    .join('\n\n');
}

/**
 * How much of the chapters a stage after them is given, when it is not all of
 * them (5 Nov, a book test: "If the review can't access the manuscript, the app
 * should show what's blocked and why"). No chapter text at all already stops the
 * stage (`ManuscriptMissing`). Past the budget the model was told where each
 * chapter was cut, and the person reading its review was not. Pure.
 */
export function manuscriptCut(
  sections: Pick<OutlineSection, 'title' | 'content' | 'status'>[],
  max = MANUSCRIPT_MAX
): { chars: number; total: number } | null {
  const total = formatManuscript(sections, Number.POSITIVE_INFINITY).length;
  return total > max ? { chars: formatManuscript(sections, max).length, total } : null;
}

function truncate(text: string, max = SUMMARY_MAX): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  // Cut at a word boundary so the summary reads as a sentence that stopped,
  // not as a string that was sliced.
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * Project a stage's artifact down to a few lines, deterministically.
 *
 * No model call. A stage summary that costs an LLM round-trip is a stage
 * summary that makes the next stage slower and can differ between two runs
 * over identical text, which reads to a user as a bug.
 */
export function summariseStageContent(
  stage: StageDefinition,
  content: string | null | undefined
): string {
  if (!content) return '';

  // A manuscript: name its sections rather than quoting the opening of
  // chapter one as if that were the book.
  if (stage.renderer === 'long_form') {
    const titles = [...content.matchAll(/^## \d+\. (.+)$/gm)].map((m) => m[1].trim());
    if (titles.length) return truncate(`${titles.length} sections: ${titles.join('; ')}`);
  }

  if (rendererHoldsItems(stage.renderer)) {
    const items = parseItems(content);
    if (!items) return truncate(content);
    if (items.length === 0) return '';
    // The first declared field of each row is the row's identity — the segment
    // name, the claim, the finding. That is what a later stage needs.
    const lines = items.slice(0, 8).map((item) => {
      const first = Object.entries(item).find(
        ([key, value]) => key !== 'id' && key !== 'status' && key !== 'reason' && (value ?? '').trim()
      );
      const text = first?.[1] ?? '';
      // A proposal is not yet the user's decision; a later stage must not read it as one.
      const status = item.status ? ` [${item.status_source === 'proposed' ? 'proposed: ' : ''}${item.status}]` : '';
      return `${truncate(text, 90)}${status}`;
    });
    const more = items.length > 8 ? ` (+${items.length - 8} more)` : '';
    return truncate(`${lines.join('; ')}${more}`);
  }

  return truncate(content);
}

/** The most of the pasted profiles an assessment hands on, after its rows. */
export const PROFILES_MAX = 60_000;

/**
 * An assessment as a later stage reads it: every row whole — its verdict, all
 * of its reasons, the evidence quoted for it, its gaps and its batch — then
 * each row's part of the paste. 18 Nov (Sean, Executive Search): a row went on
 * as its first reason cut at 220 characters, with no evidence at all, so the
 * shortlist wrote "Met at batch assessment; profile wording not held" for nine
 * candidates and its repairs could not put the evidence back.
 */
export function assessmentText(all: readonly StageItem[]): string {
  // A row a revision replaced is history: said apart, never as a current row (L-330).
  const items = all.filter((i) => !i.superseded_by?.trim());
  const replaced = all.filter((i) => i.superseded_by?.trim());
  const one = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const lines = (v: unknown) => String(v ?? '').split('\n').map((l) => l.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean);
  const rows = items.map((item, i) => {
    const why = lines(item.rationale);
    return [
      `${i + 1}. ${one(item.subject) || '(unnamed)'} — ${one(item.verdict) || 'no verdict'}${item.batch ? ` (batch ${item.batch})` : ''}${item.verdict_source === 'user' ? ' (verdict set by the user)' : ''}`,
      ...(why.length ? [`   Why: ${why.join('; ')}`] : []),
      ...(one(item.evidence) ? [`   Evidence: ${one(item.evidence)}`] : []),
      ...(one(item.gaps) ? [`   Gaps: ${one(item.gaps)}`] : []),
    ].join('\n');
  });
  const out = [`${items.length} assessed:`, ...rows];
  if (replaced.length) {
    const by = (id: string | undefined) => one(all.find((i) => i.id === id)?.subject) || id;
    out.push('', 'REPLACED BY A REVISION (history, not current):', ...replaced.map((r) => `- ${one(r.subject) || r.id} — was ${one(r.verdict) || 'no verdict'}; replaced by "${by(r.superseded_by)}"`));
  }
  // The rows going forward first (Advance, Shortlist, Strong): the shortlist quotes those.
  const forward = (v: string | undefined) => /\b(?:advance|shortlist|strong|proceed|recommend|yes)\w*/i.test(v ?? '');
  const withProfile = items.filter((i) => (i.profile ?? '').trim()).sort((a, b) => Number(forward(b.verdict)) - Number(forward(a.verdict)));
  if (!withProfile.length) return out.join('\n');
  let room = PROFILES_MAX;
  const shown: string[] = [];
  let left = 0;
  for (const item of withProfile) {
    const text = `### ${one(item.subject) || item.id}\n${(item.profile ?? '').trim()}`;
    if (text.length > room) {
      left += 1;
      continue;
    }
    room -= text.length;
    shown.push(text);
  }
  out.push('', 'THE PROFILES AS PASTED (each row\'s own part of what the user gave):', ...shown);
  if (left) out.push(`(${left} more profile${left === 1 ? '' : 's'} not shown here for length; their rows above are whole.)`);
  return out.join('\n');
}

/**
 * A stage's saved version as a later stage should read it: prose as written,
 * a table as one line per row with every field and its status. '' for the
 * manuscript, which travels on its own (`manuscript`).
 */
export function documentText(stage: StageDefinition, content: string | null | undefined, opts: { liveText?: string } = {}): string {
  if (!content?.trim() || stage.renderer === 'long_form') return '';
  // An Outreach stage's data, read as text (26 Nov): never the raw rows.
  if (stage.renderer === 'outreach') return outreachText(stage.outreach?.part, content);
  if (!rendererHoldsItems(stage.renderer)) return content.trim();
  const items = parseItems(content);
  if (!items) return content.trim();
  const labels = new Map(itemSchemaFor(stage).fields.map((f) => [f.key, f.label || f.key]));
  // An assessment is everyone judged (15 Nov, Sean: "choose when to finish and get a
  // summary of everyone assessed"). Each row is its subject, its verdict and why in
  // one line, so a hundred rows fit beside the criteria; no row status, as it has none.
  if (stage.renderer === 'assess') return assessmentText(items);
  // A findings row keeps its id, so the chat can say "i11" as the table does (1 Nov).
  const review = stage.renderer === 'review';
  const schema = itemSchemaFor(stage);
  return items
    .map((item, i) => {
      const fields = Object.entries(item)
        .filter(([key, value]) => !['id', 'status', 'reason', 'status_source', 'status_history', 'settled_by', 'settled_source', 'settled_ref'].includes(key) && typeof value === 'string' && value.trim())
        .map(([key, value]) => `${labels.get(key) ?? key}: ${String(value).trim()}`);
      // Settled by the user's own words, or a fix whose quoted wording the text no longer holds (L-479): read as
      // closed, so a later review does not list it as open again.
      const settled = item.settled_by?.trim() ? `; settled by the user: ${item.settled_by.trim().slice(0, 240)}` : '';
      const addressed = opts.liveText && addressedInText(item, schema, opts.liveText) ? '; addressed: the wording it quotes is no longer in the manuscript' : '';
      const status = item.status
        ? ` [status: ${item.status_source === 'proposed' ? 'proposed, not yet decided: ' : ''}${item.status}${item.reason ? ` — ${String(item.reason).trim()}` : ''}${settled}${addressed}]`
        : ' [status: undecided]';
      return `${i + 1}. ${review && item.id ? `(${item.id}) ` : ''}${fields.join(' | ')}${status}`;
    })
    .join('\n');
}

function cutDocument(text: string, room: number): string {
  const cut = text.slice(0, room);
  const space = cut.lastIndexOf(' ');
  return `${(space > room * 0.8 ? cut.slice(0, space) : cut).trimEnd()}\n[… the rest of this document is not shown …]`;
}

function withApproval(
  stage: WorkflowTemplate['stages'][number],
  versions: readonly { id: string; version_number: number }[],
  project: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions'>>
): { approval?: string } {
  const words = approvalWords(stage, versions, project);
  return words ? { approval: words } : {};
}

export interface StageArtifactBundle {
  artifact: Artifact | null;
  versions: ArtifactVersion[];
}

/**
 * Build the digest for the stage about to be generated.
 *
 * Only stages the user completed, or moved past and left open, contribute. A
 * skipped stage produced no conclusion, and a stage marked stale is by
 * definition no longer trusted; feeding either forward would have the model
 * build on something the user has already walked away from. A stage left open
 * is labelled so, since its work was never signed off.
 */
/**
 * A stage's approval as saved, in words a writer copies (28 Nov, Sean, Larkspur retest; L-341):
 * "the saved status table inside Scorecard still said Outreach v2 was current" while Outreach was
 * v3, approved on v1. Undefined when the stage asks for no approval of the user's.
 */
export function approvalWords(
  stage: WorkflowTemplate['stages'][number],
  versions: readonly { id: string; version_number: number }[],
  project: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions'>>
): string | undefined {
  const reserved = stage.exit_criteria.filter((c) => c.check === 'manual' && c.authority !== 'delegable');
  const head = versions.at(-1);
  if (!reserved.length || !head) return undefined;
  const given = reserved.filter((c) => project.manual_checks?.[c.id]).map((c) => versions.find((v) => v.id === project.manual_check_versions?.[c.id])?.version_number);
  if (!given.length) return 'not approved yet';
  const on = given.filter((n): n is number => typeof n === 'number');
  if (on.length === given.length && on.every((n) => n === head.version_number) && given.length === reserved.length) return `approved (v${head.version_number})`;
  const earliest = on.length ? Math.min(...on) : null;
  return earliest !== null && earliest !== head.version_number ? `approved on v${earliest}; v${head.version_number} not yet approved` : `v${head.version_number} not fully approved yet`;
}

export function buildStageDigest(
  template: WorkflowTemplate,
  state: WorkflowState,
  project: Pick<Project, 'objective' | 'audience' | 'data_files'> & Partial<Pick<Project, 'facts' | 'manual_checks' | 'manual_check_versions'>>,
  bundles: Record<string, StageArtifactBundle>,
  upToStageId: string
): StageDigest {
  const cutoff = template.stages.findIndex((s) => s.id === upToStageId);
  const prior_stages: StageDigestEntry[] = [];

  // A workflow that loops starts each round with a return, so the last
  // round's stages sit after the one being worked on. The round is built on
  // them, so they are shown, labelled as last round's, rather than dropped.
  // Not only the stale ones: the stage a round was started from (Next
  // question) is usually still open, and on production round two never saw
  // the question round one ended on (4 Oct).
  const loops = template.stages.some((s) => s.transitions.loop_to);
  const texts: string[] = [];
  // The chapters as they are now, so a review's accepted fix already made reads as addressed (L-479).
  const liveOutline = template.stages.filter((s) => s.renderer === 'long_form').map((s) => bundles[s.id]?.artifact?.long_form?.outline).find((o) => o?.length);
  const liveText = liveOutline ? formatManuscript(liveOutline, Number.POSITIVE_INFINITY) : undefined;
  // A stage added while the project runs is placed before the deliverable, and
  // its work is usually a change to it. It is shown what the later stages
  // already hold: on production (11 Nov) a stage added to adjust a memo's
  // wording was not shown the memo, answered "the Screening memo is not in the
  // project", and the run stopped on two failed steps.
  const addedLater = cutoff >= 0 && template.stages[cutoff].id.startsWith(ADDED_STAGE_PREFIX);
  template.stages.forEach((stage, index) => {
    const st = state.stages[stage.id];
    const lastRound = loops && index > cutoff && Boolean(st) && st!.status !== 'not_started' && st!.status !== 'skipped';
    const bundle = bundles[stage.id];
    const headVersion = bundle?.versions.at(-1);
    // A first draft carried into this workflow sits on the deliverable, the last
    // stage, and the stages before it are designed to build on it. Until the
    // deliverable is written again they are shown it: on production (12 Nov) a
    // drafting stage asked the user to attach "the existing proposal draft",
    // which was two stages further on in the same project.
    const carriedAhead = index > cutoff && headVersion?.source_operation === CARRIED_FROM_QUICK;
    const writtenAhead = !lastRound && (addedLater || carriedAhead) && index > cutoff && Boolean(headVersion?.content?.trim());
    if (writtenAhead) {
      const text = documentText(stage, headVersion?.content);
      const summary = summariseStageContent(stage, headVersion?.content);
      if (summary || text) {
        prior_stages.push({
          stage_id: stage.id,
          label: carriedAhead
            ? `${stage.label} (the user's first draft, written before this workflow began and carried into it — the existing draft to build on)`
            : `${stage.label} (written before this stage was added — its current text, which this stage's work applies to)`,
          summary, ...(headVersion?.version_number ? { version: headVersion.version_number } : {}),
          ...withApproval(stage, bundle?.versions ?? [], project),
        });
        texts.push(text);
      }
      return;
    }
    if (!lastRound && cutoff >= 0 && index >= cutoff) return;
    // A stage reopened for editing, or waiting for a recheck, still holds the
    // latest saved work. Dropping it (as before 8 Oct) left a final review
    // reading nothing of an Output the user had just revised; it is shown,
    // labelled for what it is.
    const pending = !lastRound && !carriesForward(st) && Boolean(headVersion?.content?.trim())
      && (st?.status === 'in_progress' || st?.status === 'stale' || st?.status === 'blocked');
    if (!lastRound && !carriesForward(st) && !pending) return;
    const leftOpen = !lastRound && !pending && !isDone(st?.status);

    const stored = bundle?.artifact?.summary?.trim();
    const head = headVersion?.content;
    const summary = stored ? truncate(stored) : summariseStageContent(stage, head);
    const text = documentText(stage, head, { liveText });
    if (!summary && !text) return;

    const label = lastRound
      ? `${stage.label} (last round)`
      : st?.status === 'stale'
        ? `${stage.label} (awaiting a recheck — may be out of date; where it differs from a later stage or an instruction the user applied, it is the one that is wrong)`
        : pending
          ? `${stage.label} (being revised — latest saved, not yet signed off)`
          : leftOpen ? `${stage.label} (left open)` : stage.label;
    // A stage the user asked to be added is the workflow change their words asked for (L-441, a client's Sable
    // Pier: the handoff took "insert … a new stage titled Condition check" in as a paragraph of its own).
    const askedNote = stage.asked ? ' — a stage added to the workflow at the user\'s request: the change they asked for is made, and this is its own record' : '';
    prior_stages.push({ stage_id: stage.id, label: `${label}${askedNote}`, summary, ...(headVersion?.version_number ? { version: headVersion.version_number } : {}), ...withApproval(stage, bundle?.versions ?? [], project) });
    texts.push(text);
  });

  // Fill the budget from the latest stage backwards, the current documents
  // first: a copy awaiting a recheck may hold the old state, and took the room
  // before the revised Output did (12 Oct, Meridian).
  let room = DOCUMENTS_MAX;
  const stale = (i: number) => prior_stages[i].label.includes('(awaiting a recheck');
  // A review gets the text it reviews whole, before anything else is given room (L-374).
  const judging = template.stages[cutoff];
  const reviewedId = judging && judging.renderer === 'review' ? reviewedStage(template, judging)?.id : undefined;
  const order = prior_stages.map((_, i) => i).reverse();
  const reviewedFirst = (list: number[]) => [...list.filter((i) => prior_stages[i].stage_id === reviewedId), ...list.filter((i) => prior_stages[i].stage_id !== reviewedId)];
  for (const i of reviewedFirst([...order.filter((i) => !stale(i)), ...order.filter(stale)])) {
    const text = texts[i];
    if (!text) continue;
    if (text.length <= room) {
      prior_stages[i].text = text;
      room -= text.length;
    } else if (room >= DOCUMENT_MIN_SHARE) {
      prior_stages[i].text = cutDocument(text, room);
      prior_stages[i].truncated = true;
      room = 0;
    }
    if (!prior_stages[i].text && !prior_stages[i].summary) prior_stages[i].summary = summariseStageContent(template.stages.find((s) => s.id === prior_stages[i].stage_id)!, text);
  }

  // The stages after drafting that are not themselves long-form read the
  // chapters (`manuscriptSourceFor`, shared with Go's planner state).
  const target = template.stages[cutoff];
  const source = target ? manuscriptSourceFor(template, target) : null;
  const sections = source ? (bundles[source.id]?.artifact?.long_form?.outline ?? []) : [];

  return {
    objective: project.objective ?? '',
    audience: project.audience ?? '',
    prior_stages,
    manuscript: formatManuscript(sections),
    data_files: dataFileBriefs(project),
    // A figure whose value the user has since changed is not "established":
    // quoting it "exactly" carried November 12 into the repairs (8 Oct).
    figures: withoutSuperseded(establishedFigures(template, state, bundles, upToStageId), supersededFactValues(project.facts)),
    later_stages: cutoff >= 0 ? template.stages.slice(cutoff + 1).map((s) => s.label.slice(0, 120)) : [],
    ...reviewedPrompt(template, state, bundles, cutoff),
  };
}

const PROMPT_MAX = 20_000;

/**
 * The prompt a later stage is produced from: the head version of the latest
 * stage before `cutoff` whose primary artifact is a prompt, when it holds one
 * and was not skipped. By kind, never by workflow.
 */
function reviewedPrompt(
  template: WorkflowTemplate,
  state: WorkflowState,
  bundles: Record<string, StageArtifactBundle>,
  cutoff: number
): { reviewed_prompt?: string } {
  if (cutoff < 0) return {};
  if (primaryArtifactKind(template.stages[cutoff]) === 'prompt') return {};
  for (let i = cutoff - 1; i >= 0; i -= 1) {
    const stage = template.stages[i];
    if (primaryArtifactKind(stage) !== 'prompt') continue;
    if (state.stages[stage.id]?.status === 'skipped') return {};
    const text = bundles[stage.id]?.versions.at(-1)?.content?.trim();
    return text ? { reviewed_prompt: text.slice(0, PROMPT_MAX) } : {};
  }
  return {};
}

/**
 * The figures stages before this one established. Kept here, beside the
 * digest that carries them; lib/workflow/figures.ts holds how they are read
 * and stored. Only done stages, and only figures still about the head version.
 */
export function establishedFigures(
  template: WorkflowTemplate,
  state: WorkflowState,
  bundles: Record<string, StageArtifactBundle>,
  upToStageId: string
): StageDigest['figures'] {
  const cutoff = template.stages.findIndex((s) => s.id === upToStageId);
  const out: StageDigest['figures'] = [];
  template.stages.forEach((stage, index) => {
    if (cutoff >= 0 && index >= cutoff) return;
    if (!isDone(state.stages[stage.id]?.status)) return;
    const bundle = bundles[stage.id];
    const stored = bundle?.artifact?.key_figures;
    if (!stored?.figures?.length || stored.version_id !== bundle?.versions.at(-1)?.id) return;
    for (const f of stored.figures) out.push({ stage: stage.label, name: f.name, value: f.value, context: f.context ?? '' });
  });
  return out.slice(0, 60);
}

function withoutSuperseded(figures: StageDigest['figures'], superseded: readonly SupersededValue[]): StageDigest['figures'] {
  if (!superseded.length) return figures;
  // A figure worked out from current ones keeps its value even where it
  // equals an old one ("$1,200 − $800 = $400" left to spend; 2 Nov).
  return figures.filter((f) => leftoverValues(f.value, superseded, { derivedIn: `${f.value} ${f.context}` }).length === 0);
}
