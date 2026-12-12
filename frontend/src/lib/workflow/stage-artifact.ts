/**
 * Structured stage artifacts: JSON inside ArtifactVersion.content.
 *
 * A list stage's items and a review stage's rows do NOT get their own table.
 * They serialise to JSON in the column that already exists, which means
 * versioning a list is versioning its JSON — restore, provenance and the
 * immutability trigger all keep working for free, and a claim table gets the
 * same history a chapter does. The only thing this gives up is querying
 * *inside* items, which nothing does.
 *
 * Everything here is pure. The parse is deliberately forgiving: a version
 * written by an older build, or hand-edited, must render as an empty list a
 * user can fix, never as a thrown exception inside a renderer.
 */

import type { OpenFindingRow, StageDefinition, StageRenderer } from './types';
import { needsPeople } from './human-requirements';

/** One row. Fields beyond id/status/reason are declared by the item schema. */
export interface StageItem {
  id: string;
  /** Review rows only. The triage state; absent means untriaged. */
  status?: string;
  /** Review rows only. Required by some statuses — see ReviewStatus.requiresReason. */
  reason?: string;
  [key: string]: string | undefined;
}

export interface StageItemsDocument {
  kind: 'stage_items';
  items: StageItem[];
}

export interface ItemFieldSpec {
  key: string;
  label: string;
  /** Told to the model, and shown as placeholder text to the user. */
  hint?: string;
  /** A long field renders as a textarea; a short one as an input. */
  long?: boolean;
  max?: number;
  /** The values the field may take; told to the model, and what Go's triage reads risk from (B3). */
  options?: readonly string[];
  /**
   * Only the user fills it; the model is never asked for it and a value it
   * offers is dropped. A DOI is the case: a model asked for one will write one.
   */
  userOnly?: boolean;
}

export interface ReviewStatusOption {
  value: string;
  label: string;
  /** 'accepted' reads as done, 'warn' as outstanding, 'neutral' as neither. */
  tone: 'done' | 'warn' | 'neutral';
  /** Dismissing something must cost a sentence; accepting it need not. */
  requiresReason?: boolean;
  /**
   * A provenance state PromptMaster sets, not a decision the user made: the
   * row still counts as undecided (C3). The user replaces it with a decision.
   */
  decided?: false;
  /** Only a tool can set it — never offered in the dropdown. */
  settable?: false;
  /**
   * The model may set it when the project already tells it the outcome — a
   * run that could not be executed because the data was never provided.
   * Statuses without this are not the model's to claim.
   */
  modelMaySet?: true;
  /**
   * A judgment the draft can already see in its own words ("addressed but not
   * ruled out", "compared with earlier studies only"). The model proposes it
   * with a reason; the row stays undecided until the user confirms it (Sean,
   * 3 Oct: "PromptMaster proposes a status → user confirms or overrides →
   * status becomes authoritative").
   */
  modelMayPropose?: true;
  /** The state every generated row starts in. */
  modelDefault?: true;
  /**
   * Weaker statuses this one includes, for counting rules: a work PromptMaster
   * read and found supporting the row was also retrieved (5 Oct). Counts only;
   * the row carries one status.
   */
  implies?: readonly string[];
  /** One line for the legend under the table. */
  explain?: string;
  /**
   * The status says something was actually carried out — a result recomputed
   * from the data. Only the user, choosing it themselves, or a run that
   * executed may set it: never the model, Go's triage, or a change proposed
   * from the chat (2 Oct, item 12: rows read "Reproduced" over text that said
   * nothing had been recalculated).
   */
  requiresExecution?: true;
  /**
   * A value older rows carry that is no longer offered. It still shows, with
   * its label, on the rows that have it — a stored value that vanished from
   * the schema would read as "Not looked at".
   */
  legacy?: true;
}

export interface StageItemSchema {
  /** Singular noun, used in prompts and in "Add another ___". */
  itemLabel: string;
  fields: ItemFieldSpec[];
  minItems: number;
  maxItems: number;
  /**
   * What the user is being asked to decide, in plain words, shown above the
   * rows (2 Oct, item 13: "I'm not always sure what I am certifying").
   */
  decisionQuestion?: string;
  /** Present for review stages: the per-row triage enum. */
  statuses?: ReviewStatusOption[];
  /**
   * Said above the rows while any of them is still in the model's default
   * state: what that state means for how far the rows can be trusted.
   * `{n}` and `{total}` are filled in.
   */
  defaultStateNote?: string;
  /**
   * The rows name things a public index can be searched for. `field` is what
   * is searched by; a found record sets `status`, fills `linkField` if it is
   * empty, and writes what was found into `recordField`.
   */
  lookup?: {
    field: string; linkField: string; recordField: string; status: string;
    /** What is looked up, plural: "works", "sources". */
    noun: string;
    /** A row in this status names nothing to search for (a claim with no source found). */
    skipStatus?: string;
    /** The rows are works, so a topic search may add the records it finds as new rows. */
    search?: true;
    /** Said of what was not found, when "misremembered" is not the likely reason. */
    notFoundNote?: string;
    /**
     * Once found, PromptMaster reads the source's abstract and judges whether
     * it supports `claimField` (5 Oct: Go verifies what it legitimately can
     * before asking). The two statuses it may set; anything it cannot settle
     * keeps the lookup's status and is the user's.
     */
    verify?: { claimField: string; supports: string; contradicts: string };
  };
  /**
   * The rows are things to be carried out, and a sandbox run that executed
   * can settle one: it sets `status` and writes what the run printed into
   * `field`. Never the model's to set (see `modelMaySet`).
   */
  /**
   * Fields of the row that may already say why, in order of preference. When
   * the user picks a status that needs a reason and has given none, the first
   * that has text is offered as the reason, so nothing is typed twice.
   */
  reasonFrom?: string[];
  execution?: {
    status: string; field: string;
    /** The status of a row whose run could not be made for want of data; it takes the reason the run gave. */
    blocked?: string;
    /** Fields the draft filled in about a run it could not make; emptied when a run settles the row, because they are no longer true. */
    clears?: string[];
    /**
     * The field in which the draft says who can carry the row out (Q1a, Sean
     * 9 Oct: "A missing output alone shouldn't automatically become a request
     * for the user to produce it"). A row PromptMaster can produce that the
     * draft marked not run is work for Go, not a settled row.
     */
    producibleField?: string;
  };
}

// --- the registry -----------------------------------------------------------
//
// Keyed by ARTIFACT KIND, not by workflow. Book's `claim_table` and Research's
// reproduction table are the same shape and share one entry; adding a workflow
// adds data here, never a branch in a component. A kind with no entry falls
// back to a single free-text field, so a template can name an artifact this
// build has never heard of and still render.

