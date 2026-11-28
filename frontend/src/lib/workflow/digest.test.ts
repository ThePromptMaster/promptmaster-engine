import { describe, expect, it } from 'vitest';

import { BOOK_V1, EXPLORATION_V1, RESEARCH_V1, SINGLE_OUTPUT_V1, projectState } from './index';
import {
  DOCUMENTS_MAX,
  MANUSCRIPT_MAX,
  SUMMARY_MAX,
  buildStageDigest,
  documentText,
  formatManuscript,
  manuscriptCut,
  summariseStageContent,
  type StageArtifactBundle,
  approvalWords,
} from './digest';
import { serializeItems } from './stage-artifact';
import type { WorkflowEvent } from './types';
import type { Artifact, ArtifactVersion, Project } from '@/types/project';

const PROJECT = {
  objective: 'A field guide to governing AI-assisted work.',
  audience: 'Engineering leads',
} as Pick<Project, 'objective' | 'audience'>;

function bundle(content: string, summary: string | null = null): StageArtifactBundle {
  return {
    artifact: { id: 'a', summary } as Artifact,
    versions: [{ id: 'v1', content } as ArtifactVersion],
  };
}

const ev = (type: WorkflowEvent['type'], stage_id: string, to?: string): WorkflowEvent => ({
  type,
  stage_id,
  to_stage_id: to,
  actor: 'user',
  created_at: '2026-09-04T00:00:00Z',
});

describe('summariseStageContent', () => {
  const objective = BOOK_V1.stages[0];
  const audience = BOOK_V1.stages[1];

  it('projects prose down to its opening', () => {
    const long = 'word '.repeat(400);
    expect(summariseStageContent(objective, long).length).toBeLessThanOrEqual(SUMMARY_MAX + 1);
  });

  it('cuts prose at a word boundary rather than mid-word', () => {
    const summary = summariseStageContent(objective, 'alpha '.repeat(200));
    expect(summary.endsWith('…')).toBe(true);
    expect(summary).not.toMatch(/alph…$/);
  });

  it('projects a list to what each row is, not the whole row', () => {
    const summary = summariseStageContent(
      audience,
      serializeItems([
        { id: 'i1', who: 'Engineering leads', prior_knowledge: 'x'.repeat(300) },
        { id: 'i2', who: 'Compliance officers', prior_knowledge: 'y'.repeat(300) },
      ])
    );
    expect(summary).toContain('Engineering leads');
    expect(summary).toContain('Compliance officers');
    expect(summary.length).toBeLessThanOrEqual(SUMMARY_MAX + 1);
  });

  it('keeps a review row’s status, which is the part a later stage acts on', () => {
    const factCheck = BOOK_V1.stages.find((s) => s.id === 'fact_check')!;
    const summary = summariseStageContent(
      factCheck,
      serializeItems([{ id: 'i1', claim: 'Nine in ten agree', status: 'removed' }])
    );
    expect(summary).toContain('[removed]');
  });

  it('is empty for an empty stage rather than noise', () => {
    expect(summariseStageContent(objective, '')).toBe('');
    expect(summariseStageContent(audience, serializeItems([]))).toBe('');
  });
});

