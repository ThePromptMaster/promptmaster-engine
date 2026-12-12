import { checkVerdict, reservedApprovalsToReopen } from './perform';
import { describe, expect, it, vi } from 'vitest';

import { EXPLORATION_V1, RESEARCH_V1, SINGLE_OUTPUT_V1, getStage, projectState } from '@/lib/workflow';
import { BOOK_V1 } from '@/lib/workflow/templates/book.v1';
import { initialState } from '@/lib/workflow/engine';
import type { StageEvaluation } from '@/lib/workflow/types';
import type { AgentStep } from '@/types/agent';
import { deriveExecutionLabel } from './labels';
import { ITEM_SCHEMAS, itemSchemaFor } from '@/lib/workflow/stage-artifact';
import { POLISH_MAX, allowedActions, asksForMoreWork, MAX_RETURNS, reconsiderNote, returnTargets, runAttemptsFor, alternating, unsavedDerivation, saveInsteadOfRepeating, moveOnInsteadOfRejudging, LIVE_TOOLS, NO_TOOLS, polishSinceDirection, userWroteHeadAt, untilChangeJudged, withoutOverride, withoutEndlessPolish, withoutSettledRuns, fitsBudget, noChange, noProgress, plannedBeforeLatestChange, preempt, shouldPause, levelFor, stageMoveActor, stateFingerprint, repairedTooOften, REPAIRS_PER_STAGE_PER_RUN, unplannedMove } from './policy';

function step(over: Partial<AgentStep>): AgentStep {
  return {
    id: Math.random().toString(), run_id: 'r', user_id: 'u', project_id: 'p', idx: 0, stage_id: 'experiment',
    mode: 'architect', action_key: 'derive', params: {}, rationale: '', expected_outcome: '', needs_decision: false,
    decision_question: null, status: 'succeeded', execution_label: 'discussed', block_kind: null, tools_used: [],
    changes: {}, output: '', cost_usd: null, started_at: '', finished_at: '', ...over,
  };
}

const research = initialState(RESEARCH_V1);
const base = { state: research, objective: 'Pendulum', stepsUsed: 0, budgetSteps: 5, steps: [] as AgentStep[] };

describe('allowedActions', () => {
  it('offers the research moves only in a research workflow', () => {
    const stage = RESEARCH_V1.stages[0];
    expect(allowedActions(RESEARCH_V1, research, stage, false)).toContain('run_computation');
    const single = initialState(SINGLE_OUTPUT_V1);
    expect(allowedActions(SINGLE_OUTPUT_V1, single, SINGLE_OUTPUT_V1.stages[0], false)).not.toContain('run_computation');
  });

  it('offers Continue writing only on a draft that was cut off (4 Oct)', () => {
    const stage = RESEARCH_V1.stages.find((s) => s.renderer === 'prose')!;
    expect(allowedActions(RESEARCH_V1, research, stage, true, NO_TOOLS, { draft: { truncated: true, checked: false } })).toContain('continue_writing');
    expect(allowedActions(RESEARCH_V1, research, stage, true, NO_TOOLS, { draft: { truncated: false, checked: false } })).not.toContain('continue_writing');
  });

  it('offers drafting to an empty stage and checking/revising to a drafted one', () => {
    const stage = RESEARCH_V1.stages.find((s) => s.renderer === 'prose')!;
    expect(allowedActions(RESEARCH_V1, research, stage, false)).toContain('draft_stage');
    const drafted = allowedActions(RESEARCH_V1, research, stage, true);
    expect(drafted).toEqual(expect.arrayContaining(['evaluate_stage', 'revise_stage']));
    expect(drafted).not.toContain('draft_stage');
  });

  it('always lets the run ask or finish, and block once the stage has been tried', () => {
    const undrafted = allowedActions(RESEARCH_V1, research, RESEARCH_V1.stages[0], false);
    expect(undrafted).toEqual(expect.arrayContaining(['draft_stage', 'request_user_decision', 'declare_objective_complete']));
    // Nothing is stuck before it has been drafted (2 Oct screenshots: an empty
    // review stage was marked stuck for "no draft text" instead of drafted).
    expect(undrafted).not.toContain('mark_blocked');
    expect(allowedActions(RESEARCH_V1, research, RESEARCH_V1.stages[0], true)).toContain('mark_blocked');
  });

  it('a stage that cannot be drafted by Go can still be marked stuck', () => {
    const approval = BOOK_V1.stages.find((s) => s.exit_criteria.some((c) => c.rule?.type === 'outline_approved') && s.renderer !== 'long_form')!;
    expect(allowedActions(BOOK_V1, initialState(BOOK_V1), approval, false)).toContain('mark_blocked');
  });
});

describe('preempt — checked before any model call', () => {
  it('lets a healthy run continue', () => expect(preempt(base)).toBeNull());

  it('stops at the budget', () => {
    expect(preempt({ ...base, stepsUsed: 5 })?.status).toBe('budget_exhausted');
  });

  it('asks for an objective first', () => {
    expect(preempt({ ...base, objective: '  ' })?.status).toBe('awaiting_decision');
  });

  it('respects a blocked stage', () => {
    const cur = research.current_stage_id;
    const blocked = { ...research, stages: { ...research.stages, [cur]: { status: 'blocked' as const, blocked: { kind: 'data_missing' as const, reason: 'no data' } } } };
    expect(preempt({ ...base, state: blocked })).toEqual({ status: 'blocked', reason: 'This stage is marked stuck: no data. Clear that, or skip it, to let Go continue.' });
  });

  it('ends a finished project as completed', () => {
    expect(preempt({ ...base, state: { ...research, project_status: 'finalized' } })?.status).toBe('completed');
  });

  it('stops after two failures in a row', () => {
    expect(preempt({ ...base, steps: [step({ status: 'failed' }), step({ status: 'failed' })] })?.status).toBe('failed');
  });

  it('stops a loop making no progress', () => {
    const same = [step({ idx: 0 }), step({ idx: 1 }), step({ idx: 2 })];
    expect(noProgress(same)).toBe(true);
    expect(preempt({ ...base, steps: same })?.status).toBe('blocked');
    expect(noProgress([step({}), step({ action_key: 'prove' }), step({})])).toBe(false);
  });

  it('the same move that saved a new version each time is work, not a loop (Sean, 4 Oct)', () => {
    const revise = (idx: number, changes: Record<string, unknown>) =>
      step({ idx, action_key: 'revise_stage', execution_label: 'designed', changes });
    const saved = [revise(0, { version_ids: ['v2'] }), revise(1, { version_ids: ['v3'] }), revise(2, { version_ids: ['v4'] })];
    expect(noProgress(saved)).toBe(false);
    // One of the three saved nothing: that is the circle.
    expect(noProgress([saved[0], saved[1], revise(2, {})])).toBe(true);
    // A reasoning move never saves: three of it in a row still stop.
    expect(preempt({ ...base, steps: [0, 1, 2].map((idx) => step({ idx, action_key: 'compare_alternatives' })) })?.reason).toBe(
      'Going round in circles: "Compare alternatives" was chosen 3 times in a row for the same stage, and none of them saved anything. What each produced is in the run log.'
    );
  });

  it('searches that each saved new sources are research, not a loop (2 Nov, production)', () => {
    const search = (idx: number, sourceIds: string[]) =>
      step({ idx, stage_id: 'sources', action_key: 'search_web', changes: sourceIds.length ? { source_ids: sourceIds } : {} });
    // The production run: 1, 5 and 3 new sources.
    const found = [search(0, ['s1']), search(1, ['s2', 's3', 's4', 's5', 's6']), search(2, ['s7', 's8', 's9'])];
    expect(noProgress(found)).toBe(false);
    expect(preempt({ ...base, steps: found })).toBeNull();
    // Three that found only what was already saved are still a circle.
    const nothing = [search(0, []), search(1, []), search(2, [])];
    expect(noProgress(nothing)).toBe(true);
    expect(preempt({ ...base, steps: nothing })?.reason).toContain('none of them saved anything');
  });

  it('counts a repair by the stage it repaired, and a manuscript repair as saved (13 Oct, screenplay)', () => {
    const repair = (idx: number, stage: string, changes: Record<string, unknown>) =>
      step({ idx, stage_id: 'critique', action_key: 'recheck_stage', params: { stage_id: stage }, changes });
    // Run from Critique: Continuity, Revision, Continuity — not one stage three times.
    expect(noProgress([repair(0, 'continuity', {}), repair(1, 'revision', { sections_written: ['s1'] }), repair(2, 'continuity', {})])).toBe(false);
    // Revision three times, each writing its sections: work, not a loop.
    expect(noProgress([0, 1, 2].map((i) => repair(i, 'revision', { jobs: ['j'], sections_written: ['s1'] })))).toBe(false);
    // Continuity three times, one refused: a loop, said as it was.
    const steps = [repair(0, 'continuity', { version_ids: ['a'] }), repair(1, 'continuity', {}), repair(2, 'continuity', { version_ids: ['b'] })];
    expect(noProgress(steps)).toBe(true);
    expect(preempt({ ...base, steps })?.reason).toContain('only 2 of them saved a new version');
  });

  it('three repairs of three reopened stages, each saving a version, are progress (production, 7 Oct)', () => {
    const repair = (idx: number, stage: string) =>
      step({ idx, action_key: 'recheck_stage', params: { stage_id: stage }, changes: { version_ids: [`v-${stage}`] } });
    expect(noProgress([repair(0, 'input'), repair(1, 'review'), repair(2, 'output')])).toBe(false);
  });
});