/**
 * B3: a machine-readable severity, so Go can tell a routine finding from one
 * that changes the work. "major" is the line: structure, argument or promise.
 */
const SEVERITY_VALUES = ['minor', 'moderate', 'major'] as const;
const SEVERITY_HINT = "One of: minor, moderate, major. 'major' means fixing it changes the structure, the argument or a promise made to the reader";

const TRIAGE: ReviewStatusOption[] = [
  { value: 'accepted', label: 'Accept', tone: 'done' },
  { value: 'deferred', label: 'Defer', tone: 'neutral', requiresReason: true },
  { value: 'rejected', label: 'Reject', tone: 'warn', requiresReason: true },
];

/**
 * The rows of a review stage with no schema of its own (Single Output's
 * Summary): the same three statuses, but Accept and Defer may be proposed from
 * what a row says (6 Oct: "Autonomous stopped at three row-status decisions
 * instead of preparing the repairs"), so under "handle them for me" Go
 * proposes and confirms them. A proposal counts only once confirmed; rejecting
 * a point stays the user's. Triage tables with a severity (critique,
 * continuity) keep TRIAGE: their major findings are the user's (B3).
 */
const REVIEW_ROWS: ReviewStatusOption[] = [
  { value: 'accepted', label: 'Accept', tone: 'done', modelMayPropose: true },
  { value: 'deferred', label: 'Defer', tone: 'neutral', requiresReason: true, modelMayPropose: true },
  { value: 'rejected', label: 'Reject', tone: 'warn', requiresReason: true },
];

const GENERIC_ITEM: StageItemSchema = {
  itemLabel: 'item',
  fields: [{ key: 'text', label: 'Item', long: true, max: 600 }],
  minItems: 1,
  maxItems: 12,
};

