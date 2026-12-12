import { describe, expect, it } from 'vitest';

import { BOOK_V1, projectState } from './index';
import { buildChatContext, chatContentFor, outlineLines } from './chat-context';
import { SINGLE_OUTPUT_V1 } from './templates/single-output.v1';
import type { StageArtifactBundle } from './digest';
import type { Artifact, ArtifactVersion, Project } from '@/types/project';
import type { OutlineSection } from '@/types';

const PROJECT = { objective: 'Write a book about lions.', audience: 'Curious adults' } as Pick<Project, 'objective' | 'audience' | 'data_files'>;

const section = (title: string, abstract: string, content: string): OutlineSection =>
  ({ id: title, title, abstract, status: content ? 'complete' : 'pending', content, revision: 1, finish_reason: null, error: null, generated_at: null }) as OutlineSection;

const stage = (id: string) => BOOK_V1.stages.find((s) => s.id === id)!;
const drafting = BOOK_V1.stages.find((s) => s.renderer === 'long_form')!;
const outlineStage = BOOK_V1.stages.find((s) => s.renderer === 'outline')!;

const bundles: Record<string, StageArtifactBundle> = {
  [drafting.id]: {
    artifact: {
      id: 'd',
      long_form: {
        outline: [
          section('The pride', 'How lions live together', 'Lions live in prides of up to thirty.'),
          section('The hunt', 'Who hunts and why', 'Lionesses do most of the hunting.'),
        ],
      },
    } as unknown as Artifact,
    versions: [],
  },
};

const state = projectState(BOOK_V1, []);

