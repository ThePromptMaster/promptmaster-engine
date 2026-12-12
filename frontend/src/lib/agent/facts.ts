/**
 * What a stage actually holds, read fresh from the database (B1).
 *
 * The loop used to decide from props, which lag a background reload by a
 * render or more, and which never held the outline (its own artifact) or the
 * chapters (in `artifacts.long_form`) at all. Go therefore planned against a
 * stage it could not see. These facts are read once per loop iteration and
 * again before a step is performed. Everything the planner is then told
 * (digest.ts) and every requirement it is judged against (`contextWithFacts`)
 * comes from this read, not from props. After a step that claims a change,
 * `readOutcomeProof` reads the project once more and outcome.ts checks the
 * claim against it.
 */

import { approvalStandsOn } from '@/lib/workflow/approval-stands';
import { QUOTE_DIFFERS } from '@/lib/workflow/cited-quotes';
import { sectionsSinceApproval, type ApprovalSections } from './approved-sections';
import { outreachFacts, type OutreachFacts } from '@/lib/outreach/go-work';
import { PREPARED_OPERATION } from '@/lib/projects/examples/cards';
import { batchAwaited } from '@/lib/workflow/assess';
import { assessKey, assessRunFor } from '@/lib/workflow/assess-lock';
import { codeToCheck, type CodeToCheck } from './code-check';
import { loadOutline, outlineStageFor } from '@/lib/outline/actions';
import { countNamedSections, emptyDocument, parseOutlineDocument } from '@/lib/outline/model';
import { jobBySection, pendingJobs, revisedCount, stoppedSections, type SectionTarget } from '@/lib/jobs/sections';
import { listProjectJobs, type ProjectJob } from '@/lib/supabase/jobs';
import { approvedOutlineVersionId, outlineApprovals } from '@/lib/supabase/outline';
import { checkVersions, getArtifact, getEvaluation } from '@/lib/supabase/versions';
import { manuscriptArtifactFor, manuscriptSourceFor } from '@/lib/workflow/context';
import { withFreshManuscript } from '@/lib/workflow/fresh-manuscript';
import type { StageArtifactBundle } from '@/lib/workflow/digest';
import { revisionBrief, type RevisionBrief } from '@/lib/workflow/revision';
import { effectiveRenderer, itemSchemaFor, parseItems, rendererHoldsItems, stageDrafts, type StageItem, type StageItemSchema, isTriaged } from '@/lib/workflow/stage-artifact';
import { decidedWords, isTriageTable, quotedFact, splitUntriaged } from '@/lib/workflow/triage';
import { projectState } from '@/lib/workflow/engine';
import type { StageContext, StageDefinition, WorkflowEvent, WorkflowTemplate } from '@/lib/workflow/types';
import type { OutlineSection } from '@/types';
import type { OutlineDocument } from '@/types/outline';
import type { Artifact, ArtifactVersion, Evaluation, Project } from '@/types/project';
import { actionFor } from './actions';
import type { OutcomeProof } from './outcome';
import type { StepOutcome } from './perform';
import { isFailedEvaluation } from '@/lib/workflow/evaluation-failure';
import { reviewerHold } from '@/lib/workflow/reviewer-hold';
import { checkVerdict as sharedCheckVerdict, formatOnly, signOffOnly, WORDING_ONLY } from '@/lib/workflow/check-verdict';

export interface OutlineFacts {
  artifact: Artifact;
  /** The working copy if there is one, else the head version's document. */
  doc: OutlineDocument;
  head: ArtifactVersion | null;
  headApproved: boolean;
  /** Any version has been approved: drafting is bound to something. */
  approved: boolean;
  namedSections: number;
  unsavedDraft: boolean;
}

export interface ManuscriptFacts {
  /** The artifact that holds the chapters — Drafting's, for Revision and Editing too. */
  artifact: Artifact;
  holderStageId: string;
  outline: OutlineSection[];
  total: number;
  complete: number;
  jobs: ProjectJob[];
  pendingJobs: ProjectJob[];
  stopped: SectionTarget[];
  approvedOutlineVersionId: string | null;
  /** Revision and Editing: the stage's brief and the findings accepted before it. */
  brief: RevisionBrief | null;
  revisedInStage: number;
}