describe('shouldPause — the execution policy, not the model', () => {
  it('Guided pauses before every move', () => {
    expect(shouldPause('guided', 'derive', false)).toBe(true);
  });
  it('Checkpoint pauses before important moves only', () => {
    expect(shouldPause('checkpoint', 'derive', false)).toBe(false);
    expect(shouldPause('checkpoint', 'run_computation', false)).toBe(true);
    expect(shouldPause('checkpoint', 'advance_stage', false)).toBe(true);
  });
  it('Autonomous pauses only when the model asks the user', () => {
    expect(shouldPause('autonomous', 'advance_stage', false)).toBe(false);
    expect(shouldPause('autonomous', 'derive', true)).toBe(true);
  });
  it('under Handle a model flag does not pause moving on from a stage whose requirements hold (8 Nov)', () => {
    expect(shouldPause('autonomous', 'advance_stage', true, { routine: 'handle', canAdvance: true })).toBe(false);
    expect(shouldPause('autonomous', 'advance_stage', true, { routine: 'handle', canAdvance: false })).toBe(true);
    expect(shouldPause('autonomous', 'advance_stage', true, { routine: 'ask', canAdvance: true })).toBe(true);
    expect(shouldPause('autonomous', 'derive', true, { routine: 'handle', canAdvance: true })).toBe(true);
    expect(shouldPause('guided', 'advance_stage', false, { routine: 'handle', canAdvance: true })).toBe(true);
  });
  it('choosing Handle means an Autonomous run unless another level was picked (8 Nov)', () => {
    expect(levelFor('handle')).toBe('autonomous');
    expect(levelFor('handle', 'guided')).toBe('autonomous');
    expect(levelFor('handle', 'checkpoint')).toBe('checkpoint');
    expect(levelFor('ask', 'guided')).toBe('guided');
    expect(levelFor(undefined)).toBe('guided');
  });
  it('the model can escalate but never de-escalate', () => {
    // needs_user_decision=false does not un-important run_computation.
    expect(shouldPause('checkpoint', 'run_computation', false)).toBe(true);
  });
  it('stage moves are the user’s unless an autonomous run acts alone', () => {
    expect(stageMoveActor('checkpoint', true)).toBe('user');
    expect(stageMoveActor('guided', false)).toBe('user');
    expect(stageMoveActor('autonomous', false)).toBe('system');
    expect(stageMoveActor('autonomous', true)).toBe('user');
  });
});

describe('deriveExecutionLabel — PM-12', () => {
  it('reasoning is discussed, writing is designed', () => {
    expect(deriveExecutionLabel('prove', { blocked: false })).toBe('discussed');
    expect(deriveExecutionLabel('draft_stage', { blocked: false })).toBe('designed');
  });
  it('a computation is never more than the sandbox recorded', () => {
    expect(deriveExecutionLabel('run_computation', { blocked: false })).toBe('code_written');
    expect(deriveExecutionLabel('run_computation', { blocked: false, sandboxLabel: 'code_executed' })).toBe('code_executed');
  });
  it('interpretation needs a run to cite', () => {
    expect(deriveExecutionLabel('interpret_result', { blocked: false, interpretedRunId: 'x' })).toBe('result_interpreted');
    expect(deriveExecutionLabel('interpret_result', { blocked: false })).toBe('discussed');
  });
  it('blocked wins, and workflow moves claim nothing', () => {
    expect(deriveExecutionLabel('run_computation', { blocked: true, sandboxLabel: 'code_executed' })).toBe('blocked');
    // A lookup reads an index: it is analysis, not execution — and blocked when it could not run.
    expect(deriveExecutionLabel('check_literature', { blocked: false })).toBe('discussed');
    expect(deriveExecutionLabel('check_literature', { blocked: true })).toBe('blocked');
    expect(deriveExecutionLabel('advance_stage', { blocked: false })).toBeNull();
  });
});

describe('the planner is told which requirements only the user can tick', () => {
  it('marks unmet manual criteria', async () => {
    const { buildAgentState } = await import('./digest');
    const stage = RESEARCH_V1.stages[0];
    const digest = buildAgentState({
      template: RESEARCH_V1, state: research, stage, bundles: {}, steps: [],
      stageEvaluation: {
        stageId: stage.id, canAdvance: false, criteria: [],
        unmet: [
          { id: 'a', label: 'Gap identified', satisfied: false, blocking: true, manual: true },
          { id: 'b', label: 'Two sources', satisfied: false, blocking: true },
        ],
      },
    });
    expect(digest.criteria_unmet).toEqual([
      'Gap identified (ticked by the user when satisfied — revising cannot satisfy it)',
      'Two sources',
    ]);
  });
});

describe('the artifact excerpt fits the backend cap', () => {
  it('a draft over the cap is trimmed to the cap, marker included', async () => {
    const { buildAgentState, ARTIFACT_EXCERPT_CHARS } = await import('./digest');
    const stage = RESEARCH_V1.stages[0];
    const long = 'x'.repeat(20_000);
    const digest = buildAgentState({
      template: RESEARCH_V1, state: research, stage, steps: [],
      bundles: { [stage.id]: { versions: [{ content: long }] } } as never,
      stageEvaluation: { stageId: stage.id, canAdvance: false, criteria: [], unmet: [] },
    });
    expect(digest.artifact_excerpt.length).toBeLessThanOrEqual(ARTIFACT_EXCERPT_CHARS);
    expect(digest.artifact_excerpt.endsWith('[… trimmed …]')).toBe(true);
  });

  it('uses the same cap as AgentState in promptmaster/agent.py', async () => {
    const { ARTIFACT_EXCERPT_CHARS } = await import('./digest');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const py = readFileSync(join(process.cwd(), '..', 'backend', 'promptmaster', 'agent.py'), 'utf8');
    const cap = py.match(/artifact_excerpt: str = Field\(default="", max_length=([\d_]+)\)/)?.[1];
    expect(Number(cap?.replace(/_/g, ''))).toBe(ARTIFACT_EXCERPT_CHARS);
  });
});

describe('the budget is a cap', () => {
  it('a computation needs room for its interpretation too', () => {
    expect(fitsBudget('derive', 24, 25)).toBe(true);
    expect(fitsBudget('run_computation', 24, 25)).toBe(false);
    expect(fitsBudget('run_computation', 23, 25)).toBe(true);
  });
});

describe('plannedBeforeLatestChange — PM-23, a suggestion about a stage that has since moved on', () => {
  const planned = { started_at: '2026-09-27T10:00:00Z' };
  it('is outdated once a newer version or a newer check exists', () => {
    expect(plannedBeforeLatestChange(planned, ['2026-09-27T10:05:00Z', null])).toBe(true);
    expect(plannedBeforeLatestChange(planned, [null, '2026-09-27T10:05:00Z'])).toBe(true);
  });
  it('is current when everything it read predates it — including the check that led to it', () => {
    expect(plannedBeforeLatestChange(planned, ['2026-09-27T09:00:00Z', '2026-09-27T09:59:59Z'])).toBe(false);
    expect(plannedBeforeLatestChange(planned, [undefined, null])).toBe(false);
    expect(plannedBeforeLatestChange({ started_at: '' }, ['2026-09-27T10:05:00Z'])).toBe(false);
  });
});