describe('the side chat sees the project (3 Oct call)', () => {
  it('reads an outline stage as titles and abstracts, not blank rows', () => {
    const json = JSON.stringify({ items: [{ id: 'a', title: 'The pride', abstract: 'How lions live together' }] });
    expect(chatContentFor(BOOK_V1, outlineStage, {}, json)).toBe('1. The pride — How lions live together');
  });

  it('reads a chapter stage as the chapters themselves', () => {
    const text = chatContentFor(BOOK_V1, drafting, bundles, '');
    expect(text).toContain('## 1. The pride');
    expect(text).toContain('Lionesses do most of the hunting.');
  });

  it('gives a review stage the outline and the chapters, so it never asks for them', () => {
    const ctx = buildChatContext({ template: BOOK_V1, state, project: PROJECT, stage: stage('continuity'), bundles, controls: null });
    expect(ctx.stage_label).toBe(stage('continuity').label);
    expect(ctx.workflow_stages).toContain(stage('continuity').label);
    expect(ctx.outline).toContain('2. The hunt — Who hunts and why');
    expect(ctx.manuscript).toContain('Lions live in prides of up to thirty.');
    expect(ctx.buttons).toBeNull();
  });

  it('names the saved version the chapters are, or says they are newer (L-515, the client\'s Copper Lantern)', () => {
    const chapters = '## 1. The pride\n\nLions live in prides of up to thirty.\n\n## 2. The hunt\n\nLionesses do most of the hunting.';
    const v = (n: number, content: string) => ({ id: `v${n}`, version_number: n, content, created_at: `2026-12-1${n}T10:00:00Z` }) as unknown as ArtifactVersion;
    const saved = { ...bundles, [drafting.id]: { ...bundles[drafting.id], versions: [v(1, 'older text'), v(2, chapters)] } };
    expect(buildChatContext({ template: BOOK_V1, state, project: PROJECT, stage: stage('continuity'), bundles: saved, controls: null }).manuscript_label).toBe(`${drafting.label} v2`);
    const newer = { ...bundles, [drafting.id]: { ...bundles[drafting.id], versions: [v(1, 'older text')] } };
    expect(buildChatContext({ template: BOOK_V1, state, project: PROJECT, stage: stage('continuity'), bundles: newer, controls: null }).manuscript_label).toBe(`${drafting.label} as written now, changed since its last saved version, v1`);
    expect(buildChatContext({ template: BOOK_V1, state, project: PROJECT, stage: stage('continuity'), bundles, controls: null }).manuscript_label).toBe(`${drafting.label} as written now, not yet saved as a version`);
  });

  it('does not send the chapters twice on a chapter stage', () => {
    const ctx = buildChatContext({ template: BOOK_V1, state, project: PROJECT, stage: drafting, bundles, controls: [] });
    expect(ctx.manuscript).toBe('');
    // …but says which version they are, or that none is saved (12 Dec hand pass).
    expect(ctx.manuscript_label).toBe(`${drafting.label} as written now, not yet saved as a version`);
    expect(ctx.buttons).toEqual([]);
  });

  it('names the page buttons in their own words and place', () => {
    const ctx = buildChatContext({
      template: BOOK_V1, state, project: PROJECT, stage: stage('continuity'), bundles,
      controls: [{ id: 'draft', label: 'Draft this stage', place: 'stage_bar' }],
    });
    expect(ctx.buttons).toEqual([{ label: 'Draft this stage', where: 'the main button at the bottom of the stage' }]);
  });

  it('says what a More-menu tool does, and which stage each Go step worked on (17 Nov, Sean)', () => {
    const ctx = buildChatContext({
      template: BOOK_V1, state, project: PROJECT, stage: stage('continuity'), bundles,
      controls: [{ id: 'drift_alert', label: 'Realign to the objective', place: 'more_menu', does: 'rewrites the whole draft back toward the objective, as a new version' }],
      goRun: {
        run: { status: 'awaiting_decision', policy: 'autonomous', stop_reason: '' } as never,
        steps: [{ action_key: 'recheck_stage', status: 'interrupted', execution_label: null, output: `Repaired 13 sections. ${'x'.repeat(500)} still being written when the wait ran out.`, stage_id: 'continuity', params: { stage_id: 'drafting' } }],
        objective: '',
      },
    });
    expect(ctx.buttons).toEqual([{ label: 'Realign to the objective', where: 'under "More" at the bottom of the stage', does: 'rewrites the whole draft back toward the objective, as a new version' }]);
    expect(ctx.go_run?.steps[0].stage).toBe(stage('drafting').label);
    expect(ctx.go_run?.steps[0].output).toContain('still being written when the wait ran out');
  });

  // 26 Nov, Sean: "The side chat doesn't appear to keep up with the progress of the workspace."
  it("tells the chat what Go is doing now, and every stage's status, not only this one's", () => {
    const ctx = buildChatContext({
      template: BOOK_V1,
      state: { ...state, stages: { ...state.stages, [BOOK_V1.stages[0].id]: { status: 'complete' } } } as never,
      project: PROJECT, stage: stage('continuity'), bundles, controls: null,
      goRun: {
        run: { status: 'running', policy: 'autonomous', stop_reason: '' } as never,
        steps: [
          { action_key: 'evaluate_stage', status: 'succeeded', execution_label: null, output: 'Checked.', stage_id: 'continuity' },
          { action_key: 'draft_sections', status: 'running', execution_label: null, output: '', stage_id: 'drafting', started_at: new Date(Date.now() - 4 * 60_000).toISOString() },
        ],
        progress: '4 of 12 sections written',
        currentStageId: 'drafting',
      },
    });
    expect(ctx.go_run?.steps).toHaveLength(2);
    expect(ctx.go_run?.steps[1]).toMatchObject({ status: 'running', stage: stage('drafting').label, running_minutes: 4 });
    expect(ctx.go_run).toMatchObject({ progress: '4 of 12 sections written', current_stage: stage('drafting').label });
    expect(ctx.workflow_stage_status).toHaveLength(BOOK_V1.stages.length);
    expect(ctx.workflow_stage_status?.[0]).toBe('complete');
  });

  it('falls back to the Outline stage when nothing is drafted yet', () => {
    const json = JSON.stringify({ items: [{ id: 'a', title: 'Habitat', abstract: 'Where lions live' }] });
    const ctx = buildChatContext({
      template: BOOK_V1, state, project: PROJECT, stage: stage('outline_approval'),
      bundles: { [outlineStage.id]: { artifact: { id: 'o' } as Artifact, versions: [{ id: 'v', content: json } as ArtifactVersion] } },
      controls: null,
    });
    expect(ctx.outline).toBe('1. Habitat — Where lions live');
  });

  it('skips empty outline rows', () => {
    expect(outlineLines([{ title: '', abstract: '' }, { title: 'A' }])).toBe('1. A');
  });
});

describe('the chat is given what code counted, and on which version (8 Nov)', () => {
  it('lists the count for the text on screen', () => {
    const template = SINGLE_OUTPUT_V1;
    const stage = template.stages.find((st) => st.id === 'output') ?? template.stages[1];
    const words = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    const bundles = { [stage.id]: { artifact: null, versions: [{ id: 'v9', version_number: 9, content: words, source_operation: 'stage_generate', finish_reason: 'stop' }] } } as never;
    const ctx = buildChatContext({ template, state: { current_stage_id: stage.id, stages: {} } as never, project: { objective: 'Write a note.', audience: '', data_files: [], constraints: 'Keep it to at most 20 words.', output_format: '' } as never, stage, bundles, controls: null });
    expect(ctx.measured_version).toBe(9);
    expect(ctx.measured?.join(' ')).toMatch(/30 words/);
  });
});