/**
 * The chapters a stage after drafting reads but does not own — Continuity,
 * Critique, Fact-check, Final review. Read-only: nothing in the policy turns
 * on it, so a review stage is never offered the drafting moves. Kept apart
 * from `manuscript`, which is the long-form stage's own and drives them.
 */
export interface ManuscriptBrief {
  holderStageId: string;
  holderLabel: string;
  outline: OutlineSection[];
  total: number;
  /** Sections that hold text. */
  complete: number;
  words: number;
}

/** Finding categories about how the work reads, not what it says: these never hold up an approval (L-412). */

export interface EvaluationFacts {
  count: number;
  /** The findings are about the head version, so applying them is meaningful. */
  aboutHead: boolean;
  /** When that check was made: a stop raised before it is asked again of what it found (L-320). */
  at?: string;
  /**
   * The check of the head says it does not meet the objective (alignment Low or drift High), with its
   * first finding: an approval asked on it says so (28 Nov, a peer's Morrow rerun: "Needs your approval
   * … Shortlist v3" two seconds after v3's check failed, with nothing about the check).
   */
  offObjective?: { finding: string };
  /** The check's first finding, to name on an approval asked of a version it flagged (1 Dec, Alder Dock). */
  first?: string;
  /**
   * The check of the head says it is incomplete — a requirement it was asked to meet is missing (L-411, a
   * client's Maple Hall: "the required Gallery B closure statement is missing", and Go still offered
   * "Approve and resume"). In the check's words.
   */
  incomplete?: string;
  /**
   * Findings of the head's check about what it says (a source, a figure, a requirement), not its wording
   * (L-412, Oak Hall: Draft labels v3 was given its routine approval over a flagged discrepancy about
   * where the label fields come from).
   */
  substantive?: number;
  /**
   * The head quotes a cited version in other values (L-480, the client's Willow Room: Final handoff quoted 9:00 a.m.
   * as Draft notice v3, which says 11:45 a.m.): the finding, in words. Go repairs it before asking for an approval.
   */
  quoteDiffers?: string;
  /**
   * The check of the head says the work rightly finds no version can meet the requirements as they stand
   * (L-413, a client's Willow Room: 18 seats for 24 attendees), in the check's words. There is no plan to
   * approve: the decision is whether to change a constraint or leave it blocked.
   */
  blocked?: string;
}

/** The current draft of a stage that drafts prose. */
export interface DraftFacts {
  /**
   * It was cut off and Go may still continue it. Since 31 Oct a continuation
   * that is still cut off stays marked cut off (the page keeps "Continue
   * writing"), so Go stops after `GO_CONTINUE_TRIES` continuations in a row
   * rather than spending its window on one draft; the button stays the user's.
   */
  truncated: boolean;
  /** The stage check has been run on this exact version. */
  checked: boolean;
}

/**
 * What a prose draft still needs.
 *
 * Cut off means the model stopped at its length limit — nothing else. A
 * check's "incomplete" is a judgement, and on production (6 Oct) it meant
 * "overshoots this stage": Go read it as cut off, continued the draft, and
 * wrote a whole chapter into Positioning, three times over. That verdict is a
 * finding to apply, not text to add.
 */
export const GO_CONTINUE_TRIES = 2;

export function draftFacts(
  head: { id: string; finish_reason?: string | null },
  latestEvaluation?: ({ version_id: string } & Parameters<typeof isFailedEvaluation>[0]) | null,
  /** The stage's versions, oldest first: continuations since the text was last whole are counted. */
  versions: readonly { source_operation?: string | null; finish_reason?: string | null }[] = []
): DraftFacts {
  let continued = 0;
  // Every continuation since the text was last whole, whatever came between.
  for (let i = versions.length - 1; i >= 0 && versions[i].finish_reason === 'length'; i -= 1) {
    if (versions[i].source_operation === 'continuation') continued += 1;
  }
  return {
    truncated: head.finish_reason === 'length' && continued < GO_CONTINUE_TRIES,
    // A check that could not run is not a check (2 Nov): Go runs it again.
    checked: Boolean(latestEvaluation && latestEvaluation.version_id === head.id && !isFailedEvaluation(latestEvaluation)),
  };
}