describe('B0: the planner sees what exists on outline, long-form and review stages', () => {
  const book = initialState(BOOK_V1);
  const stage = (id: string) => BOOK_V1.stages.find((s) => s.id === id)!;
  const evaluation = (id: string) => ({ stageId: id, canAdvance: false, criteria: [], unmet: [] });

  it('an outline stage reports its sections and approval, and excerpts titles rather than JSON', async () => {
    const { buildAgentState } = await import('./digest');
    const content = JSON.stringify({ schema: 1, items: [{ id: 'a', title: 'Habitat', abstract: 'Where they live' }, { id: 'b', title: 'Diet', abstract: '' }], orphans: [] });
    const digest = buildAgentState({
      template: BOOK_V1, state: book, stage: stage('outline'), steps: [], stageEvaluation: evaluation('outline'),
      bundles: { outline: { artifact: { id: 'a', stage_id: 'outline', long_form: null }, versions: [{ id: 'v', content }] } } as never,
    });
    expect(digest.outline).toEqual({ sections: ['1. Habitat — Where they live', '2. Diet'], named_count: 2, approved: false });
    expect(digest.artifact_excerpt).toBe('1. Habitat — Where they live\n2. Diet');
    expect(digest.tools).toEqual({ literature: false });
  });

  it('a long-form stage reports the sections written and unwritten — not "(empty)"', async () => {
    const { buildAgentState } = await import('./digest');
    const outline = [
      { id: 's1', title: 'Habitat', status: 'complete', content: 'Giraffes live on the savannah.' },
      { id: 's2', title: 'Diet', status: 'pending', content: '' },
    ];
    const bundles = { drafting: { artifact: { id: 'm', stage_id: 'drafting', long_form: { outline } }, versions: [] } } as never;
    const digest = buildAgentState({
      template: BOOK_V1, state: book, stage: stage('drafting'), steps: [], stageEvaluation: evaluation('drafting'), bundles, pendingJobs: 1,
    });
    expect(digest.manuscript).toEqual({
      total: 2, complete: 1, pending_jobs: 1, written: ['1. Habitat'], unwritten: ['2. Diet'],
      stage_label: 'Drafting', words: 5, own: true, excerpt: '',
    });
    expect(digest.artifact_excerpt).toContain('## 1. Habitat');
    // Revision reads the same manuscript.
    const revision = buildAgentState({
      template: BOOK_V1, state: book, stage: stage('revision'), steps: [], stageEvaluation: evaluation('revision'), bundles,
    });
    expect(revision.manuscript?.complete).toBe(1);
  });

  it('a review stage reports the findings and how many are undecided', async () => {
    const { buildAgentState } = await import('./digest');
    const { serializeItems } = await import('@/lib/workflow/stage-artifact');
    const content = serializeItems([
      { id: 'i1', finding: 'Ch 3 repeats Ch 1', where: 'Ch 3', severity: 'high', status: 'accepted' },
      { id: 'i2', finding: 'Terminology drifts', where: 'Ch 2', severity: 'low' },
    ]);
    const digest = buildAgentState({
      template: BOOK_V1, state: book, stage: stage('continuity'), steps: [], stageEvaluation: evaluation('continuity'),
      bundles: { continuity: { artifact: { id: 'c', stage_id: 'continuity', long_form: null }, versions: [{ id: 'v', content }] } } as never,
    });
    expect(digest.findings).toEqual({ total: 2, triaged: 1, sample: ['Terminology drifts'] });
    expect(digest.artifact_excerpt).toBe('i1 [accepted] Ch 3 repeats Ch 1\ni2 [undecided] Terminology drifts');
  });

  it('a run table is numbered, and with data attached says a computation can carry a row out', async () => {
    const { buildAgentState } = await import('./digest');
    const { serializeItems } = await import('@/lib/workflow/stage-artifact');
    const experiment = RESEARCH_V1.stages.find((s) => s.id === 'experiment')!;
    const content = serializeItems([
      { id: 'r1', run: 'Count the accounts', status: 'not_run', reason: 'No data.', status_source: 'model' },
      { id: 'r2', run: 'Compare cohorts' },
    ]);
    const args = {
      template: RESEARCH_V1, state: research, stage: experiment, steps: [],
      stageEvaluation: { stageId: 'experiment', canAdvance: false, criteria: [], unmet: [] },
      bundles: { experiment: { artifact: { id: 'e', stage_id: 'experiment', long_form: null }, versions: [{ id: 'v', content }] } } as never,
    };
    expect(buildAgentState(args).artifact_excerpt).toBe('1. [not_run] Count the accounts\n2. [undecided] Compare cohorts');
    const withData = buildAgentState({ ...args, dataFiles: [{ name: 'accounts.csv', path: '/data/accounts.csv', kind: 'table', columns: ['id'], sample: [], rows: 3 }] as never });
    expect(withData.artifact_excerpt).toContain('give the row\'s number as `row`');
    expect(withData.artifact_excerpt).toContain('A row no code can carry out is the user\'s to decide.');
  });

  it('a prose stage is unchanged: the head version, no facts', async () => {
    const { buildAgentState } = await import('./digest');
    const digest = buildAgentState({
      template: BOOK_V1, state: book, stage: stage('objective'), steps: [], stageEvaluation: evaluation('objective'),
      bundles: { objective: { artifact: { id: 'o', stage_id: 'objective', long_form: null }, versions: [{ id: 'v', content: 'Why dogs bark.' }] } } as never,
    });
    expect(digest.artifact_excerpt).toBe('Why dogs bark.');
    expect(digest.outline).toBeUndefined();
    expect(digest.manuscript).toBeUndefined();
    expect(digest.findings).toBeUndefined();
  });
});

describe('B0: a move the run cannot perform is not offered', () => {
  it('check_literature is offered only with a literature tool', () => {
    const stage = RESEARCH_V1.stages[0];
    expect(allowedActions(RESEARCH_V1, research, stage, false)).not.toContain('check_literature');
    expect(allowedActions(RESEARCH_V1, research, stage, false, { literature: true })).toContain('check_literature');
  });

  it('a works table the user approved is not looked up again into a new version (12 Dec production pass)', () => {
    const literature = RESEARCH_V1.stages.find((s) => s.id === 'literature')!;
    const other = RESEARCH_V1.stages.find((s) => s.id === 'method')!;
    expect(allowedActions(RESEARCH_V1, research, literature, true, { literature: true }, { approvedHead: true })).not.toContain('check_literature');
    expect(allowedActions(RESEARCH_V1, research, literature, true, { literature: true }, { approvedHead: false })).toContain('check_literature');
    // From a stage with no works table, a lookup only reports and saves nothing there.
    expect(allowedActions(RESEARCH_V1, research, other, true, { literature: true }, { approvedHead: true })).toContain('check_literature');
  });
});

describe("B2b: the stage's own work is offered only while its preconditions hold", () => {
  const book = initialState(BOOK_V1);
  const stage = (id: string) => BOOK_V1.stages.find((s) => s.id === id)!;
  const outlineFacts = (namedSections: number) => ({
    outline: { artifact: { id: 'o' }, doc: { schema: 1, items: [], orphans: [] }, head: null, headApproved: false, approved: false, namedSections, unsavedDraft: false },
  }) as never;
  const manuscript = (over: Record<string, unknown>) => ({
    manuscript: {
      artifact: { id: 'm' }, holderStageId: 'drafting', outline: [], total: 2, complete: 0, jobs: [], pendingJobs: [], stopped: [],
      approvedOutlineVersionId: 'ov', brief: null, revisedInStage: 0, ...over,
    },
  }) as never;

  it('generate_outline on a drafting stage that holds a derived outline with nothing in it (1 Oct, item 4)', () => {
    const drafting = RESEARCH_V1.stages.find((s) => s.id === RESEARCH_V1.derived_outline!.stage_id)!;
    expect(allowedActions(RESEARCH_V1, research, drafting, false, undefined, outlineFacts(0))).toContain('generate_outline');
    expect(allowedActions(RESEARCH_V1, research, drafting, false, undefined, outlineFacts(4))).not.toContain('generate_outline');
    // No outline read for the stage: nothing to say about it either way.
    expect(allowedActions(RESEARCH_V1, research, drafting, false)).not.toContain('generate_outline');
  });

  it('generate_outline only on an empty outline stage', () => {
    expect(allowedActions(BOOK_V1, book, stage('outline'), false, undefined, outlineFacts(0))).toContain('generate_outline');
    expect(allowedActions(BOOK_V1, book, stage('outline'), false, undefined, outlineFacts(3))).not.toContain('generate_outline');
    expect(allowedActions(BOOK_V1, book, stage('outline'), false)).not.toContain('generate_outline');
  });

  it('draft_sections needs an approved outline, unwritten sections and no job in flight', () => {
    const drafting = stage('drafting');
    expect(allowedActions(BOOK_V1, book, drafting, false, undefined, manuscript({}))).toContain('draft_sections');
    expect(allowedActions(BOOK_V1, book, drafting, false, undefined, manuscript({ approvedOutlineVersionId: null }))).not.toContain('draft_sections');
    expect(allowedActions(BOOK_V1, book, drafting, false, undefined, manuscript({ complete: 2 }))).not.toContain('draft_sections');
    expect(allowedActions(BOOK_V1, book, drafting, false, undefined, manuscript({ pendingJobs: [{ id: 'j' }] }))).not.toContain('draft_sections');
  });

  it('revise_sections needs a brief, written sections, and a pass not yet done', () => {
    const revision = stage('revision');
    const brief = { stageLabel: 'Revision', instruction: '', findings: [], sources: [] };
    expect(allowedActions(BOOK_V1, book, revision, false, undefined, manuscript({ brief, complete: 2 }))).toContain('revise_sections');
    expect(allowedActions(BOOK_V1, book, revision, false, undefined, manuscript({ brief, complete: 2, revisedInStage: 2 }))).not.toContain('revise_sections');
    expect(allowedActions(BOOK_V1, book, revision, false, undefined, manuscript({ brief, complete: 0 }))).not.toContain('revise_sections');
    // Never draft_sections on a revision stage: the brief says what it is.
    expect(allowedActions(BOOK_V1, book, revision, false, undefined, manuscript({ brief, complete: 1 }))).not.toContain('draft_sections');
  });

  it('apply_findings only when the latest check is about the head and found something', () => {
    const objective = stage('objective');
    expect(allowedActions(BOOK_V1, book, objective, true, undefined, { evaluationFindings: { count: 2, aboutHead: true } })).toContain('apply_findings');
    expect(allowedActions(BOOK_V1, book, objective, true, undefined, { evaluationFindings: { count: 0, aboutHead: true } })).not.toContain('apply_findings');
    expect(allowedActions(BOOK_V1, book, objective, true, undefined, { evaluationFindings: { count: 2, aboutHead: false } })).not.toContain('apply_findings');
    expect(allowedActions(BOOK_V1, book, objective, false, undefined, { evaluationFindings: { count: 2, aboutHead: true } })).not.toContain('apply_findings');
  });
});