export const ITEM_SCHEMAS: Record<string, StageItemSchema> = {
  audience_profile: {
    itemLabel: 'audience segment',
    minItems: 2,
    maxItems: 4,
    fields: [
      { key: 'who', label: 'Who they are', hint: 'One concrete group, not "everyone"', max: 160 },
      { key: 'prior_knowledge', label: 'What they already know', long: true, max: 400 },
      { key: 'what_they_want', label: 'What they want from this', long: true, max: 400 },
    ],
  },

  research_notes: {
    itemLabel: 'claim',
    minItems: 3,
    maxItems: 12,
    fields: [
      { key: 'claim', label: 'Claim', long: true, max: 400 },
      { key: 'source', label: 'Where it comes from', hint: 'A citation, or "assumption"', max: 240 },
      { key: 'confidence', label: 'How sure you are', max: 120 },
    ],
  },

  literature_map: {
    itemLabel: 'work',
    minItems: 3,
    maxItems: 15,
    fields: [
      { key: 'work', label: 'The work', hint: 'Named specifically enough to find again', max: 240 },
      { key: 'finding', label: 'What it established', long: true, max: 400 },
      {
        key: 'relation',
        label: 'How it bears on this question',
        hint: 'Supports, contradicts, neighbours, or supplies the method',
        long: true,
        max: 400,
      },
      { key: 'link', label: 'DOI or link', hint: 'Where you found it — add this when you verify the work yourself', max: 300, userOnly: true },
      { key: 'record', label: 'Record found', hint: 'Filled in when the work is looked up — the title, authors and year the index holds', max: 500, userOnly: true },
    ],
    // 1 Oct, item 12: eleven works recalled from the model's knowledge met
    // "at least three works" and looked exactly like eleven sources. Who
    // established that the work exists is now on the row. "Retrieved" is a
    // search tool's to set: the OpenAlex lookup and topic search (lib/workflow/lookup.ts).
    statuses: [
      {
        value: 'candidate', label: 'Suggested by PromptMaster — not retrieved', tone: 'neutral', decided: false, modelDefault: true,
        explain: 'Recalled from the model\'s knowledge. Nothing was searched or fetched; it may be misremembered or not exist.',
      },
      {
        value: 'retrieved', label: 'Retrieved by PromptMaster', tone: 'done', settable: false,
        explain: 'A record with this title was found in OpenAlex, and its DOI and real title are on the row. Nobody has checked that it says what this row claims.',
      },
      // 5 Oct (Sean): what PromptMaster checked itself is told apart from what
      // the user checked. It reads the abstract, never more, and says so.
      {
        value: 'ai_verified', label: 'AI verified — the abstract supports it', tone: 'done', settable: false, implies: ['retrieved'],
        explain: 'PromptMaster read the work\'s abstract in OpenAlex and it states what this row says; the sentence it relied on is on the row. The full work was not read.',
      },
      {
        value: 'ai_not_supported', label: 'AI checked — the abstract does not support it', tone: 'warn', settable: false, decided: false, implies: ['retrieved'],
        explain: 'PromptMaster read the abstract and it says something else. Correct the row, or check the full work yourself.',
      },
      { value: 'verified', label: 'Human verified', tone: 'done', explain: 'You found the work and checked it says this yourself. Add its DOI or link.' },
    ],
    defaultStateNote:
      '{n} of {total} works were suggested from the model\'s knowledge. They have not been searched for, retrieved or verified — treat them as candidates.',
    lookup: {
      field: 'work', linkField: 'link', recordField: 'record', status: 'retrieved', noun: 'works', search: true,
      verify: { claimField: 'finding', supports: 'ai_verified', contradicts: 'ai_not_supported' },
    },
  },

  // Keyed 'hypotheses' because that is the artifact kind the Research template
  // declares. The registry is keyed by kind, so a near-miss here silently
  // demotes the stage to a single free-text field.
  hypotheses: {
    itemLabel: 'hypothesis',
    minItems: 1,
    maxItems: 6,
    fields: [
      { key: 'statement', label: 'Statement', long: true, max: 400 },
      { key: 'prediction', label: 'What it predicts', long: true, max: 400 },
      {
        key: 'disconfirming_observation',
        label: 'What would show it false',
        hint: 'A hypothesis nothing could falsify is not one',
        long: true,
        max: 400,
      },
    ],
  },

  claim_table: {
    itemLabel: 'claim',
    minItems: 3,
    maxItems: 20,
    fields: [
      { key: 'claim', label: 'Claim', long: true, max: 400 },
      // 13 Oct (production pass on a screenplay): told in words to leave
      // invented story material out, the model listed it as claims anyway.
      // Each row now says what kind of claim it is, and an invented one is
      // settled as fiction in code.
      {
        key: 'kind', label: 'Kind', max: 40, options: ['real world', 'historical setting', 'invented'],
        hint: "One of: 'real world' (a date, institution or real person), 'historical setting' (what a period, place or institution was like), or 'invented' (the work's own character, scene, document or event).",
      },
      { key: 'source', label: 'Source', max: 240 },
      { key: 'where', label: 'Where it appears', max: 160 },
      { key: 'record', label: 'Record found', hint: 'Filled in when the source is looked up — the title, authors and year the index holds', max: 500, userOnly: true },
      { key: 'link', label: 'DOI or link', hint: 'Filled in when the source is looked up', max: 300, userOnly: true },
    ],
    // C3 (Sean, 28 Sep, item 12: "If I personally click Verified, what am I
    // representing?"): who established what is on the row. PromptMaster's
    // states are provenance, not decisions — a candidate source, or none —
    // and the row stays undecided until the author verifies it themselves,
    // marks it unverifiable (an acceptable answer; unexamined is not) or
    // removes it. "Verified by PromptMaster" exists for a source-checking
    // tool to set; none is connected, so nothing carries it today.
    statuses: [
      {
        value: 'verified_by_promptmaster', label: 'Verified by PromptMaster', tone: 'done', settable: false, legacy: true,
        explain: 'Never set; replaced by "AI verified" (6 Oct).',
      },
      {
        value: 'ai_verified', label: 'AI verified — the abstract supports it', tone: 'done', settable: false, implies: ['source_found'],
        explain: 'PromptMaster read the source\'s abstract in OpenAlex and it states this claim; the sentence it relied on is on the row. The full source was not read.',
      },
      {
        value: 'ai_not_supported', label: 'AI checked — the abstract does not support it', tone: 'warn', settable: false, decided: false, implies: ['source_found'],
        explain: 'PromptMaster read the abstract and it says something else. Correct the claim, check the full source yourself, or remove it.',
      },
      {
        value: 'source_found', label: 'Source found by PromptMaster — check it says this', tone: 'neutral', decided: false, settable: false,
        explain: 'A record with the named source\'s title was found in OpenAlex, and its DOI is on the row. Nobody has checked the claim against it; you decide.',
      },
      {
        value: 'candidate_source', label: 'Candidate source — verify it yourself', tone: 'neutral', decided: false,
        explain: 'PromptMaster named where this could be checked. It has not checked it; you decide.',
      },
      {
        value: 'no_source', label: 'No source found yet — your decision', tone: 'neutral', decided: false,
        // 13 Oct (Sean, 12.9): "No source found" read as a status already given.
        explain: 'A search result, not a decision: PromptMaster could not name where to check this. Choose Human verified, Unverifiable, Fiction or Remove.',
      },
      { value: 'verified', label: 'Human verified', tone: 'done', explain: 'You checked the source yourself.' },
      // 13 Oct (Sean, 12.9): invented story material is not an external claim.
      {
        value: 'fiction', label: 'Fiction — not an external claim', tone: 'neutral',
        explain: 'Invented for the story: a character, scene, document or event the work makes up. No outside source could confirm it, and none is needed.',
      },
      { value: 'unverifiable', label: 'Unverifiable', tone: 'neutral', requiresReason: true, explain: 'No source could settle it, and you say why. An acceptable answer.' },
      { value: 'removed', label: 'Remove', tone: 'warn', requiresReason: true, explain: 'The claim should not stand, and you say why.' },
    ],
    // Invented material is not looked up: there is nothing to find (13 Oct).
    // The source a claim names can be searched for like any work. Finding it
    // is not verifying the claim: the row moves to "source found", which
    // still counts as undecided.
    lookup: {
      field: 'source', linkField: 'link', recordField: 'record', status: 'source_found', noun: 'sources', skipStatus: 'no_source',
      verify: { claimField: 'claim', supports: 'ai_verified', contradicts: 'ai_not_supported' },
      notFoundNote: 'The index holds published research; a guide, a website or the author\'s own data will not be in it, and a source can also be misremembered. A detail of a historical setting is rarely settled by a research abstract: check it against a source you trust and mark it Human verified.',
    },
  },

  runs: {
    itemLabel: 'run',
    minItems: 1,
    maxItems: 20,
    fields: [
      { key: 'run', label: 'What was to be done', long: true, max: 400 },
      { key: 'observed', label: 'What actually happened', long: true, max: 400 },
      { key: 'deviation', label: 'Deviation from the plan', long: true, max: 400 },
      {
        key: 'producible_by', label: 'Who can carry it out', max: 160,
        hint:
          'Start with exactly one of: "PromptMaster" — a calculation, simulation, numerical integration, derivation, fit, statistic, comparison or aggregation that code or working can do from what the project states, with no dataset ' +
          '(PromptMaster runs Python with numpy, scipy, sympy, pandas and matplotlib itself, so computing is never a missing tool); ' +
          '"Needs data" — it needs measurements or records the project does not hold; "Needs a person" — it needs people (participants, independent human coders, an expert panel); ' +
          '"Needs a tool" — it needs a physical instrument, a laboratory, or software or network access the sandbox does not have. Then a dash and the reason in a few words.',
      },
    ],
    // A run that was not done is fine; a run that vanishes between the method
    // and the results is not — so "not run" costs a sentence.
    statuses: [
      { value: 'completed', label: 'Completed', tone: 'done', explain: 'It was carried out as planned, and the result is in the row.' },
      { value: 'deviated', label: 'Deviated', tone: 'neutral', requiresReason: true, explain: 'It was carried out, but not as planned. Say what changed.' },
      // The one outcome the draft can know: nothing ran because what it
      // needed was never provided. "Completed" is never the model's to say.
      {
        value: 'not_run', label: 'Not run', tone: 'warn', requiresReason: true, modelMaySet: true,
        explain: 'It was not carried out. Say why — for example, the data it needed was not provided.',
      },
      // 8 Oct (Sean's sequence test): three proof-and-check cycles were done
      // in full by derivation, and the report called every one "not run"
      // because only code counted. A derivation or hand calculation from what
      // the objective supplies is carried out; the working is the evidence.
      // 9 Oct (Q1a): "by hand" read as a person's work when the model did the
      // derivation. It says what it is: derived, and not executed as code.
      {
        value: 'worked_by_hand', label: 'Derived (not executed)', tone: 'done', modelMaySet: true,
        explain: 'Carried out by derivation or calculation written out from what the project supplies — not executed as code, and no data needed. Put the working, or where it is, in "What actually happened".',
      },
    ],
    decisionQuestion: 'For each planned run: was it carried out, and what happened? A run that was not done needs a reason, not silence.',
    // …but a run that really executed in the sandbox is.
    execution: { status: 'completed', field: 'observed', blocked: 'not_run', clears: ['deviation'], producibleField: 'producible_by' },
    // The planned row often already says why it cannot run ("Needs data — …");
    // marking it Not run asked for that again (Sean, 10 Oct, email 6.9).
    reasonFrom: ['deviation', 'observed', 'producible_by'],
  },

  alternatives: {
    itemLabel: 'alternative explanation',
    minItems: 2,
    maxItems: 12,
    fields: [
      {
        key: 'explanation',
        label: 'The rival explanation',
        hint: 'In the form its own advocate would recognise',
        long: true,
        max: 400,
      },
      { key: 'why_plausible', label: 'What makes it plausible here', long: true, max: 400 },
      { key: 'how_addressed', label: 'What rules it out', long: true, max: 400 },
    ],
    // Left open is an acceptable outcome. Left unmentioned is not, which is
    // why there is no status meaning "not considered".
    statuses: [
      { value: 'ruled_out', label: 'Ruled out', tone: 'done', modelMayPropose: true, explain: 'The evidence shows this explanation does not hold.' },
      { value: 'addressed', label: 'Addressed', tone: 'done', modelMayPropose: true, explain: 'It has been dealt with in the work, though not excluded outright.' },
      { value: 'left_open', label: 'Left open', tone: 'neutral', requiresReason: true, modelMayPropose: true, explain: 'It could still be true. Say why it is being left.' },
    ],
    decisionQuestion: 'For each rival explanation: has the evidence ruled it out, has the work dealt with it, or is it still open?',
    reasonFrom: ['how_addressed'],
  },

  validation_table: {
    itemLabel: 'result',
    minItems: 1,
    maxItems: 20,
    fields: [
      { key: 'result', label: 'The result', hint: "In the analysis's own terms", long: true, max: 400 },
      {
        key: 'attempt', label: 'What was done to validate it',
        hint: 'Say exactly which: recalculated from the data, compared with earlier studies or records, or only checked for consistency. If nothing was done, say so',
        long: true, max: 400,
      },
      { key: 'notes', label: 'What came back', long: true, max: 400 },
    ],
    decisionQuestion:
      'For each result: how was it checked, and do you accept it as sufficiently supported to move forward? Pick the status that says what was actually done.',
    // Not attempted is honest; unexamined is not. There is no status that lets
    // "we did not check" read as "it held" — and, since 2 Oct, none that lets
    // "it agrees with earlier studies" read as "we reproduced it". A run on record that re-ran a result sets it
    // (`execution`, L-508): the client's Aster Exact Threshold said "independently reproduced" in its narrative while
    // every row read "Supported by prior evidence", because nothing could set the row.
    execution: { status: 'independently_reproduced', field: 'notes', blocked: 'not_attempted' },
    statuses: [
      {
        value: 'independently_reproduced', label: 'Independently reproduced', tone: 'done', requiresExecution: true,
        explain: 'The result was recalculated or re-run from the data and came out the same. Set by you, or by a run on record that re-ran it; PromptMaster\'s own judgement never sets it.',
      },
      {
        value: 'supported_by_prior', label: 'Supported by prior evidence', tone: 'done', modelMayPropose: true,
        explain: 'It agrees with earlier studies or records. Nothing was recalculated.',
      },
      {
        value: 'consistency_check', label: 'Consistency check only', tone: 'neutral', modelMayPropose: true,
        explain: 'It fits with the rest of this work. That is not an independent test.',
      },
      {
        value: 'not_reproduced', label: 'Not reproduced', tone: 'warn', requiresReason: true,
        explain: 'A re-run or recalculation gave a different answer. Say what differed.',
      },
      {
        value: 'not_attempted', label: 'Not attempted', tone: 'neutral', requiresReason: true, modelMaySet: true,
        explain: 'No validation was tried. Say why.',
      },
      {
        value: 'reproduced', label: 'Reproduced — kind not recorded', tone: 'neutral', legacy: true,
        explain: 'Set before the kinds of validation were told apart. Choose which of the above it was.',
      },
    ],
    reasonFrom: ['attempt', 'notes'],
  },

  continuity_findings: {
    itemLabel: 'finding',
    minItems: 1,
    maxItems: 15,
    fields: [
      { key: 'finding', label: 'What is wrong', long: true, max: 400 },
      { key: 'where', label: 'Where', max: 200 },
      { key: 'severity', label: 'Severity', hint: SEVERITY_HINT, options: SEVERITY_VALUES, max: 80 },
    ],
    statuses: TRIAGE,
  },

  // Exploration (3 Oct call): each claim of the round put to a test — a
  // thought experiment, a limiting case, a known result. Whether it held is
  // the user's call; the model proposes the tests.
  exploration_tests: {
    itemLabel: 'test',
    minItems: 2,
    maxItems: 8,
    fields: [
      { key: 'claim', label: 'Claim', long: true, max: 300 },
      { key: 'test', label: 'How to test it', long: true, max: 400 },
      { key: 'expected', label: 'What would show it wrong', long: true, max: 300 },
    ],
    statuses: [
      { value: 'holds', label: 'Holds up', tone: 'done' },
      { value: 'open', label: 'Still open', tone: 'neutral', requiresReason: true },
      { value: 'fails', label: 'Breaks', tone: 'warn', requiresReason: true },
    ],
  },

  critique_report: {
    itemLabel: 'finding',
    minItems: 3,
    maxItems: 12,
    fields: [
      { key: 'finding', label: 'Finding', long: true, max: 400 },
      { key: 'why_it_matters', label: 'Why it matters', long: true, max: 400 },
      { key: 'suggested_change', label: 'Suggested change', long: true, max: 400 },
      { key: 'severity', label: 'Severity', hint: SEVERITY_HINT, options: SEVERITY_VALUES, max: 80 },
    ],
    statuses: TRIAGE,
  },

  final_evaluation: {
    itemLabel: 'open item',
    // Nothing open is the good outcome: an empty table is a valid draft here.
    minItems: 0,
    maxItems: 12,
    fields: [
      { key: 'item', label: 'Item', long: true, max: 400 },
      { key: 'where', label: 'Where it stands', max: 240 },
    ],
    statuses: [
      { value: 'accepted', label: 'Settled', tone: 'done', modelMayPropose: true, explain: 'Resolved; nothing more is needed.' },
      {
        value: 'deferred', label: 'Carry forward', tone: 'neutral', requiresReason: true, modelMayPropose: true,
        explain: 'Left unresolved, and listed with the finished work — on the finished page and at the end of the exported document — as an open issue and next step.',
      },
    ],
    // 3 Oct: "10 still to resolve" read as "do not finish yet". Open items
    // are findings, and marking them does not block finishing.
    decisionQuestion: 'For each open item: is it settled, or should it be carried forward as an open issue with the finished work? Marking them is optional and does not block finishing.',
    reasonFrom: ['where'],
  },

  // An Assess stage's table (25 Oct): each pasted item, judged. The verdict is
  // a level of the scale the document carries (`lib/workflow/assess.ts`); no
  // statuses, so nothing here is triage and nothing blocks on deciding rows.
  assessments: {
    itemLabel: 'item',
    minItems: 0,
    maxItems: 1000,
    fields: [
      { key: 'subject', label: 'Item', max: 120 },
      { key: 'verdict', label: 'Verdict', max: 40 },
      { key: 'rationale', label: 'Why', long: true, max: 800 },
      { key: 'evidence', label: 'Evidence', long: true, max: 600 },
      { key: 'gaps', label: 'Not stated', long: true, max: 400 },
    ],
  },
  // Outreach (Sean, 26 Nov). A contact is ready to write to, waits on the user's decision,
  // or is skipped with a reason; nothing else counts as decided.
  outreach_contacts: {
    itemLabel: 'contact',
    minItems: 0,
    maxItems: 2000,
    fields: [
      { key: 'company', label: 'Company', max: 160 },
      { key: 'name', label: 'Person', max: 160 },
      { key: 'role', label: 'Role', max: 160 },
      { key: 'email', label: 'Email', max: 320 },
      { key: 'detail', label: 'About their work', long: true, max: 600 },
    ],
    statuses: [
      { value: 'ready', label: 'Ready', tone: 'done' },
      { value: 'decide', label: 'Needs you', tone: 'warn', decided: false },
      { value: 'skip', label: 'Skipped', tone: 'neutral', requiresReason: true },
    ],
  },
  // One email per contact: approved by the user (the exact version), or set aside with a reason.
  outreach_drafts: {
    itemLabel: 'email',
    minItems: 0,
    maxItems: 2000,
    fields: [
      { key: 'to', label: 'To', max: 320 },
      { key: 'subject', label: 'Subject', max: 200 },
      { key: 'body', label: 'Email', long: true, max: 8000 },
    ],
    statuses: [
      { value: 'approved', label: 'Approved', tone: 'done' },
      { value: 'set_aside', label: 'Set aside', tone: 'neutral', requiresReason: true },
    ],
  },
};