export interface ReviewFacts {
  items: StageItem[];
  schema: StageItemSchema;
  /** Undecided rows Go may decide (minor / moderate). */
  routine: StageItem[];
  /** Undecided rows only the user decides (major, of unknown severity, or changing a supplied fact). */
  material: StageItem[];
  /** How many of those are the user's because they would change a fact or requirement the user supplied. */
  changesFacts?: number;
  /**
   * An outcome table (claims, runs, alternatives, validation): every row is
   * the user's to decide, and revising the table cannot decide one. Found on
   * the production pass of 2026-09-29, where Go revised and re-checked a
   * claims table it could never satisfy.
   */
  outcome: boolean;
}

export interface StageFacts {
  /** Any outline version is approved, from the event log as just read. */
  outlineApproved?: boolean;
  outline?: OutlineFacts;
  manuscript?: ManuscriptFacts;
  /** The manuscript this stage reviews, when it is a stage after drafting. */
  reads_manuscript?: ManuscriptBrief;
  evaluationFindings?: EvaluationFacts;
  draft?: DraftFacts;
  review?: ReviewFacts;
  /** Python in this stage's draft that the objective asks to have checked (M3). */
  code?: CodeToCheck;
  /** An Assess stage with nothing judged yet, or items left from a paste (`batchAwaited`). */
  batch?: { offered: boolean; noun: string | null; left?: boolean };
  /** The stage still holds what a curated example prepared for the reader to approve. */
  prepared?: boolean;
  /** An outreach stage: what Go can fill in or write there, and whether the list is still to come (27 Nov). */
  outreach?: OutreachFacts;
  /**
   * The user approved this stage's current version themselves (a reserved approval given on the head):
   * Go does not check, revise or apply findings to it again (L-320, 27 Nov; Sean, museum print job: v8
   * was approved, Go checked it, applied three wording findings, and asked him to approve v9).
   */
  approvedHead?: boolean;
  /** The stage's current version: what a stop raised on it asks about (L-320). */
  headVersionId?: string;
  /**
   * The brief keeps the original as it is until reviewer comments arrive, and none have (L-522, Cobalt Workshop):
   * on the original Go only checks and reports; on the reviewer stage it writes nothing and waits.
   */
  heldForReviewers?: { role: 'original' | 'reviewers'; quote: string };
  /**
   * A stage that closes a round, in a round with nothing new since it began: no change the user made to
   * the brief or facts (L-323, 27 Nov: on "maintain the records and wait for the next update" projects,
   * Go started round after round with nothing to take in, redoing every stage each time).
   */
  roundNothingNew?: boolean;
  /**
   * A reserved approval was given on an earlier version and the stage has changed since: before the user
   * is asked again, the current version is checked and its findings applied (L-320: v8, a repair, was put
   * to him unchecked).
   */
  reapprovalDue?: boolean;
  /** When it was, which sections changed since and which stand as approved (L-342). */
  approvalSections?: ApprovalSections;
}

/**
 * Whether the user changed the brief or facts since the current round began (the last "next round", or
 * the project's start): something for a new round to take in. Go's own reopenings are not new input.
 */
export function newSinceRoundBegan(
  events: readonly Pick<WorkflowEvent, 'type' | 'actor' | 'created_at' | 'payload'>[],
  /** When the round's closing stage was last written: a change before it has been taken in already. */
  closedAt?: string
): boolean {
  const roundAt = [...events].reverse().find((e) => e.payload?.next_round === true)?.created_at ?? events[0]?.created_at ?? '';
  const began = closedAt && closedAt > roundAt ? closedAt : roundAt;
  return events.some(
    (e) => e.type === 'brief_changed' && e.actor === 'user' && e.created_at > began &&
      !e.payload?.presentation_only && !e.payload?.proposed && !e.payload?.made_before_change
  );
}

/**
 * Whether the user's own approval stands on this stage's current version, or was given on an earlier one;
 * and, when earlier, which sections changed since (28 Nov, Sean, Quartz; L-342: "when only the notice
 * changes, ask me to approve the new notice and keep the unrelated approvals in force").
 */
