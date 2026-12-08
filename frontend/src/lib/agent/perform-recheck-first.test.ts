import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 17 Nov (Sean): "a small change [should] get a quick check of the two drafts it
 * affects, while a bigger change gets a deeper review". A change to an earlier
 * stage reopens every finished stage after it; a reopened stage is now checked
 * against what changed before it is rewritten.
 */

const generateStageArtifact = vi.fn();
const assessChange = vi.fn();
const appendWorkflowEvent = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: {
    generateStageArtifact: (...a: unknown[]) => generateStageArtifact(...a),
    assessChange: (...a: unknown[]) => assessChange(...a),
    dependentClaims: async () => ({ claims: [] }),
    checkNewClaims: async () => ({ claims: [] }),
  },
}));
vi.mock('@/lib/supabase/workflow', () => ({
  appendWorkflowEvent: (...a: unknown[]) => appendWorkflowEvent(...a),
  listWorkflowEvents: vi.fn(async () => []),
}));
vi.mock('@/lib/supabase/sources', () => ({ saveSources: vi.fn(async () => []) }));

import { performStep, type PerformContext } from './perform';
import { upstreamChanges } from './recheck-first';
import { assertHonestOutcome } from './outcome';
import { SINGLE_OUTPUT_V1 } from '@/lib/workflow/templates/single-output.v1';

const SINCE = '2026-11-15T01:51:00Z';
const v = (id: string, n: number, content: string, created_at: string) => ({ id, version_number: n, content, source_operation: 'agent_revise', created_at, finish_reason: 'stop' });

function bundles(output = [v('o3', 3, '## Chapter 5: The Growth Story\nText.', '2026-11-14T00:00:00Z'), v('o4', 4, '## Chapter 5: Beyond the Growth Narrative\nText.', '2026-11-15T01:52:00Z')]) {
  return {
    input: { artifact: null, versions: [v('i1', 1, 'The brief.', '2026-11-01T00:00:00Z')] },
    output: { artifact: null, versions: output },
    realign: { artifact: { id: 'ar', summary: 'Moves the argument back to the objective: state pensions.' }, versions: [v('r2', 2, 'The correction applied: the argument is about pensions.', '2026-11-14T01:00:00Z')] },
  };
}

function ctx(b = bundles()): PerformContext {
  return {
    project: { id: 'p', user_id: 'u', objective: 'A short book', data_files: [], sources: [], web_access: 'off', facts: [] },
    template: SINGLE_OUTPUT_V1,
    state: {
      current_stage_id: 'summary',
      stages: { realign: { status: 'stale', stale: { reason: 'Output was changed (now v4) after this stage used it.', since: SINCE, was: 'completed_with_artifact' } } },
    },
    stage: SINGLE_OUTPUT_V1.stages.find((s) => s.id === 'summary')!,
    bundles: b,
    context: { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: { realign: true }, outlineApproved: false, sections: {}, findings: {}, manualChecks: { 'realign.applied': true } },
    approvedOutline: [],
    run: { id: 'run1', policy: 'autonomous' },
    step: { action_key: 'recheck_stage', params: { stage_id: 'realign' }, rationale: 'Reopened.' },
    digest: { recent_steps: [] },
    approvedByUser: false,
    deliverableDone: false,
    afterStageEvent: async () => undefined,
    loadEvents: async () => [],
    appendStageVersion: async () => ({ id: 'r3' }),
    signal: new AbortController().signal,
  } as unknown as PerformContext;
}

/** Realignment with an approval only the user gives, and a written draft required: what blocks it is the user's approval. */
function withApproval(c: PerformContext): PerformContext {
  const template = structuredClone(SINGLE_OUTPUT_V1);
  const realign = template.stages.find((x) => x.id === 'realign')!;
  realign.exit_criteria = [
    { id: 'realign.written', label: 'Realignment is written', check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true },
    { id: 'realign.applied', label: 'I approve this realignment', check: 'manual', blocking: true },
  ];
  return { ...c, template, stage: template.stages.find((x) => x.id === 'summary')! } as PerformContext;
}