describe('B3: triage_findings is offered only while routine rows are undecided', () => {
  const book = initialState(BOOK_V1);
  const continuity = BOOK_V1.stages.find((s) => s.id === 'continuity')!;
  const review = (routine: number, material: number) => ({
    review: { items: [], schema: {}, routine: Array.from({ length: routine }, (_, i) => ({ id: `r${i}` })), material: Array.from({ length: material }, (_, i) => ({ id: `m${i}` })) },
  }) as never;
  it('yes with routine rows; no with only material; no with none', () => {
    expect(allowedActions(BOOK_V1, book, continuity, true, undefined, review(2, 1))).toContain('triage_findings');
    expect(allowedActions(BOOK_V1, book, continuity, true, undefined, review(0, 1))).not.toContain('triage_findings');
    expect(allowedActions(BOOK_V1, book, continuity, true, undefined, {})).not.toContain('triage_findings');
  });
});

describe('a drafted review table is decided, never checked or regenerated by Go (end-to-end pass, 2026-09-29)', () => {
  const book = initialState(BOOK_V1);
  const critique = BOOK_V1.stages.find((s) => s.id === 'critique')!;
  it('offers draft_stage while empty, and no prose moves once drafted', () => {
    expect(allowedActions(BOOK_V1, book, critique, false)).toContain('draft_stage');
    const drafted = allowedActions(BOOK_V1, book, critique, true, undefined, { evaluationFindings: { aboutHead: true, count: 2 } } as never);
    expect(drafted).not.toContain('evaluate_stage');
    expect(drafted).not.toContain('revise_stage');
    expect(drafted).not.toContain('apply_findings');
    expect(drafted).toContain('advance_stage');
  });
});

describe('withoutOverride: only the user moves past something required (1 Oct, item 8)', () => {
  const moves = ['revise_stage', 'advance_stage', 'request_user_decision'];
  it('an autonomous run is not offered the move while a required item is open', () => {
    expect(withoutOverride(moves, false, 'autonomous')).toEqual(['revise_stage', 'request_user_decision']);
    expect(withoutOverride(moves, true, 'autonomous')).toEqual(moves);
  });
  it('under Guided and Checkpoint it is proposed, and the user\'s Approve is the override', () => {
    expect(withoutOverride(moves, false, 'guided')).toEqual(moves);
    expect(withoutOverride(moves, false, 'checkpoint')).toEqual(moves);
  });
});

describe('propose_skip: the order is a default (1 Oct, item 11)', () => {
  it('is offered on a stage the template lets you skip, and not on one it does not', () => {
    const literature = RESEARCH_V1.stages.find((s) => s.id === 'literature')!;
    const method = RESEARCH_V1.stages.find((s) => s.id === 'method')!;
    expect(literature.transitions.allow_skip).toBe(true);
    expect(allowedActions(RESEARCH_V1, research, literature, false)).toContain('propose_skip');
    expect(method.transitions.allow_skip).toBe(false);
    expect(allowedActions(RESEARCH_V1, research, method, false)).not.toContain('propose_skip');
  });
});

describe('withoutOverride: a stage whose requirements are met is not stuck (2 Oct, screenshot 2)', () => {
  const all = ['evaluate_stage', 'advance_stage', 'mark_blocked', 'request_user_decision', 'declare_objective_complete'];

  it('drops the stuck move when the stage can advance, under every policy', () => {
    for (const policy of ['guided', 'checkpoint', 'autonomous'] as const) {
      const kept = withoutOverride(all, true, policy);
      expect(kept).not.toContain('mark_blocked');
      expect(kept).toContain('advance_stage');
    }
  });

  it('keeps the stuck move while something blocking is open', () => {
    expect(withoutOverride(all, false, 'guided')).toContain('mark_blocked');
    // Autonomous may not override, but it may still say it is stuck.
    const autonomous = withoutOverride(all, false, 'autonomous');
    expect(autonomous).toContain('mark_blocked');
    expect(autonomous).not.toContain('advance_stage');
  });

  it('keeps the stuck move on the last stage, where there is nowhere to advance to', () => {
    expect(withoutOverride(['mark_blocked', 'declare_objective_complete'], true, 'guided')).toContain('mark_blocked');
  });
});

describe('a run going round in circles stops (2 Oct, screenshot 7)', () => {
  it('two moves taking turns on one stage is no progress; a third move breaks the pattern', () => {
    const check = (idx: number) => step({ idx, action_key: 'evaluate_stage' });
    const apply = (idx: number) => step({ idx, action_key: 'apply_findings' });
    const circle = [check(0), apply(1), check(2), apply(3), check(4), apply(5)];
    expect(alternating(circle)).toEqual(['evaluate_stage', 'apply_findings']);
    expect(noProgress(circle)).toBe(true);
    expect(preempt({ ...base, steps: circle })?.reason).toBe(
      'Going round in circles: "Check this stage" and "Apply the findings" have been taking turns on this stage without it moving on. It needs your direction.'
    );
    // A check, a revision and a second check is ordinary work, not a loop.
    expect(alternating([check(0), apply(1), check(2), apply(3)])).toBeNull();
    expect(alternating([...circle.slice(0, 5), step({ idx: 5, action_key: 'advance_stage' })])).toBeNull();
    // Different stages are different work.
    expect(alternating([check(0), apply(1), check(2), apply(3), { ...check(4), stage_id: 'other' }, apply(5)])).toBeNull();
  });

  it('a fingerprint changes when the project does, and not otherwise', () => {
    const bundles = { experiment: { artifact: null, versions: [{ id: 'v1' }] } } as never;
    const evaluation: StageEvaluation = { stageId: 'experiment', canAdvance: false, criteria: [{ id: 'a', label: 'A', satisfied: false, blocking: true }], unmet: [] };
    const base = { state: research, bundles, events: [1, 2], facts: {}, stageEvaluation: evaluation };
    const same = stateFingerprint(base);
    expect(stateFingerprint({ ...base, facts: {} })).toBe(same);
    expect(stateFingerprint({ ...base, events: [1, 2, 3] })).not.toBe(same);
    expect(stateFingerprint({ ...base, bundles: { experiment: { artifact: null, versions: [{ id: 'v2' }] } } as never })).not.toBe(same);
    expect(stateFingerprint({ ...base, stageEvaluation: { ...evaluation, criteria: [{ id: 'a', label: 'A', satisfied: true, blocking: true }] } })).not.toBe(same);
    expect(stateFingerprint({ ...base, state: { ...research, current_stage_id: 'literature' } })).not.toBe(same);
    // A saved web source is a change (Sean, 23 Oct).
    expect(stateFingerprint({ ...base, sources: 5 })).not.toBe(stateFingerprint({ ...base, sources: 0 }));
  });

  it('three performed moves that left the project as it was is a stop, said as what to do', () => {
    // The first read is the project before the moves: three idle moves are four equal reads.
    expect(noChange(['x', 'x'])).toBeNull();
    expect(noChange(['x', 'x', 'x'])).toBeNull();
    expect(noChange(['y', 'x', 'x', 'x', 'x'])).toMatch(/^The last 3 moves changed nothing on this stage/);
    expect(noChange(['x', 'x', 'y'])).toBeNull();
  });

  it('a move, a refused search and a search that saved sources is not a stop (Sean, 23 Oct)', () => {
    // Before; after moving to Literature; after the refused search; after five sources were saved.
    expect(noChange(['question', 'literature', 'literature'])).toBeNull();
    expect(noChange(['question', 'literature', 'literature', 'literature|sources:5'])).toBeNull();
    // Even had the search saved nothing, two idle moves are not three.
    expect(noChange(['question', 'literature', 'literature', 'literature'])).toBeNull();
  });
});

describe('Go stops polishing a stage that is good enough (production Research pass, 3 Oct)', () => {
  const allowed = ['evaluate_stage', 'apply_findings', 'revise_stage', 'advance_stage', 'request_user_decision'];

  it('keeps polishing while there is room', () => {
    expect(withoutEndlessPolish(allowed, 1, true)).toEqual(allowed);
    expect(withoutEndlessPolish(allowed, 3, false)).toEqual(allowed);
  });

  it('moves on after two polishing moves once the stage can advance', () => {
    expect(withoutEndlessPolish(allowed, 2, true)).toEqual(['advance_stage', 'request_user_decision']);
  });

  it('never polishes one stage more than four times in a run', () => {
    expect(withoutEndlessPolish(allowed, 4, false)).toEqual(['advance_stage', 'request_user_decision']);
  });

  it('still checks a version nothing has checked: that is not polish (28 Nov, production pass, L-320)', () => {
    expect(withoutEndlessPolish(allowed, 4, false, false, false, true)).toEqual(['evaluate_stage', 'advance_stage', 'request_user_decision']);
  });
});