/** The primary artifact kind a stage produces, if it declares one. */
export function primaryArtifactKind(stage: StageDefinition): string | null {
  const spec =
    stage.expected_artifacts.find((a) => a.primary) ?? stage.expected_artifacts[0] ?? null;
  return spec?.kind ?? null;
}

/**
 * The item shape for a stage.
 *
 * Review stages always get a status enum even when their kind is unknown,
 * because a review stage without one cannot satisfy `every_item_has_status`
 * and would strand the user.
 */
export function itemSchemaFor(stage: StageDefinition): StageItemSchema {
  const kind = primaryArtifactKind(stage);
  const found = kind ? ITEM_SCHEMAS[kind] : undefined;
  if (found) return found;
  if (effectiveRenderer(stage) === 'review') return { ...GENERIC_ITEM, statuses: REVIEW_ROWS };
  return GENERIC_ITEM;
}

// --- serialisation ----------------------------------------------------------

export function serializeItems(items: StageItem[]): string {
  const doc: StageItemsDocument = { kind: 'stage_items', items };
  return JSON.stringify(doc, null, 2);
}

/**
 * Read items back out of a version's content.
 *
 * Returns null — not [] — when the content is not an item document, so callers
 * can tell "a prose version" apart from "a list stage with nothing in it".
 */