export function approvalOnHead(
  project: Pick<Project, 'manual_checks' | 'manual_check_versions'>,
  stage: Pick<StageDefinition, 'exit_criteria'>,
  versions: readonly { id: string; content?: string | null; version_number?: number }[]
): { approvedHead: boolean; reapprovalDue: boolean; sections?: ApprovalSections } {
  const head = versions.at(-1);
  if (!head) return { approvedHead: false, reapprovalDue: false };
  const ticked = project.manual_checks ?? {};
  const given = project.manual_check_versions ?? {};
  const reserved = stage.exit_criteria.filter((c) => c.check === 'manual' && c.authority !== 'delegable' && ticked[c.id]);
  const onHead = (id: string | undefined) => approvalStandsOn(versions, id, head);
  const reapprovalDue = reserved.some((c) => given[c.id] !== undefined && !onHead(given[c.id]));
  const sections = reapprovalDue ? sectionsSinceApproval(versions, reserved.map((c) => given[c.id]).filter((id): id is string => typeof id === 'string' && !onHead(id))) : undefined;
  return {
    approvedHead: reserved.length > 0 && reserved.every((c) => onHead(given[c.id])),
    reapprovalDue,
    ...(sections ? { sections } : {}),
  };
}


export async function readStageFacts(input: {
  project: Project;
  template: WorkflowTemplate;
  stage: StageDefinition;
  bundles: Record<string, StageArtifactBundle>;
  events: readonly WorkflowEvent[];
  latestEvaluation?: Evaluation | null;
}): Promise<StageFacts> {
  const { project, template, stage, bundles, latestEvaluation } = input;
  const events = [...input.events];
  const facts: StageFacts = { outlineApproved: approvedOutlineVersionId(events) !== null };

  // The stage that holds the outline: Book's Outline stage, or the drafting
  // stage of a workflow whose outline is derived (Research). Reading it only
  // for the `outline` renderer left Go on a Research drafting stage with no
  // outline in sight and no move that could make one (1 Oct, item 4).
  if (outlineStageFor(template)?.id === stage.id) {
    const { artifact, versions, draft } = await loadOutline({ id: project.id, user_id: project.user_id }, stage.id);
    const head = versions.at(-1) ?? null;
    const doc = draft ?? (head ? parseOutlineDocument(head.content) : emptyDocument());
    const approvedIds = new Set(outlineApprovals(events).map((a) => a.outline_version_id));
    facts.outline = {
      artifact,
      doc,
      head,
      headApproved: head ? approvedIds.has(head.id) : false,
      approved: approvedOutlineVersionId(events) !== null,
      namedSections: countNamedSections(doc),
      unsavedDraft: draft !== null,
    };
  }

  if (stage.renderer === 'long_form') {
    const holder = manuscriptArtifactFor(template, stage, bundles);
    if (holder) {
      const [fresh, jobs] = await Promise.all([getArtifact(holder.id), listProjectJobs(project.id)]);
      const artifact = fresh ?? holder;
      const outline = artifact.long_form?.outline ?? [];
      const own = jobs.filter((j) => j.payload?.artifact_id === artifact.id);
      facts.manuscript = {
        artifact,
        holderStageId: artifact.stage_id ?? stage.id,
        outline,
        total: outline.length,
        complete: outline.filter((s) => s.status === 'complete').length,
        jobs: own,
        pendingJobs: pendingJobs(own),
        stopped: stoppedSections(outline, own),
        approvedOutlineVersionId: approvedOutlineVersionId(events),
        brief: revisionBrief(template, stage.id, bundles, projectState(template, events)),
        revisedInStage: revisedCount(outline, own, stage.id),
      };
      void jobBySection; // re-exported helper used by callers; keeps the import honest
    }
  }

  // A stage after drafting reads the chapters. Read fresh for the same reason
  // as above: Revision and Editing rewrite them in place, and the store's
  // bundle can lag that by a render or more. Without this the planner saw an
  // empty review stage and "no data", and marked it stuck for a draft that
  // existed (2 Oct screenshots).
  const source = manuscriptSourceFor(template, stage);
  if (source) {
    // The same read the generator uses, holder found in the database when
    // the page has none (25 Oct).
    const read = await withFreshManuscript(template, stage, bundles, project.id).catch(() => bundles);
    const outline = read[source.id]?.artifact?.long_form?.outline ?? [];
    if (outline.length) {
      const written = outline.filter((s) => (s.content ?? '').trim().length > 0);
      facts.reads_manuscript = {
        holderStageId: source.id,
        holderLabel: source.label,
        outline,
        total: outline.length,
        complete: written.length,
        words: written.reduce((n, s) => n + (s.content ?? '').trim().split(/\s+/).filter(Boolean).length, 0),
      };
    }
  }

  const awaited = batchAwaited(stage, bundles[stage.id]?.versions.at(-1)?.content);
  if (awaited) facts.batch = awaited;
  // The page is judging a paste here (26 Nov, L-284): its first save may not have
  // landed yet, so Go's judging move waits on it rather than asking for a paste.
  if (stage.renderer === 'assess' && assessRunFor(assessKey(project.id, stage.id))?.by === 'page') {
    facts.batch = { offered: true, noun: stage.assess?.item_noun?.trim() || null, left: true };
  }
  if (bundles[stage.id]?.versions.at(-1)?.source_operation === PREPARED_OPERATION) facts.prepared = true;
  if (stage.transitions.loop_to) facts.roundNothingNew = !newSinceRoundBegan(events, bundles[stage.id]?.versions.at(-1)?.created_at);
  const headNow = bundles[stage.id]?.versions.at(-1);
  if (headNow) facts.headVersionId = headNow.id;
  const hold = reviewerHold({
    brief: [project.objective, project.constraints], template, events,
    versions: (id) => bundles[id]?.versions ?? [], facts: project.facts ?? [],
  });
  // The original stays as written for as long as the brief says so, comments or not; the reviewer stage waits only
  // until comments arrive (12 Dec production pass: once the comments were recorded, the original was rewritten).
  if (hold && hold.originalStageId === stage.id && (bundles[stage.id]?.versions.length ?? 0) > 0) facts.heldForReviewers = { role: 'original', quote: hold.quote };
  else if (hold?.waiting && hold.reviewerStageIds.includes(stage.id)) facts.heldForReviewers = { role: 'reviewers', quote: hold.quote };
  const approval = approvalOnHead(project, stage, bundles[stage.id]?.versions ?? []);
  if (approval.approvedHead) facts.approvedHead = true;
  if (approval.reapprovalDue) facts.reapprovalDue = true;
  if (approval.sections) facts.approvalSections = approval.sections;
  if (stage.renderer === 'outreach') {
    // The page filling in the blanks holds the same lock Go's research takes.
    const running = assessRunFor(assessKey(project.id, stage.id))?.by === 'page';
    facts.outreach = outreachFacts({ template, stage, bundles, webOn: project.web_access === 'on', running });
  }

  if (effectiveRenderer(stage) === 'review') {
    const schema = itemSchemaFor(stage);
    const items = parseItems(bundles[stage.id]?.versions.at(-1)?.content) ?? [];
    if (isTriageTable(schema) && items.length) {
      const words = decidedWords(project);
      const split = splitUntriaged(items, schema, words);
      const changesFacts = split.material.filter((i) => Boolean(quotedFact(i.changes, words))).length;
      facts.review = { items, schema, ...split, outcome: false, ...(changesFacts ? { changesFacts } : {}) };
    } else if (items.length) {
      const undecided = items.filter((i) => !isTriaged(i, schema));
      facts.review = { items, schema, routine: [], material: undecided, outcome: true };
    }
  }

  if (stageDrafts(stage) && latestEvaluation && !isFailedEvaluation(latestEvaluation)) {
    const head = bundles[stage.id]?.versions.at(-1);
    const aboutHead = Boolean(head && latestEvaluation.version_id === head.id);
    const off = aboutHead && (latestEvaluation.alignment_score === 'Low' || latestEvaluation.drift_score === 'High');
    const first = latestEvaluation.findings?.[0];
    const says = aboutHead && head ? sharedCheckVerdict(latestEvaluation, head.id, stage) : null;
    const substantive = aboutHead ? (latestEvaluation.findings ?? []).filter((f) => !WORDING_ONLY.test(String(f.category ?? ''))).length : 0;
    facts.evaluationFindings = {
      count: latestEvaluation.findings?.length ?? 0,
      aboutHead,
      // Read from the check itself, not through the move-on gate, which leaves a first stage's completeness
      // out (3 Dec second pass, Maple Hall: a one-stage workflow's only stage is its first, and the card
      // offered "Approve and resume" over "The required Gallery B closure sentence is missing").
      ...(says && /incomplete/.test(says)
        ? { incomplete: says }
        : aboutHead && (latestEvaluation.completeness_status ?? '').toLowerCase() === 'incomplete' && !formatOnly(stage, latestEvaluation.completeness_reason) && !signOffOnly(latestEvaluation.completeness_reason)
          ? { incomplete: `it is incomplete${latestEvaluation.completeness_reason ? ` (${latestEvaluation.completeness_reason.trim().replace(/\.$/, '')})` : ''}` }
          : {}),
      ...(aboutHead && (latestEvaluation.completeness_status ?? '').toLowerCase() === 'blocked' ? { blocked: (latestEvaluation.completeness_reason ?? '').trim() || 'no version can meet the requirements as they stand' } : {}),
      ...(substantive ? { substantive } : {}),
      ...((() => {
        const q = aboutHead ? (latestEvaluation.findings ?? []).find((f) => f.category === QUOTE_DIFFERS) : undefined;
        return q ? { quoteDiffers: q.summary.slice(0, 400) } : {};
      })()),
      ...(latestEvaluation.created_at ? { at: latestEvaluation.created_at } : {}),
      ...(off ? { offObjective: { finding: (first?.summary || latestEvaluation.alignment_explanation || '').slice(0, 400) } } : {}),
      ...(first?.summary ? { first: first.summary.slice(0, 400) } : {}),
    };
  }

  const head = bundles[stage.id]?.versions.at(-1);
  if (stageDrafts(stage) && !rendererHoldsItems(stage.renderer) && head?.content.trim()) {
    facts.draft = draftFacts(head, latestEvaluation, bundles[stage.id]?.versions ?? []);
    const code = codeToCheck(head.content, `${input.project.objective}\n${input.project.constraints ?? ''}`);
    if (code) facts.code = code;
  }

  return facts;
}