describe('a computation that settled every run is not run again (production Research pass, 3 Oct)', () => {
  const schema = ITEM_SCHEMAS.runs;
  const allowed = ['run_computation', 'advance_stage'];
  const done = schema.statuses!.find((s) => s.value === 'completed')!.value;

  it('is offered while a planned run has no result', () => {
    expect(withoutSettledRuns(allowed, { schema, items: [{ id: 'a', status: done }, { id: 'b' }] })).toEqual(allowed);
  });

  it('is not offered once every run has one', () => {
    expect(withoutSettledRuns(allowed, { schema, items: [{ id: 'a', status: done }, { id: 'b', status: done }] })).toEqual(['advance_stage']);
  });

  it('counts a computation and its interpretation as one move, not two taking turns', () => {
    const pairs = [1, 2, 3].flatMap(() => [step({ action_key: 'run_computation' }), step({ action_key: 'interpret_result' })]);
    expect(alternating(pairs)).toBeNull();
  });
});

describe('polishSinceDirection: the user asking for a revision restarts the polish count (5 Oct, production)', () => {
  const step = (action_key: string, stage_id = 'literature') => ({ action_key, stage_id });
  const loop = [step('check_literature'), step('revise_stage'), step('check_literature'), step('revise_stage'), step('evaluate_stage'), step('revise_stage'), step('revise_stage')];

  it('counts every polishing move on the stage while the user has said nothing', () => {
    expect(polishSinceDirection(loop, 'literature')).toBe(5);
  });

  it('counts only what came after the user\'s answer', () => {
    expect(polishSinceDirection([...loop, step('user_answer')], 'literature')).toBe(0);
    expect(polishSinceDirection([...loop, step('user_answer'), step('revise_stage')], 'literature')).toBe(1);
  });

  it('counts only this stage', () => {
    expect(polishSinceDirection([step('revise_stage', 'question'), step('revise_stage')], 'literature')).toBe(1);
  });
});

describe('a version the user wrote restarts the count on its stage (8 Dec, production pass on a copy of the notice)', () => {
  // Go's repairs of Final handoff v1–v3, then the user's own edit v5 quoting 9:00 a.m. as Draft notice v2.
  const at = (m: number) => `2026-12-08T02:${String(m).padStart(2, '0')}:00Z`;
  const step = (action_key: string, m: number) => ({ action_key, stage_id: 'final_handoff', started_at: at(m) });
  const before = [step('evaluate_stage', 15), step('apply_findings', 16), step('evaluate_stage', 16), step('apply_findings', 16), step('evaluate_stage', 17)];

  it('counts nothing Go did before the user wrote the head', () => {
    const head = { source_operation: 'stage_edit', created_at: '2026-12-08T04:04:42Z' };
    expect(polishSinceDirection(before, 'final_handoff')).toBe(5);
    expect(polishSinceDirection(before, 'final_handoff', userWroteHeadAt(head))).toBe(0);
    const after = { action_key: 'apply_findings', stage_id: 'final_handoff', started_at: '2026-12-08T04:20:00Z' };
    expect(polishSinceDirection([...before, after], 'final_handoff', userWroteHeadAt(head))).toBe(1);
  });

  it('a head Go wrote keeps the whole count', () => {
    expect(userWroteHeadAt({ source_operation: 'agent_apply', created_at: '2026-12-08T04:04:42Z' })).toBeNull();
    expect(userWroteHeadAt(undefined)).toBeNull();
  });
});

describe('an exploration round ends in a proposed round, not the write-up (production pass, 4 Oct)', () => {
  const ids = EXPLORATION_V1.stages.map((s) => s.id);
  const events = ids.slice(0, ids.indexOf('next_question')).map((id, i) => ({
    type: 'stage_completed' as const, stage_id: id, to_stage_id: ids[i + 1], actor: 'user' as const, created_at: `2026-10-04T00:00:0${i}Z`,
  }));
  const state = projectState(EXPLORATION_V1, events);
  const next = getStage(EXPLORATION_V1, 'next_question')!;

  it('offers the next round and not moving on, once the question is drafted', () => {
    const allowed = allowedActions(EXPLORATION_V1, state, next, true);
    expect(allowed).toContain('propose_next_round');
    expect(allowed).not.toContain('advance_stage');
    expect(allowed).not.toContain('declare_objective_complete');
  });

  it('still lets Go move on from the other stages of a round', () => {
    const findingsState = projectState(EXPLORATION_V1, events.slice(0, ids.indexOf('findings')));
    expect(allowedActions(EXPLORATION_V1, findingsState, getStage(EXPLORATION_V1, 'findings')!, true)).toContain('advance_stage');
  });
});

describe('each exploration round is drafted afresh (production pass, 4 Oct)', () => {
  const ids = EXPLORATION_V1.stages.map((s) => s.id);
  const events = ids.slice(0, ids.indexOf('findings')).map((id, i) => ({
    type: 'stage_completed' as const, stage_id: id, to_stage_id: ids[i + 1], actor: 'user' as const, created_at: `2026-10-04T00:00:0${i}Z`,
  }));
  const state = projectState(EXPLORATION_V1, events);
  const findings = getStage(EXPLORATION_V1, 'findings')!;

  it('drafts a re-entered stage before moving on', () => {
    const allowed = allowedActions(EXPLORATION_V1, state, findings, false);
    expect(allowed).toContain('draft_stage');
    expect(allowed).not.toContain('advance_stage');
  });

  it('moves on once this round has its draft', () => {
    expect(allowedActions(EXPLORATION_V1, state, findings, true)).toContain('advance_stage');
  });
});

describe('the stages of a round stay on their task (production pass, 5 Oct)', () => {
  const ids = EXPLORATION_V1.stages.map((s) => s.id);
  const events = ids.slice(0, ids.indexOf('next_question')).map((id, i) => ({
    type: 'stage_completed' as const, stage_id: id, to_stage_id: ids[i + 1], actor: 'user' as const, created_at: `2026-10-05T00:00:0${i}Z`,
  }));
  const state = projectState(EXPLORATION_V1, events);
  const next = getStage(EXPLORATION_V1, 'next_question')!;

  it('a stage holding last round\'s draft is drafted, nothing else', () => {
    expect(allowedActions(EXPLORATION_V1, state, next, false, LIVE_TOOLS)).toEqual(['draft_stage', 'request_user_decision']);
  });

  it('the stage that closes a round proposes the next one rather than reasoning further', () => {
    const allowed = allowedActions(EXPLORATION_V1, state, next, true, LIVE_TOOLS);
    expect(allowed).toContain('propose_next_round');
    expect(allowed).not.toContain('derive');
    expect(allowed).not.toContain('check_literature');
  });

  it('the other stages of a round may still reason', () => {
    const findingsState = projectState(EXPLORATION_V1, events.slice(0, ids.indexOf('findings')));
    expect(allowedActions(EXPLORATION_V1, findingsState, getStage(EXPLORATION_V1, 'findings')!, true, LIVE_TOOLS)).toContain('derive');
  });
});

describe('R1c: propose_statuses is offered while a check table has rows with neither a decision nor a proposal', () => {
  const alternatives = getStage(RESEARCH_V1, 'alternatives')!;
  const schema = itemSchemaFor(alternatives);
  const facts = (items: { id: string; [k: string]: string }[]) => ({ review: { items, schema, routine: [], material: items, outcome: true } });
  it('offered for an unmarked row, not once every row is proposed or decided', () => {
    expect(allowedActions(RESEARCH_V1, research, alternatives, true, undefined, facts([{ id: 'a', explanation: 'x' }]) as never)).toContain('propose_statuses');
    expect(allowedActions(RESEARCH_V1, research, alternatives, true, undefined, facts([{ id: 'a', explanation: 'x', status: 'ruled_out', status_source: 'proposed' }]) as never)).not.toContain('propose_statuses');
    expect(allowedActions(RESEARCH_V1, research, alternatives, true, undefined, facts([{ id: 'a', explanation: 'x', status: 'ruled_out', status_source: 'user' }]) as never)).not.toContain('propose_statuses');
  });
});

describe('code a deliverable asks to have checked runs in any workflow (M3; Sean, 7 Oct, email 3)', () => {
  it('Single output offers "Run a computation" only when its draft holds code the objective asks to test', () => {
    const output = getStage(SINGLE_OUTPUT_V1, 'output')!;
    const state = initialState(SINGLE_OUTPUT_V1);
    const code = { language: 'python' as const, code: 'print(1)' };
    expect(allowedActions(SINGLE_OUTPUT_V1, state, output, true, LIVE_TOOLS, { code })).toContain('run_computation');
    expect(allowedActions(SINGLE_OUTPUT_V1, state, output, true, LIVE_TOOLS, {})).not.toContain('run_computation');
  });
});

describe('a derivation reaches the document (C4; Sean, 6 Oct, sequence test)', () => {
  const derive = step({ action_key: 'derive', stage_id: 'analysis', status: 'succeeded', output: 'S_n = F_{n+2} - 1, proved by induction.' });
  const saved = step({ action_key: 'revise_stage', stage_id: 'analysis', status: 'succeeded', changes: { version_ids: ['v2'] } });

  it('a derivation not yet saved is what the next revision applies', () => {
    expect(unsavedDerivation([derive], 'analysis')).toEqual({ label: 'Derive', output: 'S_n = F_{n+2} - 1, proved by induction.', action_key: 'derive' });
    expect(unsavedDerivation([derive, saved], 'analysis')).toBeNull();
    expect(unsavedDerivation([derive], 'results')).toBeNull();
  });
});