describe('buildStageDigest', () => {
  const events = [
    ev('stage_completed', 'objective', 'audience'),
    ev('stage_completed', 'audience', 'positioning'),
  ];
  const state = projectState(BOOK_V1, events);

  const bundles: Record<string, StageArtifactBundle> = {
    objective: bundle('Give teams a defensible way to govern AI-written work.'),
    audience: bundle(serializeItems([{ id: 'i1', who: 'Engineering leads' }])),
  };

  it('shows a stage added while the project runs what the later stages already hold (11 Nov)', () => {
    const added = { ...BOOK_V1.stages.find((s) => s.id === 'audience')!, id: 'added_fix_wording', label: 'Fix wording' };
    const at = BOOK_V1.stages.findIndex((s) => s.id === 'positioning');
    const template = { ...BOOK_V1, stages: [...BOOK_V1.stages.slice(0, at), added, ...BOOK_V1.stages.slice(at)] };
    const withLater = { ...bundles, positioning: bundle('The positioning statement as it stands.') };
    const digest = buildStageDigest(template, projectState(template, events), PROJECT, withLater, 'added_fix_wording');
    const later = digest.prior_stages.find((s) => s.stage_id === 'positioning');
    expect(later?.label).toContain('written before this stage was added');
    expect(later?.text ?? later?.summary).toContain('The positioning statement as it stands.');
    // An ordinary stage is still shown nothing that comes after it.
    expect(buildStageDigest(BOOK_V1, state, PROJECT, withLater, 'audience').prior_stages.map((s) => s.stage_id)).toEqual(['objective']);
  });

  it('shows the stages before the deliverable a first draft that was carried into the workflow (12 Nov)', () => {
    const carried = bundle('The first draft of the proposal.');
    carried.versions[0].source_operation = 'carried_from_quick';
    const withCarried = { ...bundles, positioning: carried };
    const digest = buildStageDigest(BOOK_V1, state, PROJECT, withCarried, 'audience');
    const ahead = digest.prior_stages.find((s) => s.stage_id === 'positioning');
    expect(ahead?.label).toContain("the user's first draft");
    expect(ahead?.text ?? ahead?.summary).toContain('The first draft of the proposal.');
    // Once that stage is written again, it is no longer shown ahead of its turn.
    const rewritten = bundle('The positioning, written by the workflow.');
    expect(buildStageDigest(BOOK_V1, state, PROJECT, { ...bundles, positioning: rewritten }, 'audience').prior_stages.map((s) => s.stage_id)).toEqual(['objective']);
  });

  it('carries the objective in full and prior stages as summaries', () => {
    const digest = buildStageDigest(BOOK_V1, state, PROJECT, bundles, 'positioning');
    expect(digest.objective).toBe(PROJECT.objective);
    expect(digest.prior_stages.map((s) => s.stage_id)).toEqual(['objective', 'audience']);
    expect(digest.prior_stages[0].summary).toContain('defensible');
  });

  it('never includes the stage being generated, or anything after it', () => {
    // Feeding a stage its own draft back would have it build on the thing it
    // was asked to replace.
    const digest = buildStageDigest(BOOK_V1, state, PROJECT, bundles, 'audience');
    expect(digest.prior_stages.map((s) => s.stage_id)).toEqual(['objective']);
  });

  it('excludes stages the user skipped', () => {
    // A skipped stage reached no conclusion; feeding one forward would have the
    // model build on something the user walked away from.
    const skipped = projectState(BOOK_V1, [
      ev('stage_skipped', 'objective', 'audience'),
      ev('stage_completed', 'audience', 'positioning'),
    ]);
    const digest = buildStageDigest(BOOK_V1, skipped, PROJECT, bundles, 'positioning');
    expect(digest.prior_stages.map((s) => s.stage_id)).toEqual(['audience']);
  });

  it('carries a stage the user moved past and left open, labelled so', () => {
    // "Override and advance" leaves the stage open, not complete. Its work is
    // still what the user chose to build on; before 4 Oct it vanished from
    // every later prompt while the rail still showed it.
    const leftOpen = projectState(BOOK_V1, [
      ev('stage_completed', 'objective', 'audience'),
      ev('stage_advanced', 'audience', 'positioning'),
    ]);
    expect(leftOpen.stages.audience).toMatchObject({ status: 'in_progress', left_open: true });
    const digest = buildStageDigest(BOOK_V1, leftOpen, PROJECT, bundles, 'positioning');
    expect(digest.prior_stages.map((s) => s.stage_id)).toEqual(['objective', 'audience']);
    expect(digest.prior_stages[1].label).toMatch(/\(left open\)$/);
    expect(digest.prior_stages[1].summary).toContain('Engineering leads');
    expect(digest.prior_stages[0].label).not.toMatch(/left open/);
  });

  it('prefers the summary stored when the stage completed', () => {
    const withStored = {
      ...bundles,
      objective: bundle('The full artifact text, which is long.', 'Stored conclusion.'),
    };
    const digest = buildStageDigest(BOOK_V1, state, PROJECT, withStored, 'positioning');
    expect(digest.prior_stages[0].summary).toBe('Stored conclusion.');
  });

  it('falls back to projecting the head version when no summary was stored', () => {
    // Projects that predate stored summaries must still produce a digest.
    const digest = buildStageDigest(BOOK_V1, state, PROJECT, bundles, 'positioning');
    expect(digest.prior_stages[0].summary).not.toBe('');
  });

  it('is bounded by the documents budget, not the length of the book', () => {
    // Twelve completed stages, each holding a chapter: the latest stages are
    // sent in full until DOCUMENTS_MAX, the cut one is marked, and the rest
    // fall back to summaries.
    const chapter = 'word '.repeat(20000);
    const all: Record<string, StageArtifactBundle> = {};
    const completions: WorkflowEvent[] = [];
    BOOK_V1.stages.forEach((s, i) => {
      all[s.id] = bundle(chapter);
      const next = BOOK_V1.stages[i + 1];
      if (next) completions.push(ev('stage_completed', s.id, next.id));
    });

    const full = projectState(BOOK_V1, completions);
    const digest = buildStageDigest(BOOK_V1, full, PROJECT, all, 'final_review');
    const size = JSON.stringify(digest).length;
    expect(digest.prior_stages).toHaveLength(BOOK_V1.stages.length - 1);
    expect(size).toBeLessThan(DOCUMENTS_MAX + BOOK_V1.stages.length * (SUMMARY_MAX + 300));
    const sent = digest.prior_stages.filter((e) => e.text);
    expect(sent.length).toBeGreaterThan(0);
    expect(digest.prior_stages.some((e) => e.truncated)).toBe(true);
    expect(digest.prior_stages[0].text ?? '').toBe('');
    expect(digest.prior_stages[0].summary).not.toBe('');
  });

  it('sends each earlier stage\'s latest saved text in full, with its version', () => {
    const v2: StageArtifactBundle = {
      artifact: { id: 'a', summary: 'Stored when v1 completed.' } as Artifact,
      versions: [
        { id: 'v1', version_number: 1, content: 'The first answer.' } as ArtifactVersion,
        { id: 'v2', version_number: 2, content: 'The revised answer, with every detail.' } as ArtifactVersion,
      ],
    };
    const digest = buildStageDigest(BOOK_V1, state, PROJECT, { ...bundles, objective: v2 }, 'positioning');
    expect(digest.prior_stages[0]).toMatchObject({ text: 'The revised answer, with every detail.', version: 2 });
  });

  it('renders a table as every row with every field and its status', () => {
    const rows = serializeItems([
      { id: 'i1', who: 'Engineering leads', prior_knowledge: 'x'.repeat(300) },
      { id: 'i2', who: 'Compliance officers', prior_knowledge: 'Knows the audit rules', status: 'kept', status_source: 'proposed' },
      ...Array.from({ length: 10 }, (_, n) => ({ id: `r${n}`, who: `Reader ${n}` })),
    ]);
    const text = documentText(BOOK_V1.stages[1], rows);
    expect(text).toContain('x'.repeat(300));
    expect(text).toContain('Knows the audit rules');
    expect(text).toContain('proposed, not yet decided: kept');
    expect(text).toContain('Reader 9');
    expect(text.split('\n')).toHaveLength(12);
  });

  it('shows a stage reopened for editing, labelled, rather than dropping it', () => {
    // 7 Oct workshop test: Output revised to v2 after being reopened; the final
    // review never saw it.
    const reopened = projectState(SINGLE_OUTPUT_V1, [
      ev('stage_completed', 'input', 'review'),
      ev('stage_completed', 'review', 'output'),
      ev('stage_completed', 'output', 'realign'),
      ev('stage_completed', 'realign', 'summary'),
      ev('stage_reopened', 'output'),
    ]);
    expect(reopened.stages.output.status).toBe('in_progress');
    const digest = buildStageDigest(SINGLE_OUTPUT_V1, reopened, PROJECT, {
      output: { artifact: { id: 'o', summary: 'old' } as Artifact, versions: [{ id: 'o2', version_number: 2, content: 'Hands-on: 80 minutes. Finish 12:05. Feasible: no.' } as ArtifactVersion] },
    }, 'summary');
    const output = digest.prior_stages.find((e) => e.stage_id === 'output')!;
    expect(output.label).toMatch(/being revised/);
    expect(output.text).toContain('Feasible: no');
  });

  it('works on Research with no workflow-specific handling', () => {
    const first = RESEARCH_V1.stages[0];
    const second = RESEARCH_V1.stages[1];
    const state2 = projectState(RESEARCH_V1, [ev('stage_completed', first.id, second.id)]);
    const digest = buildStageDigest(
      RESEARCH_V1,
      state2,
      PROJECT,
      { [first.id]: bundle('A conclusion.') },
      second.id
    );
    expect(digest.prior_stages).toHaveLength(1);
  });
});