beforeEach(() => {
  for (const f of [generateStageArtifact, assessChange, appendWorkflowEvent]) f.mockReset();
  generateStageArtifact.mockResolvedValue({ content: 'What changed: nothing.\nThe correction applied.', finish_reason: 'stop', model: 'm' });
});

describe('a reopened stage is checked before it is rewritten (17 Nov)', () => {
  it('nothing relied on the change: kept as it is and marked complete again, with no rewrite', async () => {
    assessChange.mockResolvedValue({ kind: 'fact', affected: [], calculations_hold: true });
    const out = await performStep(ctx());
    expect(generateStageArtifact).not.toHaveBeenCalled();
    expect(out.status).toBe('succeeded');
    expect(out.changes).toMatchObject({ checked_unchanged: true, stage_closed: true, event_types: ['stage_marked_complete'] });
    expect(assertHonestOutcome('recheck_stage', out).status).toBe('succeeded');
    expect(out.output).toBe('Checked Realignment against the change to Output and evaluation (v3 to v4) before rewriting it: nothing in it relied on what changed, so v2 was kept as it is and marked complete again.');
    const sent = assessChange.mock.calls[0][0];
    // The brief's fields only in `field`; the stage is named in `label` (17 Nov, production: a 422).
    expect(sent.field).toBe('earlier_stage');
    expect(sent.label).toBe('the earlier stage "Output and evaluation"');
    expect(sent.before).toContain('The Growth Story');
    expect(sent.after).toContain('Beyond the Growth Narrative');
    expect(sent.stages[0]).toMatchObject({ stage_id: 'realign', summary: 'Moves the argument back to the objective: state pensions.' });
    const event = appendWorkflowEvent.mock.calls[0][2];
    expect(event).toMatchObject({ type: 'stage_marked_complete', stage_id: 'realign', actor: 'system', agent_run_id: 'run1' });
    expect(event.payload).toMatchObject({ evidence_version_id: 'r2', checked_unchanged: true });
  });

  // L-483, Phase 7 hand pass: the Parking note, drafted and waiting only for the user's approval, was rewritten after
  // an earlier stage's repair just to add "Approval pending.", and its approval asked again of the new version.
  it('a draft waiting only for the user\'s approval that relied on nothing is kept, still waiting on the same version', async () => {
    assessChange.mockResolvedValue({ kind: 'fact', affected: [], calculations_hold: true });
    const c = withApproval(ctx());
    (c.state.stages as Record<string, unknown>).realign = { status: 'stale', stale: { reason: 'Output was changed (now v4) after this stage used it.', since: SINCE, was: 'in_progress' } };
    c.context = { ...c.context, manualChecks: {} };
    const out = await performStep(c);
    expect(generateStageArtifact).not.toHaveBeenCalled();
    expect(out.changes).toMatchObject({ checked_unchanged: true, event_types: ['stage_advanced'] });
    expect(out.output).toContain('so v2 was kept as it is. It still waits for your approval.');
    const event = appendWorkflowEvent.mock.calls[0][2];
    expect(event).toMatchObject({ type: 'stage_advanced', stage_id: 'realign' });
    expect(event.payload).toMatchObject({ left_version_id: 'r2', awaiting_approval: true, checked_unchanged: true });
  });

  it('a draft still being written is rewritten, never kept', async () => {
    assessChange.mockResolvedValue({ kind: 'fact', affected: [], calculations_hold: true });
    const c = withApproval(ctx());
    (c.state.stages as Record<string, unknown>).realign = { status: 'stale', stale: { reason: 'Output was changed (now v4) after this stage used it.', since: SINCE, was: 'in_progress' } };
    c.context = { ...c.context, manualChecks: {}, artifactNonEmpty: {} };
    await performStep(c);
    expect(generateStageArtifact).toHaveBeenCalled();
  });

  it('relied on it: rewritten as before', async () => {
    assessChange.mockResolvedValue({ kind: 'fact', affected: [{ stage_id: 'realign', reason: 'It names the chapter.' }], calculations_hold: true });
    await performStep(ctx());
    expect(generateStageArtifact).toHaveBeenCalled();
  });

  // 6 Dec hand pass (a client's Larch, rebuilt under Ask me): the routine approval Go gave on the old version
  // was the only thing left, Go may not give it under Ask me, and the brief was repaired again and again.
  it('under Ask me, a routine approval left on the repaired version waits for the user: the stage is not repaired again', async () => {
    assessChange.mockResolvedValue({ kind: 'fact', affected: [{ stage_id: 'realign', reason: 'It names the chapter.' }], calculations_hold: true });
    const c = ctx();
    Object.assign(c.project, { routine_decisions: 'ask', manual_checks: { 'realign.applied': true }, manual_check_versions: { 'realign.applied': 'r2' } });
    // A blocking routine approval, as Larch's "I approve this brief for the note".
    c.template = { ...SINGLE_OUTPUT_V1, stages: SINGLE_OUTPUT_V1.stages.map((st) => st.id !== 'realign' ? st : { ...st, exit_criteria: st.exit_criteria.map((x) => x.id === 'realign.applied' ? { ...x, blocking: true } : x) }) };
    const out = await performStep(c);
    expect(generateStageArtifact).toHaveBeenCalled();
    const event = appendWorkflowEvent.mock.calls.map((call) => call[2]).find((e) => e.stage_id === 'realign');
    expect(event).toMatchObject({ type: 'stage_advanced', payload: { awaiting_approval: true } });
    expect(out.output).toContain('it stays open until you approve that version: "I am satisfied the correction was applied"');
  });

  it('a check that could not run rewrites as before', async () => {
    assessChange.mockRejectedValue(new Error('down'));
    await performStep(ctx());
    expect(generateStageArtifact).toHaveBeenCalled();
  });

  // 26 Nov (L-292): a staffing schedule that still said March 3 could be closed by a check
  // of only the timeline before it.
  it('a stage that still states a value a fact replaced is rewritten, whatever the check would say', async () => {
    assessChange.mockResolvedValue({ kind: 'fact', affected: [], calculations_hold: true });
    const b = bundles();
    b.realign.versions = [v('r2', 2, 'The units arrive on March 3, 2027; the crew starts on March 4.', '2026-11-14T01:00:00Z')];
    const c = ctx(b);
    (c.project as unknown as { facts: unknown[] }).facts = [
      { id: 'f1', statement: 'Northwind delivers the units on March 3, 2027.', kind: 'fact', retired_at: '2026-11-15T01:50:00Z', retired_reason: 'superseded', supersedes: null, created_at: '2026-11-01T00:00:00Z' },
      { id: 'f2', statement: 'Northwind delivers the units on March 17, 2027.', kind: 'fact', retired_at: null, supersedes: 'f1', created_at: '2026-11-15T01:50:00Z' },
    ];
    await performStep(c);
    expect(assessChange).not.toHaveBeenCalled();
    expect(generateStageArtifact).toHaveBeenCalled();
  });

  // 28 Nov, production hand pass (Northline, L-360): Legal was named by "counsel has verified the
  // entity names" and also waiting after three earlier records changed; the check of those closed
  // it as it was, with the task still Open.
  it('a stage a brief or fact change named since its version is rewritten, though earlier stages also changed', async () => {
    assessChange.mockResolvedValue({ kind: 'fact', affected: [], calculations_hold: true });
    const c = ctx();
    c.loadEvents = async () => [
      { type: 'brief_changed', stage_id: 'output', created_at: '2026-11-15T01:53:00Z', payload: { field: 'facts', affected: [{ stage_id: 'realign', reason: 'It lists the task as open, but it is now done.' }] } },
    ] as never;
    await performStep(c);
    expect(assessChange).not.toHaveBeenCalled();
    expect(generateStageArtifact).toHaveBeenCalled();
  });

  it('a change offered from the side chat and not taken, or one before the stage was written, does not count', async () => {
    assessChange.mockResolvedValue({ kind: 'fact', affected: [], calculations_hold: true });
    const c = ctx();
    c.loadEvents = async () => [
      { type: 'brief_changed', stage_id: 'output', created_at: '2026-11-15T01:53:00Z', payload: { field: 'facts', offered: true, affected: [], proposed: [{ stage_id: 'realign', reason: 'x' }] } },
      { type: 'brief_changed', stage_id: 'output', created_at: '2026-11-13T00:00:00Z', payload: { field: 'facts', affected: [{ stage_id: 'realign', reason: 'old' }] } },
    ] as never;
    await performStep(c);
    expect(assessChange).toHaveBeenCalled();
    expect(generateStageArtifact).not.toHaveBeenCalled();
  });

  it('nothing earlier changed (a brief change reopened it): no check, rewritten as before', async () => {
    const same = bundles([v('o3', 3, 'Same.', '2026-11-14T00:00:00Z')]);
    await performStep(ctx(same));
    expect(assessChange).not.toHaveBeenCalled();
    expect(generateStageArtifact).toHaveBeenCalled();
  });
});