describe('a repeated derivation is saved, not repeated (9 Oct, production replay)', () => {
  const derive = step({ action_key: 'derive', stage_id: 'analysis', status: 'succeeded', output: 'Binet: a_n = (phi^n - psi^n)/sqrt(5), proved by induction.' });
  it('the same reasoning move again, with its result unsaved, becomes the save', () => {
    const saving = saveInsteadOfRepeating({ action_key: 'derive' }, [derive], 'analysis', ['derive', 'revise_stage'], true);
    expect(saving).toMatchObject({ action_key: 'revise_stage' });
    expect(saving!.params.instruction).toContain('Put the result of the "Derive" step into this stage');
  });
  it('a different reasoning move, no draft, or nothing unsaved: the choice stands', () => {
    expect(saveInsteadOfRepeating({ action_key: 'prove' }, [derive], 'analysis', ['prove', 'revise_stage'], true)).toBeNull();
    expect(saveInsteadOfRepeating({ action_key: 'derive' }, [derive], 'analysis', ['derive', 'revise_stage'], false)).toBeNull();
    expect(saveInsteadOfRepeating({ action_key: 'derive' }, [], 'analysis', ['derive', 'revise_stage'], true)).toBeNull();
  });
});

describe('a repeated derivation on a finished table moves on (9 Oct, production replay)', () => {
  const derive = step({ action_key: 'derive', stage_id: 'experiment', status: 'succeeded', output: 'S_5 = 12 = a_7 - 1.' });
  it('no revision possible, stage ready: the repeat becomes moving on', () => {
    expect(saveInsteadOfRepeating({ action_key: 'derive' }, [derive], 'experiment', ['derive', 'advance_stage'], true, true)).toMatchObject({ action_key: 'advance_stage' });
  });
  it('not ready, or not offered: the choice stands', () => {
    expect(saveInsteadOfRepeating({ action_key: 'derive' }, [derive], 'experiment', ['derive', 'advance_stage'], true, false)).toBeNull();
    expect(saveInsteadOfRepeating({ action_key: 'derive' }, [derive], 'experiment', ['derive'], true, true)).toBeNull();
  });
});

describe('an unchanged deliverable is not judged again (9 Oct, production replay)', () => {
  const judged = step({ action_key: 'declare_objective_complete', stage_id: 'drafting', status: 'succeeded', output: 'The objective is not met yet: the report leaves the n = 5 check open.' });
  const allowed = ['declare_objective_complete', 'advance_stage'];
  it('judged not met, nothing saved since, stage ready: moves on to the stages that revise it', () => {
    expect(moveOnInsteadOfRejudging({ action_key: 'declare_objective_complete' }, [judged], 'drafting', allowed, true)).toMatchObject({ action_key: 'advance_stage' });
  });
  it('something saved since, a "met" verdict, not ready, or another move: the choice stands', () => {
    const saved = step({ action_key: 'revise_stage', stage_id: 'drafting', status: 'succeeded', changes: { version_ids: ['v2'] } });
    const met = step({ ...judged, output: 'The objective is met: "S_5 = 12".' });
    expect(moveOnInsteadOfRejudging({ action_key: 'declare_objective_complete' }, [judged, saved], 'drafting', allowed, true)).toBeNull();
    expect(moveOnInsteadOfRejudging({ action_key: 'declare_objective_complete' }, [met], 'drafting', allowed, true)).toBeNull();
    expect(moveOnInsteadOfRejudging({ action_key: 'declare_objective_complete' }, [judged], 'drafting', allowed, false)).toBeNull();
    expect(moveOnInsteadOfRejudging({ action_key: 'derive' }, [judged], 'drafting', allowed, true)).toBeNull();
    expect(moveOnInsteadOfRejudging({ action_key: 'declare_objective_complete' }, [], 'drafting', allowed, true)).toBeNull();
  });
});

describe('runAttemptsFor (Q1a, 9 Oct)', () => {
  const schema = ITEM_SCHEMAS.runs;
  const ours = (id: string, extra = {}) => ({ id, run: 'Compute it', producible_by: 'PromptMaster — from the stated equation', status: 'not_run', status_source: 'model', reason: 'No data.', ...extra });
  const theirs = (id: string) => ({ id, run: 'Survey people', producible_by: 'Needs a person — participants', status: 'not_run', status_source: 'model', reason: 'No participants.' });

  it('with no data, only the rows PromptMaster can carry out are tried', () => {
    const review = { schema, items: [ours('a'), theirs('b'), ours('c')] };
    expect(runAttemptsFor(review, ['run_computation'], false, 0)).toBe(2);
  });

  it('with data, every row is tried once, as before', () => {
    expect(runAttemptsFor({ schema, items: [theirs('a'), theirs('b')] }, ['run_computation'], true, 1)).toBe(1);
  });

  it('a row a run has settled, or the user decided, is not tried again', () => {
    const review = { schema, items: [ours('a', { status: 'not_run', status_source: 'sandbox' }), ours('b', { status_source: 'user' })] };
    expect(runAttemptsFor(review, ['run_computation'], false, 1)).toBe(0);
  });

  it('never more tries than rows, and none when a computation is not allowed', () => {
    expect(runAttemptsFor({ schema, items: [ours('a')] }, ['run_computation'], false, 1)).toBe(0);
    expect(runAttemptsFor({ schema, items: [ours('a')] }, [], false, 0)).toBe(0);
  });

  it('the table stays open until the row is tried, so Go is not waved on', () => {
    expect(withoutSettledRuns(['run_computation'], { schema, items: [ours('a')] })).toEqual(['run_computation']);
  });
});

describe('Q2: Go goes back when the analysis asks for more (Sean, 9 Oct)', () => {
  const analysis = RESEARCH_V1.stages.find((s) => s.id === 'analysis')!;
  const base = { template: RESEARCH_V1, stage: analysis, policy: 'autonomous' as const, routine: 'handle' as const, stageText: 'H2 is inconclusive: run 4 was not run.', steps: [] };

  it('offers the stages the template lets this one return to', () => {
    expect(returnTargets(base).map((t) => t.id)).toEqual(['experiment', 'method']);
  });

  it('only under Autonomous with routine decisions handed to Go, and when the saved work asks for more', () => {
    expect(returnTargets({ ...base, policy: 'guided' })).toEqual([]);
    expect(returnTargets({ ...base, routine: 'ask' })).toEqual([]);
    expect(returnTargets({ ...base, stageText: '' })).toEqual([]);
    expect(returnTargets({ ...base, stageText: 'H1 supported by runs 1–3; H2 not supported.' })).toEqual([]);
  });

  it('reads what asks for more work', () => {
    expect(asksForMoreWork('The verdict on H2 is inconclusive.')).toBe(true);
    expect(asksForMoreWork('Deciding it needs further runs at larger amplitude.')).toBe(true);
    expect(asksForMoreWork('An additional sweep over damping would settle it.')).toBe(true);
    expect(asksForMoreWork('Missing measurement: the record does not contain ΔT(75°).')).toBe(true);
    expect(asksForMoreWork('Both hypotheses are supported by the runs.')).toBe(false);
  });

  it('at most MAX_RETURNS times in a run chain', () => {
    const steps = Array.from({ length: MAX_RETURNS }, () => ({ action_key: 'return_to_stage', status: 'succeeded' }));
    expect(returnTargets({ ...base, steps })).toEqual([]);
    expect(returnTargets({ ...base, steps: steps.slice(1) }).length).toBeGreaterThan(0);
  });

  it('not in a writing workflow', () => {
    const book = { ...base, template: BOOK_V1, stage: BOOK_V1.stages.find((s) => s.transitions.allow_return_to.length)! };
    expect(returnTargets(book)).toEqual([]);
  });
});

describe('Q2b: going round in circles is reconsidered once', () => {
  const step = (action_key: string, idx: number) => ({ id: `s${idx}`, action_key, status: 'succeeded', stage_id: 'analysis', changes: {} }) as never;

  it('a repeat stop names the moves that repeated, for the loop to withdraw', () => {
    const state = projectState(RESEARCH_V1, []);
    const stop = preempt({ state, objective: 'o', stepsUsed: 3, budgetSteps: 25, steps: [step('derive', 1), step('derive', 2), step('derive', 3)] });
    expect(stop?.repeating).toEqual(['derive']);
  });

  it('the planner is told to choose a different kind of move', () => {
    expect(reconsiderNote(['derive'])).toMatch(/^RECONSIDER: "Derive" was tried repeatedly here and produced no new evidence\. Do not try it again\./);
    expect(reconsiderNote(['evaluate_stage', 'revise_stage'])).toContain('"Check this stage" and "Revise this stage" were');
  });
});

describe('checkVerdict: a planning stage is not held to the deliverable (production, 9 Oct)', () => {
  const head = { id: 'v2' };
  const evaluation = { version_id: 'v2', completeness_status: 'incomplete', completeness_reason: 'no computed examples', needs_realignment: false };
  const ctx = (group: string) => ({ latestEvaluation: evaluation as never, bundles: { s: { versions: [head] } } as never, stage: { id: 's', group } as never });

  it('a method is not refused for lacking the report\'s results', () => {
    expect(checkVerdict(ctx('planning'))).toBeNull();
  });

  it('a deliverable still is', () => {
    expect(checkVerdict(ctx('evaluation'))).toMatch(/incomplete \(no computed examples\)/);
  });
});