/**
 * The exit-criteria context with this stage's entries replaced by what was
 * just read. Pure.
 *
 * The workspace builds its context from the store, which lags the section
 * jobs (they write server-side) and the outline panel's working copy. Go
 * judged "every section is written" and "the outline is approved" from that,
 * while choosing its moves from the fresh read — two answers to one question
 * (1 Oct, item 1: "Go said the drafting artifact was empty while all three
 * chapters had already been written and were visible").
 */
export function contextWithFacts(context: StageContext, stage: StageDefinition, facts: StageFacts): StageContext {
  let next = context;
  if (facts.outlineApproved !== undefined) next = { ...next, outlineApproved: facts.outlineApproved };
  if (facts.manuscript) {
    const m = facts.manuscript;
    next = {
      ...next,
      sections: { ...next.sections, [stage.id]: { total: m.total, complete: m.complete } },
      artifactNonEmpty: {
        ...next.artifactNonEmpty,
        [stage.id]: next.artifactNonEmpty[stage.id] || m.outline.some((s) => (s.content ?? '').trim().length > 0),
      },
    };
  }
  if (facts.outline) {
    next = { ...next, itemCounts: { ...next.itemCounts, [stage.id]: facts.outline.namedSections } };
  }
  return next;
}

/**
 * Read back what a step says it changed. The check itself is pure
 * (outcome.ts `verifyOutcome`); this only fetches.
 */