describe('the manuscript in the digest', () => {
  const chapters = [
    { title: 'Define the finding', content: 'CHAPTER-ONE prose.', status: 'complete' as const },
    { title: 'Support it', content: 'CHAPTER-TWO prose.', status: 'complete' as const },
    { title: 'Not yet written', content: '', status: 'pending' as const },
  ];
  const drafted: Record<string, StageArtifactBundle> = {
    drafting: {
      artifact: { id: 'm', summary: null, long_form: { outline: chapters } } as unknown as Artifact,
      versions: [],
    },
  };
  const state = projectState(BOOK_V1, []);

  it('is what the stages after drafting review, not a summary of it', () => {
    // Continuity said "the draft material provided is incomplete" and
    // fact-checked the objective, because all it had was 320 characters.
    for (const stageId of ['continuity', 'critique', 'fact_check', 'final_review']) {
      const digest = buildStageDigest(BOOK_V1, state, PROJECT, drafted, stageId);
      expect(digest.manuscript).toContain('CHAPTER-ONE prose.');
      expect(digest.manuscript).toContain('## 2. Support it');
      expect(digest.manuscript).not.toContain('Not yet written');
    }
  });

  it('is not sent before drafting, or to the long-form stages that rewrite it', () => {
    for (const stageId of ['positioning', 'outline', 'drafting', 'revision', 'editing']) {
      expect(buildStageDigest(BOOK_V1, state, PROJECT, drafted, stageId).manuscript).toBe('');
    }
  });

  it('is bounded, and says where it cut', () => {
    const long = Array.from({ length: 10 }, (_, i) => ({
      title: `Chapter ${i + 1}`,
      content: 'word '.repeat(10_000),
      status: 'complete' as const,
    }));
    const text = formatManuscript(long);
    expect(text.length).toBeLessThanOrEqual(MANUSCRIPT_MAX);
    // Every chapter is represented, each marked as cut rather than silently ending.
    expect(text.match(/^## \d+\./gm)).toHaveLength(10);
    expect(text.match(/omitted to fit the review budget/g)).toHaveLength(10);
  });

  it('says how much a stage is given, only when it is not all of it (5 Nov)', () => {
    const chapter = (words: number, i: number) => ({ title: `Chapter ${i}`, content: 'word '.repeat(words), status: 'complete' as const });
    expect(manuscriptCut([chapter(1_000, 1), chapter(1_000, 2)])).toBeNull();
    expect(manuscriptCut([])).toBeNull();
    const long = Array.from({ length: 10 }, (_, i) => chapter(10_000, i + 1));
    const cut = manuscriptCut(long)!;
    expect(cut.total).toBe(formatManuscript(long, Number.POSITIVE_INFINITY).length);
    expect(cut.total).toBeGreaterThan(MANUSCRIPT_MAX);
    expect(cut.chars).toBe(formatManuscript(long).length);
    expect(cut.chars).toBeLessThan(cut.total);
  });
});

describe('establishedFigures: what later stages are told to quote (1 Oct, item 32)', () => {
  const version = (id: string) => ({ id, content: 'x' }) as never;
  const bundle = (versionId: string, figuresFor: string) => ({
    artifact: { id: 'a', key_figures: { version_id: figuresFor, figures: [{ name: 'Churn after', value: '9.4%', context: '' }] } } as never,
    versions: [version('v1'), version(versionId)],
  });
  const done = { status: 'complete' as const };

  it('passes on a done stage\'s figures, with the stage they came from', async () => {
    const { establishedFigures } = await import('./digest');
    const { BOOK_V1 } = await import('./templates/book.v1');
    const state = { current_stage_id: 'positioning', project_status: 'active', stages: { objective: done, audience: done } } as never;
    const figures = establishedFigures(BOOK_V1, state, { objective: bundle('v2', 'v2') }, 'positioning');
    expect(figures).toEqual([{ stage: 'Objective and purpose', name: 'Churn after', value: '9.4%', context: '' }]);
  });

  it('drops figures read from a version that is no longer the head, and stages that are not done', async () => {
    const { establishedFigures } = await import('./digest');
    const { BOOK_V1 } = await import('./templates/book.v1');
    const state = { current_stage_id: 'positioning', project_status: 'active', stages: { objective: done, audience: { status: 'in_progress', left_open: true } } } as never;
    expect(establishedFigures(BOOK_V1, state, { objective: bundle('v3', 'v2') }, 'positioning')).toEqual([]);
    expect(establishedFigures(BOOK_V1, state, { audience: bundle('v2', 'v2') }, 'positioning')).toEqual([]);
  });

  it('never passes a stage its own figures or a later stage\'s', async () => {
    const { establishedFigures } = await import('./digest');
    const { BOOK_V1 } = await import('./templates/book.v1');
    const state = { current_stage_id: 'objective', project_status: 'active', stages: { objective: done, audience: done } } as never;
    expect(establishedFigures(BOOK_V1, state, { objective: bundle('v2', 'v2'), audience: bundle('v2', 'v2') }, 'objective')).toEqual([]);
  });
});

describe('the next round is built on the last one (production pass, 4 Oct)', () => {
  const ids = EXPLORATION_V1.stages.map((s) => s.id);
  const to = (i: number) => ({ type: 'stage_completed' as const, stage_id: ids[i], to_stage_id: ids[i + 1], actor: 'user' as const, created_at: `2026-10-04T00:00:0${i}Z` });
  // Idea → … → Next question, then the round restarts from Explore while
  // Next question is still open (the usual way: "Start the next round").
  const events: WorkflowEvent[] = [
    to(0), to(1), to(2), to(3),
    { type: 'stage_returned', stage_id: 'next_question', to_stage_id: 'explore', actor: 'user', created_at: '2026-10-04T00:01:00Z' },
  ];
  const state = projectState(EXPLORATION_V1, events);
  const bundles = {
    findings: bundle('Entanglement reproduces distance; it does not pick the dimension.'),
    next_question: bundle('What principle could force a 3+1-dimensional spacetime?'),
  };

  it('shows the open Next question and the stale Findings to the new round, labelled as last round', () => {
    const digest = buildStageDigest(EXPLORATION_V1, state, PROJECT, bundles, 'explore');
    const labels = digest.prior_stages.map((e) => e.label);
    expect(labels).toContain('Next question (last round)');
    expect(labels).toContain('Findings (last round)');
    expect(digest.prior_stages.find((e) => e.stage_id === 'next_question')?.summary).toContain('3+1');
  });

  it('leaves later stages out of a workflow that does not loop', () => {
    const book = buildStageDigest(BOOK_V1, projectState(BOOK_V1, []), PROJECT, { audience: bundle('x') }, 'objective');
    expect(book.prior_stages).toEqual([]);
  });
});

describe('the deliverable is produced from the reviewed prompt (3 Oct, Single Output)', () => {
  const state = projectState(SINGLE_OUTPUT_V1, [ev('stage_entered', 'input'), ev('stage_advanced', 'input', 'review'), ev('stage_advanced', 'review', 'output')]);
  const bundles = {
    input: bundle('An internal audit of vendor payments.'),
    review: bundle('Write an internal audit memo on vendor payments: findings, risk ratings, actions.'),
  };
  it('Output carries the prompt in full; the prompt stage itself does not', () => {
    expect(buildStageDigest(SINGLE_OUTPUT_V1, state, PROJECT, bundles, 'output').reviewed_prompt)
      .toBe('Write an internal audit memo on vendor payments: findings, risk ratings, actions.');
    expect(buildStageDigest(SINGLE_OUTPUT_V1, state, PROJECT, bundles, 'review').reviewed_prompt).toBeUndefined();
    expect(buildStageDigest(BOOK_V1, initialStateFor(), PROJECT, {}, 'positioning').reviewed_prompt).toBeUndefined();
  });
  it('a skipped Review leaves Output to work from the objective', () => {
    const skipped = projectState(SINGLE_OUTPUT_V1, [ev('stage_entered', 'input'), ev('stage_advanced', 'input', 'review'), ev('stage_skipped', 'review', 'output')]);
    expect(buildStageDigest(SINGLE_OUTPUT_V1, skipped, PROJECT, bundles, 'output').reviewed_prompt).toBeUndefined();
  });
});

function initialStateFor() {
  return projectState(BOOK_V1, []);
}

// 28 Nov (Sean, Larkspur retest; L-341): what each earlier record's approval is, as saved.
describe('a writer is told each record\'s saved approval and its own next number', () => {
  const stage = { id: 'o', label: 'Outreach', exit_criteria: [{ id: 'o.ok', label: 'I approve', check: 'manual', authority: 'reserved' }] } as never;
  const versions = [{ id: 'a', version_number: 1 }, { id: 'b', version_number: 2 }, { id: 'c', version_number: 3 }];
  it('in words', () => {
    expect(approvalWords(stage, versions, { manual_checks: { 'o.ok': true }, manual_check_versions: { 'o.ok': 'a' } })).toBe('approved on v1; v3 not yet approved');
    expect(approvalWords(stage, versions, { manual_checks: { 'o.ok': true }, manual_check_versions: { 'o.ok': 'c' } })).toBe('approved (v3)');
    expect(approvalWords(stage, versions, {})).toBe('not approved yet');
    expect(approvalWords({ id: 'x', label: 'X', exit_criteria: [] } as never, versions, {})).toBeUndefined();
  });
});