describe('withoutEndlessPolish: saving a reasoning result is not polish (production, 9 Oct)', () => {
  const allowed = ['derive', 'evaluate_stage', 'revise_stage', 'apply_findings', 'advance_stage'];

  it('a capped stage keeps Revise when a derivation is waiting to be saved', () => {
    expect(withoutEndlessPolish(allowed, POLISH_MAX, false, true)).toEqual(['derive', 'revise_stage', 'advance_stage']);
  });

  it('and loses it otherwise, as before', () => {
    expect(withoutEndlessPolish(allowed, POLISH_MAX, false)).toEqual(['derive', 'advance_stage']);
  });
});

describe('preempt: a failure recorded on its row is set aside, not a stop (production replay, 9 Oct)', () => {
  const failed = (set_aside?: string) => ({ action_key: 'run_computation', status: 'failed', stage_id: 'experiment', changes: set_aside ? { set_aside } : {} }) as never;

  it('two timed-out rows recorded on the table do not stop the run', () => {
    const state = projectState(RESEARCH_V1, []);
    expect(preempt({ state, objective: 'o', stepsUsed: 4, budgetSteps: 25, steps: [failed('Row 1: timed out'), failed('Row 2: timed out')] })).toBeNull();
  });

  it('two plain failures still do', () => {
    const state = projectState(RESEARCH_V1, []);
    expect(preempt({ state, objective: 'o', stepsUsed: 4, budgetSteps: 25, steps: [failed(), failed()] })?.status).toBe('failed');
  });

  describe('two failed repairs (9 Nov, production: the run ended with no way to say what to fix)', () => {
    const state = projectState(RESEARCH_V1, []);
    const repair = (stage_id: string) => ({ action_key: 'recheck_stage', status: 'failed', stage_id: 'final', params: { stage_id }, changes: {} }) as never;

    it('of one stage: a pause with the repair card, not a finished run', () => {
      const stop = preempt({ state, objective: 'o', stepsUsed: 4, budgetSteps: 25, steps: [repair('plan'), repair('plan')] });
      expect(stop).toMatchObject({ status: 'blocked', repairsFailedOn: 'plan' });
    });

    it('of two different stages, or a repair and something else: the run stops as before', () => {
      expect(preempt({ state, objective: 'o', stepsUsed: 4, budgetSteps: 25, steps: [repair('plan'), repair('docs')] })?.status).toBe('failed');
      expect(preempt({ state, objective: 'o', stepsUsed: 4, budgetSteps: 25, steps: [failed(), repair('plan')] })?.status).toBe('failed');
    });
  });
});

describe('reservedApprovalsToReopen: going back asks the user again (Q2e, production replay 9 Oct)', () => {
  const method = RESEARCH_V1.stages.find((s) => s.id === 'method')!;

  it('the approval the user gave on the stage Go goes back to is asked again', () => {
    expect(reservedApprovalsToReopen(method, { 'meth.analysisplan': true })).toEqual([{ id: 'meth.analysisplan', label: 'I approve this analysis plan for execution' }]);
  });

  it('nothing to reopen when nothing was approved there', () => {
    expect(reservedApprovalsToReopen(method, {})).toEqual([]);
    expect(reservedApprovalsToReopen(RESEARCH_V1.stages.find((s) => s.id === 'experiment')!, { 'meth.analysisplan': true })).toEqual([]);
  });
});

describe('a repair cascade stops (Sean, 10 Oct, email 7.6)', () => {
  const repair = (n: number, stageId: string): AgentStep =>
    ({ id: `r${n}`, step_index: n, action_key: 'recheck_stage', stage_id: 'critique', params: { stage_id: stageId }, status: 'succeeded', changes: { version_ids: [`v${n}`] }, output: 'Repaired.' }) as unknown as AgentStep;
  it('one stage repaired more than the cap in a run is going round in circles', () => {
    const steps = [1, 2, 3, 4].map((n) => repair(n, 'fact_check'));
    expect(repairedTooOften(steps.slice(0, REPAIRS_PER_STAGE_PER_RUN))).toBeNull();
    expect(repairedTooOften(steps)).toEqual({ stage: 'fact_check', times: 4 });
  });
  it('repairs of different stages are a cascade working through, not a loop', () => {
    expect(repairedTooOften(['a', 'b', 'c', 'd', 'e'].map((s, i) => repair(i, s)))).toBeNull();
  });
});

describe('a curated example on Go (6 Nov, production)', () => {
  const offered = async () => {
    const { SINGLE_OUTPUT_V1 } = await import('@/lib/workflow/templates/single-output.v1');
    const { initialState } = await import('@/lib/workflow/engine');
    const stage = SINGLE_OUTPUT_V1.stages.find((s) => s.id === 'output')!;
    return { template: SINGLE_OUTPUT_V1, state: initialState(SINGLE_OUTPUT_V1), stage };
  };

  it('does not check or rewrite what the example prepared for the reader to approve', async () => {
    const { template, state, stage } = await offered();
    const keys = allowedActions(template, state, stage, true, undefined, { prepared: true });
    expect(keys).not.toContain('evaluate_stage');
    expect(keys).not.toContain('revise_stage');
    expect(keys).not.toContain('apply_findings');
    // Edited, it is the user's text, and the ordinary moves are back.
    expect(allowedActions(template, state, stage, true, undefined, {})).toContain('evaluate_stage');
  });

  it('offers to judge a batch only when one was given', async () => {
    const { template, state, stage } = await offered();
    expect(allowedActions(template, state, stage, false, undefined, { batch: { offered: true, noun: 'deals' } })).toContain('assess_batch');
    expect(allowedActions(template, state, stage, false, undefined, { batch: { offered: false, noun: 'deals' } })).not.toContain('assess_batch');
  });
});

describe('going back after an answer that does not say so (6 Nov, production pass)', () => {
  // The project: asked on Final review whether to allow two phrases, the user
  // kept the rule, and the note to change was on Output. Go could only ask how.
  const answer = { action_key: 'user_answer', status: 'succeeded' };
  const asked = { action_key: 'request_user_decision', status: 'succeeded' };
  const base = async () => {
    const { SINGLE_OUTPUT_V1 } = await import('@/lib/workflow/templates/single-output.v1');
    return {
      template: SINGLE_OUTPUT_V1, stage: SINGLE_OUTPUT_V1.stages.find((s) => s.id === 'summary')!,
      policy: 'autonomous' as const, routine: 'handle' as const, steps: [asked, answer],
    };
  };

  it('offers the stages this one may go back to, on a workflow that is no investigation', async () => {
    const { returnsForAnswer } = await import('./policy');
    expect(returnsForAnswer(await base())).toEqual({
      mayGo: true,
      stages: [{ id: 'output', label: 'Output and evaluation' }, { id: 'realign', label: 'Realignment' }],
    });
  });

  it('leaves going back to the user unless the run may do it (the database checks the same)', async () => {
    const { returnsForAnswer } = await import('./policy');
    const b = await base();
    expect(returnsForAnswer({ ...b, routine: 'ask' })?.mayGo).toBe(false);
    expect(returnsForAnswer({ ...b, policy: 'guided' })?.mayGo).toBe(false);
    expect(returnsForAnswer({ ...b, routine: 'ask' })?.stages.map((s) => s.id)).toEqual(['output', 'realign']);
  });

  it('holds only until something has acted on the answer', async () => {
    const { returnsForAnswer } = await import('./policy');
    const b = await base();
    const after = (action_key: string) => returnsForAnswer({ ...b, steps: [asked, answer, { action_key, status: 'succeeded' }] });
    // Recording what it settled is not acting on it.
    expect(after('confirm_proposals')?.mayGo).toBe(true);
    expect(after('extract_facts')?.mayGo).toBe(true);
    expect(after('revise_stage')).toBeNull();
    expect(after('return_to_stage')).toBeNull();
    expect(after('request_user_decision')).toBeNull();
    expect(returnsForAnswer({ ...b, steps: [asked] })).toBeNull();
    expect(returnsForAnswer({ ...b, steps: [] })).toBeNull();
  });

  it('has nothing to offer on a stage with nowhere to go back to', async () => {
    const { returnsForAnswer } = await import('./policy');
    const b = await base();
    const input = b.template.stages.find((s) => s.id === 'input')!;
    expect(returnsForAnswer({ ...b, stage: input })).toBeNull();
  });

  it("past the run's own limit the question is the user's, whose returns are not limited", async () => {
    const { returnsForAnswer, MAX_RETURNS } = await import('./policy');
    const b = await base();
    const made = Array.from({ length: MAX_RETURNS }, () => ({ action_key: 'return_to_stage', status: 'succeeded' }));
    expect(returnsForAnswer({ ...b, steps: [...made, asked, answer] })?.mayGo).toBe(false);
  });
});