export function parseItems(content: string | null | undefined): StageItem[] | null {
  if (!content) return null;
  const trimmed = content.trim();
  if (!trimmed.startsWith('{')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;

  const raw = (parsed as { items?: unknown }).items;
  if (!Array.isArray(raw)) return null;

  const items: StageItem[] = [];
  for (const row of raw) {
    // A malformed row is dropped rather than rendered as `undefined` fields.
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const entry: StageItem = { id: '' };
    for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
      if (value === null || value === undefined) continue;
      entry[key] = typeof value === 'string' ? value : String(value);
    }
    if (!entry.id) entry.id = newItemId();
    items.push(entry);
  }
  return items;
}

let counter = 0;
/** Stable enough for a React key and a row target; not a security boundary. */
export function newItemId(): string {
  counter += 1;
  return `i${Date.now().toString(36)}${counter.toString(36)}`;
}

export function emptyItem(schema: StageItemSchema): StageItem {
  const item: StageItem = { id: newItemId() };
  for (const field of schema.fields) item[field.key] = '';
  return item;
}

/** True when a row carries no text in any declared field. */
export function isBlankItem(item: StageItem, schema: StageItemSchema): boolean {
  return schema.fields.every((f) => !(item[f.key] ?? '').trim());
}

/**
 * The statuses anything other than the user's own choice may set: what the
 * model, Go's triage and a change proposed from the chat are offered.
 */
export function proposableStatuses(schema: StageItemSchema): ReviewStatusOption[] {
  return (schema.statuses ?? []).filter((s) => s.settable !== false && s.decided !== false && !s.requiresExecution && !s.legacy);
}

export function statusOption(
  schema: StageItemSchema,
  value: string | undefined
): ReviewStatusOption | undefined {
  if (!value) return undefined;
  return schema.statuses?.find((s) => s.value === value);
}

/** The row carries a status PromptMaster proposed and the user has not yet confirmed. */
export function isProposed(item: StageItem): boolean {
  return item.status_source === 'proposed' && Boolean(item.status);
}

/** Rows whose proposed status can be confirmed as it stands (it is offered, and has its reason). */
export function confirmableProposals(items: readonly StageItem[], schema: StageItemSchema): StageItem[] {
  return items.filter((i) => isProposed(i) && isTriaged({ ...i, status_source: 'user' }, schema));
}

/**
 * The new rows differ from the old only in proposals confirmed — the same
 * rows, the same text, the same statuses, with `status_source` moved from
 * "proposed" to the user's or the policy's (L-66, 9 Oct). Nothing a later
 * stage read has changed, so a save like this reopens nothing after it.
 */
export function onlyConfirmsProposals(before: string | null | undefined, after: string | null | undefined): boolean {
  const a = parseItems(before);
  const b = parseItems(after);
  if (!a || !b || a.length !== b.length || a.length === 0) return false;
  let confirmed = 0;
  for (let i = 0; i < a.length; i += 1) {
    const { status_source: was, ...restA } = a[i];
    const { status_source: now, ...restB } = b[i];
    if (JSON.stringify(restA) !== JSON.stringify(restB)) return false;
    if (was === now) continue;
    if (was !== 'proposed' || (now !== 'user' && now !== 'policy')) return false;
    confirmed += 1;
  }
  return confirmed > 0;
}

/** Confirm every proposal that can stand as it is: the status becomes the user's. */
export function confirmProposals(items: readonly StageItem[], schema: StageItemSchema): StageItem[] {
  const ok = new Set(confirmableProposals(items, schema).map((i) => i.id));
  return items.map((i) => (ok.has(i.id) ? { ...i, status_source: 'user' } : i));
}