describe('what changed before a reopened stage', () => {
  it('each earlier stage whose text then and now differ, from the last version before the reopening', () => {
    const b = bundles([v('o3', 3, 'old', '2026-11-14T00:00:00Z'), v('o4', 4, 'mid', '2026-11-15T02:00:00Z'), v('o5', 5, 'new', '2026-11-15T03:00:00Z')]);
    expect(upstreamChanges(SINGLE_OUTPUT_V1, b as never, 'realign', SINCE)).toEqual([
      { stageId: 'output', label: 'Output and evaluation', before: { id: 'o3', number: 3, content: 'old' }, after: { id: 'o5', number: 5, content: 'new' } },
    ]);
  });

  it('a user who went back and edited an earlier stage: the same comparison (Sean, 17 Nov: "go back and change things")', () => {
    const b = bundles();
    b.input.versions.push(v('i2', 2, 'The brief, with one more sentence.', '2026-11-15T01:55:00Z'));
    const out = upstreamChanges(SINGLE_OUTPUT_V1, b as never, 'realign', SINCE);
    expect(out?.map((c) => c.stageId)).toEqual(['input', 'output']);
  });

  it('saved again with the same text: no change', () => {
    const b = bundles([v('o3', 3, 'same', '2026-11-14T00:00:00Z'), v('o4', 4, 'same', '2026-11-15T02:00:00Z')]);
    expect(upstreamChanges(SINGLE_OUTPUT_V1, b as never, 'realign', SINCE)).toEqual([]);
  });

  it('an earlier stage first written after the reopening cannot be compared', () => {
    const b = bundles([v('o1', 1, 'new', '2026-11-15T02:00:00Z')]);
    expect(upstreamChanges(SINGLE_OUTPUT_V1, b as never, 'realign', SINCE)).toBeNull();
  });
});

describe('the save that reopens a stage lands before the event that says so (17 Nov, production pass)', () => {
  it('a brief edited at 17:31:40.9 and the stages reopened at 17:31:41.2: the edit is still the change', () => {
    const b = bundles();
    b.input.versions.push(v('i2', 2, 'The brief, with the revision log line.', '2026-11-17T17:31:40.941Z'));
    // The realignment was written on 14 Nov, against the brief's v1.
    const out = upstreamChanges(SINGLE_OUTPUT_V1, b as never, 'realign', '2026-11-14T01:00:00Z');
    expect(out?.map((c) => `${c.stageId} v${c.before.number}→v${c.after.number}`)).toEqual(['input v1→v2', 'output v3→v4']);
  });
});