describe('a return the user chose in an answer (13 Oct, production pass)', () => {
  it('names the stage to go back to, once, and only one this stage may return to', async () => {
    const { answeredReturn } = await import('./policy');
    const { BOOK_V1 } = await import('@/lib/workflow/templates/book.v1');
    const critique = BOOK_V1.stages.find((s) => s.id === 'critique')!;
    const answer = { action_key: 'user_answer', status: 'succeeded', output: 'Go back to Revision and fix the screenplay first' };
    expect(answeredReturn(BOOK_V1, critique, [answer])).toMatchObject({ id: 'revision', label: 'Revision' });
    // Carried out already: not again.
    expect(answeredReturn(BOOK_V1, critique, [answer, { action_key: 'return_to_stage', status: 'succeeded' }])).toBeNull();
    // A stage it may not go back to, or no going back named: nothing.
    expect(answeredReturn(BOOK_V1, critique, [{ ...answer, output: 'Go back to Objective' }])).toBeNull();
    expect(answeredReturn(BOOK_V1, critique, [{ ...answer, output: 'Override and continue to Fact-check' }])).toBeNull();
    // In the words a person also uses.
    expect(answeredReturn(BOOK_V1, critique, [{ ...answer, output: 'Return to Revision and fix the screenplay first' }])).toMatchObject({ id: 'revision' });
    expect(answeredReturn(BOOK_V1, critique, [{ ...answer, output: 'Yes, returning to the Revision stage is right' }])).toMatchObject({ id: 'revision' });
  });

  it('a plain yes to Go asking to go back to a stage goes back to that stage (18 Oct, pilot)', async () => {
    const { answeredReturn } = await import('./policy');
    const { SINGLE_OUTPUT_V1 } = await import('@/lib/workflow/templates/single-output.v1');
    const summary = SINGLE_OUTPUT_V1.stages.find((s) => s.id === 'summary')!;
    const asked = {
      action_key: 'request_user_decision',
      status: 'succeeded',
      decision_question:
        'The current pack still opens with revision notes above the status summary, which breaks the three-sections-only rule. Shall we go back to Output and evaluation and remove them, so the pack starts with the status summary?',
      output: 'The current pack still opens with revision notes…\n\nThe button is "Go back to Output", under "More" at the bottom of the stage.',
    };
    const yes = { action_key: 'user_answer', status: 'succeeded', output: 'Yes, go back and remove the revision notes' };
    expect(answeredReturn(SINGLE_OUTPUT_V1, summary, [asked, yes])).toMatchObject({ id: 'output', label: 'Output and evaluation' });
    // Done once already: not again.
    expect(answeredReturn(SINGLE_OUTPUT_V1, summary, [asked, yes, { action_key: 'return_to_stage', status: 'succeeded' }])).toBeNull();
    // A no, or a yes with a reservation, is not a go-ahead.
    expect(answeredReturn(SINGLE_OUTPUT_V1, summary, [asked, { ...yes, output: 'No, keep the pack as it is' }])).toBeNull();
    expect(answeredReturn(SINGLE_OUTPUT_V1, summary, [asked, { ...yes, output: 'Yes, but leave the notes for now' }])).toBeNull();
    // A question that names no stage gives a yes nowhere to go.
    expect(answeredReturn(SINGLE_OUTPUT_V1, summary, [{ ...asked, decision_question: 'Shall I add the remaining budget?', output: '' }, yes])).toBeNull();
  });
});

describe('an unusable planner reply with nothing waiting on the user (8 Nov, production)', () => {
  it('drafts a stage that has no draft', () => {
    expect(unplannedMove(false, ['draft_stage', 'request_user_decision'])).toMatchObject({ action_key: 'draft_stage', needs_user_decision: false });
  });
  it('leaves everything else to the question it would have asked', () => {
    expect(unplannedMove(true, ['draft_stage'])).toBeNull();
    expect(unplannedMove(false, ['request_user_decision'])).toBeNull();
  });
});

import { SETUP_POLISH_MAX, isSetupStage, polishCapped as capped, withoutEndlessPolish as withoutPolish } from './policy';

describe('a setup stage gets one check (18 Nov, Sean, Executive Search: 4 checks and 4 apply rounds on the objective)', () => {
  const setup = { exit_criteria: [{ id: 'f', label: 'Objective set', check: 'auto', rule: { type: 'field_non_empty', field: 'objective' } }] } as never;
  const other = { exit_criteria: [{ id: 'a', label: 'I approve', check: 'manual' }] } as never;
  it('is the stage that asks for the setup fields', () => {
    expect(isSetupStage(setup)).toBe(true);
    expect(isSetupStage(other)).toBe(false);
  });
  it('one polish move once it can move on, two at most; other stages keep theirs', () => {
    expect(capped(1, true, true)).toBe(true);
    expect(capped(1, false, true)).toBe(false);
    expect(capped(SETUP_POLISH_MAX, false, true)).toBe(true);
    expect(capped(1, true, false)).toBe(false);
    expect(withoutPolish(['evaluate_stage', 'apply_findings', 'advance_stage'], 1, true, false, true)).toEqual(['advance_stage']);
  });
});

describe('a check whose routine approval was refused goes back to the records (30 Nov production pass, Alder Dock)', () => {
  const stage = (id: string, back: string[]) => ({ id, label: id, transitions: { allow_return_to: back } });
  const template = { key: 'custom_alder', stages: [stage('schedule', []), stage('roster', ['schedule']), stage('check', ['schedule', 'roster'])] } as never;
  const check = (template as { stages: unknown[] }).stages[2] as never;
  const base = { template, stage: check, policy: 'autonomous' as const, routine: 'handle' as const, stageText: 'i2: the roster labels the report location Supplied.', steps: [] };

  it('outside an investigation, a refused approval offers the records the check may return to', () => {
    expect(returnTargets(base)).toEqual([]);
    expect(returnTargets({ ...base, refusedApproval: true }).map((t) => t.id)).toEqual(['schedule', 'roster']);
  });
  it('still only under Autonomous with routine decisions handed to Go, and within MAX_RETURNS', () => {
    expect(returnTargets({ ...base, refusedApproval: true, policy: 'guided' })).toEqual([]);
    expect(returnTargets({ ...base, refusedApproval: true, routine: 'ask' })).toEqual([]);
    const steps = Array.from({ length: MAX_RETURNS }, () => ({ action_key: 'return_to_stage', status: 'succeeded' }));
    expect(returnTargets({ ...base, refusedApproval: true, steps })).toEqual([]);
  });
});

describe('going back never changes a record the user approved as it stands (L-320; 1 Dec production pass, Alder Dock)', () => {
  const stage = (id: string, back: string[]) => ({ id, label: id, transitions: { allow_return_to: back } });
  const template = { key: 'custom_alder', stages: [stage('schedule', []), stage('roster', ['schedule']), stage('check', ['schedule', 'roster'])] } as never;
  const check = (template as { stages: unknown[] }).stages[2] as never;
  it('the approved schedule is left out; the roster is still offered', () => {
    const base = { template, stage: check, policy: 'autonomous' as const, routine: 'handle' as const, stageText: '', steps: [], refusedApproval: true };
    expect(returnTargets({ ...base, approvedStageIds: new Set(['schedule']) }).map((t) => t.id)).toEqual(['roster']);
    expect(returnTargets({ ...base, approvedStageIds: new Set(['schedule', 'roster']) })).toEqual([]);
  });
});

describe('a change the user just made is judged before Go plans the next move', () => {
  it('waits while the change is judged, and goes on once it is', async () => {
    vi.useFakeTimers();
    let judging = true;
    const done = untilChangeJudged(() => judging, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1_500);
    judging = false;
    await vi.advanceTimersByTimeAsync(500);
    await expect(done).resolves.toBe(true);
    vi.useRealTimers();
  });

  it('does not wait at all when nothing is being judged', async () => {
    await expect(untilChangeJudged(() => false, new AbortController().signal)).resolves.toBe(true);
  });

  it('gives up after the limit, and on Stop', async () => {
    vi.useFakeTimers();
    const late = untilChangeJudged(() => true, new AbortController().signal, { maxMs: 2_000 });
    await vi.advanceTimersByTimeAsync(2_500);
    await expect(late).resolves.toBe(false);
    const stop = new AbortController();
    const stopped = untilChangeJudged(() => true, stop.signal);
    stop.abort();
    await vi.advanceTimersByTimeAsync(500);
    await expect(stopped).resolves.toBe(false);
    vi.useRealTimers();
  });
});

// Main's E2E, 9 Dec (go-return): straight after the user's answer, the objective check went first and the planner
// never read the answer ("Keep every word at seven letters …"), so Go did not go back to Output.
describe('an answer not yet acted on (L-489)', () => {
  it('is unread until a step other than a record follows it', async () => {
    const { answerNotActedOn } = await import('./policy');
    expect(answerNotActedOn([{ action_key: 'request_user_decision' }, { action_key: 'user_answer' }])).toBe(true);
    expect(answerNotActedOn([{ action_key: 'user_answer' }, { action_key: 'confirm_proposals' }])).toBe(true);
    expect(answerNotActedOn([{ action_key: 'user_answer' }, { action_key: 'return_to_stage' }])).toBe(false);
    expect(answerNotActedOn([{ action_key: 'advance_stage' }])).toBe(false);
  });
});