/**
 * A row is triaged when it has a status and, where that status demands one, a
 * reason. "Rejected because" is a decision; "rejected" on its own is a shrug,
 * and six months later nobody can tell them apart.
 */
/** Wording that says a requirement is not met: missing, not run, contradicted, incomplete. */
const UNMET =
  /\b(missing(?![-‑]\w)|omit(?:s|ted)?|absent|not (?:included|present|shown|preserved|run|met|proved|proven|answered|reflected|reached|carried|recorded|verified|done)|incomplete|contradict\w*|inconsisten\w*|unresolved|unmet|lacks?|does not (?:contain|include|meet|satisfy|state|show|reflect|match))\b/i;

/**
 * Rows deferred or carried forward that say an objective requirement is
 * unmet: a major finding, or one worded as something missing or contradicted
 * (C2, 8 Oct). The sequence test's final review found the proofs missing from
 * the report; the rows were carried forward, and Go declared the objective
 * met. A carried-forward note about polish is not one of these.
 */
export function carriedForwardUnmet(items: readonly StageItem[], schema: StageItemSchema, optional = false): string[] {
  return carriedRows(items, schema, optional).map((i) => {
    const text = rowText(i);
    return text.length > 600 ? `${text.slice(0, 599).trimEnd()}…` : text;
  });
}

/** What the user's own answer settled (`settled-rows.ts`), or a later fact replaced (`superseded-rows.ts`). */
const closedSince = (i: StageItem) => Boolean(i.settled_by?.trim() || i.superseded_by?.trim());

/**
 * The rows `carriedForwardUnmet` names, as rows (12 Nov): a stop shows each
 * with the note recorded on it, and a check reads that note. A row the user's
 * answer settled, or one a later fact replaced, is not carried: it no longer
 * says anything is unmet.
 */
export function carriedRows(items: readonly StageItem[], schema: StageItemSchema, optional = false): StageItem[] {
  return items
    .filter((i) => i.status === 'deferred' && isTriaged(i, schema) && !closedSince(i))
    // On a table whose rows do not block finishing (Final review's open items:
    // "marking them does not block finishing"), only a major finding does (12 Oct).
    .filter((i) => (optional ? i.severity === 'major' : deferralBlocks(i, schema)));
}

/** A carried row's wording for a stop or a check: what it says, less its bookkeeping. */
export const carriedText = (i: StageItem): string => rowText(i);

/**
 * Rows deferred that do not hold "Objective met" up, with the reason given
 * for deferring each: the finish message lists them and says why they do
 * not block (Sean, 10 Oct, 6.6: deferred rows must be named, not silently
 * counted as resolved).
 */
export function deferredNotBlocking(items: readonly StageItem[], schema: StageItemSchema, optional = false): { row: string; reason: string; settled?: string; superseded?: string }[] {
  return items
    .filter((i) => i.status === 'deferred' && isTriaged(i, schema))
    // A row the user's answer settled is named here with that answer, not counted as open.
    .filter((i) => closedSince(i) || !(optional ? i.severity === 'major' : deferralBlocks(i, schema)))
    // A settled row is named with the words that settled it: its note may be an older one
    // that only postponed it (12 Nov, production pass).
    .map((i) => ({
      row: rowText(i).slice(0, 160), reason: (i.reason ?? '').trim().slice(0, 200),
      // A row the text no longer bears out is named with that, not with the note that once deferred it
      // (8 Dec, production, a two-scene book: "The key is in two places…" was finished as "deferred because
      // Carried forward: a newer fix…", though Critique had recorded it as no longer applying to Editing v4).
      ...(i.settled_by?.trim()
        ? { settled: i.settled_by.trim().slice(0, 200) }
        : i.superseded_by?.trim()
        ? { superseded: i.superseded_by.trim().slice(0, 200) }
        : {}),
    }));
}

/**
 * Whether a deferred row still says the objective is unmet. A major finding
 * does, and so does one worded as something missing or contradicted — unless
 * it was a minor or moderate finding deferred under the user's routine-decision
 * policy: that is a decision the user delegated, and it is recorded, not
 * re-asked (12 Oct; Sean: a wording finding marked "Defer — confirmed under
 * your routine-decision policy" still stopped Go).
 */
function deferralBlocks(i: StageItem, schema: StageItemSchema): boolean {
  if (positiveVerdict(i)) return false;
  if (i.severity === 'major') return true;
  // A minor finding PromptMaster deferred is as routine as one deferred under
  // the user's policy (18 Oct, Sean, Summit: "The pack is practically usable…
  // No change required" was carried forward as unmet).
  const routine =
    (i.status_source === 'policy' && (i.severity === 'minor' || i.severity === 'moderate')) ||
    (i.status_source === 'model' && i.severity === 'minor');
  return !routine && UNMET.test(problemText(i, schema));
}

/**
 * A row that reports nothing wrong: "Accept: …" with no caveat, or a suggested
 * change of "No change required". It is a finding that something holds, and
 * is never an unmet requirement however it is filed (18 Oct, Sean, Summit).
 */
export function positiveVerdict(i: StageItem): boolean {
  const finding = (i.finding ?? '').trim();
  const change = (i.suggested_change ?? '').trim();
  if (/^no changes? (?:is |are )?(?:required|needed)\b/i.test(change) || /^none(?: required| needed)?\.?$/i.test(change)) return true;
  if (/^accept(?:ed)?\s*[:.—–-]/i.test(finding) && !/\b(?:caveat|but|however|except)\b/i.test(finding.slice(0, 80))) return true;
  // A closing review's row is its `item` (L-479, the client's Amber Compass: "The departure is now completed on the
  // page", "The closing image is no longer doubled" were carried forward as fixes still to make).
  return reportsFixed((i.item ?? '').trim());
}

/**
 * The ids of rows a later row of the same table says it replaces or closes ("Replaces r12's open check",
 * "closes the work r7 records as open"). 8 Dec, production, a two-scene book: Final review's handoff listed
 * "Accepted finding i13 is not applied" and "'Callow Street' … was never checked" as open, below the rows
 * that recorded the cut made and the street renamed, each naming the row it closed.
 */
export function replacedByLaterRows(items: readonly StageItem[]): Set<string> {
  const out = new Set<string>();
  items.forEach((row, i) => {
    const said = [row.item, row.where, row.finding, row.text].filter((x): x is string => typeof x === 'string').join(' ');
    for (const m of said.matchAll(/\b(?:replaces|supersedes|closes)\b[^.;\n]{0,60}?\b([a-z]{1,3}\d{1,4})\b/gi)) {
      const earlier = items.slice(0, i).find((r) => (r.id ?? '').toLowerCase() === m[1].toLowerCase());
      if (earlier?.id) out.add(earlier.id);
    }
  });
  return out;
}