export async function readOutcomeProof(input: {
  actionKey: string;
  outcome: StepOutcome;
  template: WorkflowTemplate;
  stage: StageDefinition;
  facts: StageFacts;
  loadEvents: () => Promise<readonly WorkflowEvent[]>;
}): Promise<OutcomeProof> {
  const { actionKey, outcome, template, stage, facts } = input;
  const performer = actionFor(actionKey)?.performer;
  const proof: OutcomeProof = {};
  const versionIds = outcome.changes.version_ids ?? [];

  if (performer === 'evaluate') {
    proof.evaluated = versionIds.length > 0 && (await getEvaluation(versionIds[0])) !== null;
    return proof;
  }
  if (versionIds.length) proof.versions = await checkVersions(versionIds);
  if ((performer === 'sections' || (performer === 'recheck' && outcome.changes.sections_written?.length)) && facts.manuscript) {
    const fresh = await getArtifact(facts.manuscript.artifact.id);
    proof.sectionsWithContent = (fresh?.long_form?.outline ?? []).filter((s) => (s.content ?? '').trim()).map((s) => s.id);
  }
  if (performer === 'advance') {
    const state = projectState(template, [...(await input.loadEvents())]);
    proof.stage = {
      currentStageId: state.current_stage_id,
      status: state.stages[stage.id]?.status,
      expectedStageId: stage.transitions.default_next ?? null,
    };
  }
  return proof;
}