/**
 * A row whose opening sentence reports a fix that is now in the text: "is now in the text", "now completed",
 * "no longer doubled", "now points to the right place". Never one that says something is still missing, not
 * applied, open or still to check.
 */
export function reportsFixed(text: string): boolean {
  const first = text.split(/(?<=[.!?])\s+(?=[A-Z"“])/)[0] ?? '';
  if (!first || first.length > 240) return false;
  if (/\b(?:not|still|must|should|needs?|remains?|open|missing|yet|unless|but|however|except|no review|nobody|none)\b/i.test(first)) return false;
  // A requirement reported met: "No real places: met." (8 Dec, production, a two-scene book).
  if (/^[^:]{2,120}:\s*(?:met|satisfied)\.?$/i.test(first.trim())) return true;
  return /\b(?:is|are|now)\s+(?:now\s+)?(?:resolved|completed?|fixed|applied|made|in the text|in place|correct(?:ed)?|consistent)\b|\bno longer\s+(?:doubled|repeated|duplicated|present|in the text|there|says?|states?|appears?)\b|\bnow points to the right\b|\bnow (?:reads|matches)\b/i.test(first);
}

/**
 * What the row says is wrong: its first field (the finding, the item), not
 * every field. "Add it to the missing-data register" in a suggested change is
 * not the row saying something is missing (18 Oct, Summit).
 */
function problemText(i: StageItem, schema: StageItemSchema): string {
  const key = schema.fields.find((f) => f.key !== 'severity')?.key;
  const text = key ? (i[key] ?? '').trim() : '';
  return text || rowText(i);
}

/**
 * Rows not yet decided (or only proposed) that say a requirement is unmet. On
 * a table labelled optional these still hold up "Objective met": the label
 * says the rows need no decision, not that a missing proof does not matter.
 */
export function openUnmet(items: readonly StageItem[], schema: StageItemSchema): number {
  return items.filter((i) => (!isTriaged(i, schema) || i.status_source === 'proposed') && !positiveVerdict(i) && (i.severity === 'major' || UNMET.test(problemText(i, schema)))).length;
}

/**
 * The rows nobody has decided, worded as the table words them: id, what is
 * wrong, severity and the suggested change. Proposed rows are included with
 * the status PromptMaster proposed — they are not decided until confirmed.
 * Long text is clipped so a prompt or a stop message stays short.
 */
export function openFindingRows(items: readonly StageItem[], schema: StageItemSchema, max = 8): OpenFindingRow[] {
  const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
  return items
    .filter((i) => !isTriaged(i, schema))
    .slice(0, max)
    .map((i) => {
      const row: OpenFindingRow = { id: i.id, text: clip(problemText(i, schema), 400) };
      if (i.severity?.trim()) row.severity = i.severity.trim();
      const change = (i.suggested_change ?? '').trim();
      if (change) row.suggested_change = clip(change, 300);
      if (isProposed(i)) row.proposed = i.status;
      return row;
    });
}

/**
 * One row decided by the user, from wherever they decided it — the table, or
 * Go's stop on a later stage that names it (1 Nov). The row is theirs from
 * then on; a status that needs a reason gets the one given, else the row's own.
 */
export function decideRow(items: readonly StageItem[], id: string, status: string, reason?: string): StageItem[] {
  return items.map((r) => {
    if (r.id !== id) return r;
    const next: StageItem = { ...r, status, status_source: 'user' };
    if (reason?.trim()) next.reason = reason.trim();
    return next;
  });
}

function rowText(item: StageItem): string {
  return Object.entries(item)
    .filter(([key, value]) => !['id', 'status', 'reason', 'status_source', 'status_history', 'severity', 'superseded_by', 'settled_by', 'settled_source', 'settled_ref'].includes(key) && typeof value === 'string' && value.trim())
    .map(([, value]) => String(value).trim())
    .join(' — ');
}

export type Producer = 'promptmaster' | 'needs_data' | 'needs_human' | 'needs_tool';

const COMPUTATION = /\b(?:numerical(?:ly)?|integrat\w*|simulat\w*|comput\w*|calculat\w*|solv\w*|code|python|script|ode|lyapunov|fft|fit(?:ting)?|statistic\w*|monte carlo|sweep)\b/;
const INSTRUMENT = /\b(?:instrument\w*|laborator\w*|lab|apparatus|sensor|oscilloscope|camera|telescope|microscope|hardware|internet|network|web access|api key|licen[cs]e\w*|matlab|mathematica|gpu)\b/;

/** Who the draft said can carry the row out; null when it did not say, or the table has no such field. */
export function producibleBy(item: StageItem, schema: StageItemSchema): Producer | null {
  const field = schema.execution?.producibleField;
  const text = field ? (item[field] ?? '').trim().toLowerCase() : '';
  if (!text) return null;
  // Q3b: a run that names work only people can do needs them, whatever the
  // draft says — no AI pass stands in for independent human coders.
  if (needsPeople(schema.fields.map((f) => item[f.key] ?? '').join(' '))) return 'needs_human';
  if (/^promptmaster\b/.test(text)) return 'promptmaster';
  if (/^needs (a )?(person|people|human)/.test(text)) return 'needs_human';
  // 9 Oct (production replay): "Needs a tool — numerical integration of 61
  // trajectories" left a whole Experiment unrun. Computing is the sandbox's
  // job; a tool the reason names only as computation is PromptMaster's.
  if (/^needs (a )?tool/.test(text)) return COMPUTATION.test(text) && !INSTRUMENT.test(text) ? 'promptmaster' : 'needs_tool';
  if (/^needs (some )?data/.test(text)) return 'needs_data';
  return null;
}

/**
 * A row PromptMaster can carry out that only the draft has called "not run":
 * Go tries it before the table counts as settled. A run that was tried, or a
 * status the user set, settles it as before.
 */
export function awaitsAttempt(item: StageItem, schema: StageItemSchema, hasData = false): boolean {
  const execution = schema.execution;
  if (!execution?.producibleField) return false;
  const by = producibleBy(item, schema);
  // A row the draft left "not run" for want of data is PromptMaster's once the project holds a data file (L-508,
  // 12 Dec pass: Go asked for the queue log, the user attached it, and Go moved past the table with no run, saying
  // none of its moves ran code, because the "Needs data" rows already counted as decided).
  if (by !== 'promptmaster' && !(hasData && by === 'needs_data')) return false;
  return !item.status || (item.status === execution.blocked && item.status_source === 'model');
}

export function isTriaged(item: StageItem, schema: StageItemSchema, hasData = false): boolean {
  // A row set aside as no longer applying, with the words that show it, is history: nothing is left to decide
  // (L-479, a test book on 8 Dec: a major finding about a passage the user's answer had cut stayed open, and Go
  // asked the user whether it "counts as resolved" until its repeat guard stopped the run).
  if (item.superseded_by?.trim()) return true;
  // PromptMaster's proposal is not the user's decision until they confirm it.
  if (isProposed(item)) return false;
  if (awaitsAttempt(item, schema, hasData)) return false;
  const option = statusOption(schema, item.status);
  if (!option) return false;
  if (option.decided === false) return false;
  if (option.requiresReason) return (item.reason ?? '').trim().length > 0;
  return true;
}

/**
 * The renderer a stage is actually drawn with.
 *
 * A `list` stage that carries an `every_item_has_status` criterion is drawn as
 * `review`, because only the review renderer has a status control and the
 * criterion is otherwise unsatisfiable. Research v1's Experiment and
 * Alternatives stages were authored that way; v2 fixed the template, but
 * published versions are immutable and projects pinned to v1 were stranded at
 * "10 still unresolved" with no way to resolve anything. Decided by the
 * stage's own criteria, never by which workflow it belongs to.
 */
export function effectiveRenderer(stage: StageDefinition): StageRenderer {
  if (
    stage.renderer === 'list' &&
    stage.exit_criteria.some((c) => c.rule?.type === 'every_item_has_status')
  ) {
    return 'review';
  }
  return stage.renderer;
}

/**
 * Whether the model drafts this stage's artifact through the stage renderer.
 *
 * False for a checkpoint stage that produces nothing (Book's Outline approval,
 * whose only job is to confirm the outline) and for stages that draft through
 * their own panel (the outline editor, long-form drafting). A checkpoint used
 * to auto-draft "items", fail with "The draft came back empty", and offer
 * "Draft the items" on a stage with nothing to draft.
 */
/**
 * A list or review stage's rows as text a reader (or the side chat's model)
 * can follow, instead of the JSON the version column holds (C7). Prose
 * content is returned as it is.
 */
export function stageContentForChat(schema: StageItemSchema, content: string | null | undefined): string {
  const items = parseItems(content);
  if (!items) return content ?? '';
  if (items.length === 0) return '';
  return items
    .map((item, i) => {
      const fields = schema.fields
        .map((f) => ({ label: f.label, value: (item[f.key] ?? '').trim() }))
        .filter((f) => f.value)
        .map((f) => `${f.label}: ${f.value}`);
      const status = statusOption(schema, item.status)?.label;
      const reason = (item.reason ?? '').trim();
      const proposed = isProposed(item) ? 'proposed by PromptMaster, not yet confirmed: ' : '';
      return `${i + 1}. ${fields.join(' — ')}${status ? ` [${proposed}${status}${reason ? `: ${reason}` : ''}]` : ''}`;
    })
    .join('\n');
}

export function stageDrafts(stage: StageDefinition): boolean {
  // An Assess stage is filled by what the user pastes, a batch at a time.
  // An Outreach stage is filled from the list the user brings and its own buttons, never by a stage draft.
  if (stage.renderer === 'outline' || stage.renderer === 'long_form' || stage.renderer === 'assess' || stage.renderer === 'outreach') return false;
  return stage.expected_artifacts.length > 0;
}

/** Which renderers store their artifact as items rather than as prose. */
export function rendererHoldsItems(renderer: StageRenderer): boolean {
  return renderer === 'list' || renderer === 'review' || renderer === 'assess' || renderer === 'outreach';
}

// 25 Oct (Sean: "Reproduced" in the dropdown, "not reproduced" in the text):
// "has not yet been reproduced", "no recalculation was performed" and
// "nothing was recalculated" slipped past the first version of this.
const SAYS_NOT_REPRODUCED = new RegExp([
  String.raw`\b(?:not|never)\s+(?:yet\s+)?(?:been\s+)?(?:independently\s+)?(?:reproduced|replicated|re-?run|recalculated|re-?computed|re-?derived)\b`,
  String.raw`\bcould\s*n[o']t\s+(?:be\s+)?(?:reproduc|replicat)\w*`,
  String.raw`\bwithout\s+(?:reproducing|re-?running|recalculating)\b`,
  String.raw`\bno\s+(?:independent\s+)?(?:reproduction|replication|recalculation|re-?computation|re-?run)\b`,
  String.raw`\bnothing\s+(?:was\s+)?(?:reproduced|replicated|recalculated|re-?run)\b`,
  String.raw`\b(?:unreproduced|not\s+reproducible|failed\s+to\s+(?:reproduce|replicate))\b`,
].join('|'), 'i');

/** The row's own text says the result was not reproduced. */
export function saysNotReproduced(item: StageItem): boolean {
  return Object.entries(item).some(([k, v]) => k !== 'status' && k !== 'status_source' && typeof v === 'string' && SAYS_NOT_REPRODUCED.test(v));
}

/**
 * The row's own words contradict its status: "Reproduced" on a row that says
 * it was not reproduced (Sean, 10 Oct, email 6.9). Pure; the row is flagged,
 * not changed — the status is the user's.
 */
export function statusContradictsRow(item: StageItem): string | null {
  if (item.status !== 'independently_reproduced' && item.status !== 'reproduced') return null;
  return saysNotReproduced(item) ? 'This row says it was not reproduced, but its status says it was. Check which is right.' : null;
}

const PENDING_RESEARCH = /\bcould not be (?:read|retrieved|opened|accessed|checked)(?: in full)?\b|\bnot (?:in|among) the saved (?:sources|material|text|record)\b|\b(?:retrieve|obtain|fetch|get) the full (?:text|pdf|paper|report|article|dataset|description|record)\b|\bfull (?:text|pdf|paper) (?:is |was )?not (?:available|saved|in the project)\b|\bthe saved (?:text|record|source) is (?:only )?(?:a )?(?:short )?(?:excerpt|abstract|snippet)\b/i;

/**
 * A finding that only says a source could not be read in full and has to be
 * retrieved (17 Nov). Sean, Hidden Innovation: six such source checks ("could
 * not be read in full … Next step: retrieve the full PDF") blocked completion of
 * a finished memo. They are research still to do, not a fault in the work: listed
 * as pending research, and they do not hold up the finish.
 */
export function isPendingResearch(item: Pick<StageItem, 'status'> & Record<string, string | undefined>): boolean {
  if (item.status) return false;
  const text = Object.entries(item)
    .filter(([k]) => !['id', 'status', 'status_source', 'reason', 'severity'].includes(k))
    .map(([, v]) => v ?? '')
    .join(' ');
  return PENDING_RESEARCH.test(text);
}
