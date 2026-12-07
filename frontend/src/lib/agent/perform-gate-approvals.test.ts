import { beforeEach, describe, expect, it, vi } from 'vitest';

const agentAssessObjective = vi.fn();
const agentCheckDeliverable = vi.fn();
const agentCheckCriterion = vi.fn();
const appendWorkflowEvent = vi.fn(async () => undefined);
vi.mock('@/lib/api/client', () => ({
  api: {
    agentAssessObjective: (...a: unknown[]) => agentAssessObjective(...a),
    agentCheckDeliverable: (...a: unknown[]) => agentCheckDeliverable(...a),
    agentCheckCriterion: (...a: unknown[]) => agentCheckCriterion(...a),
  },
}));
vi.mock('@/lib/supabase/workflow', () => ({ appendWorkflowEvent: (...a: unknown[]) => appendWorkflowEvent(...(a as [])), listWorkflowEvents: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/sources', () => ({ saveSources: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/versions', () => ({
  getInputsUsed: vi.fn(async () => null),
  folderKeysOf: vi.fn(async () => new Map()),
  getArtifact: vi.fn(async () => null),
  listVersions: vi.fn(async () => []),
  listArtifacts: vi.fn(async () => []),
}));

import { performStep, type PerformContext } from './perform';
import type { WorkflowTemplate } from '@/lib/workflow/types';

/**
 * 7 Dec hand pass on a copy of a client's Alder project, after L-470 went live. The stages, approvals and the
 * Check stage's shape are the project's own.
 *
 * L-471: Check against brief had been repaired to v3 while its routine approval stayed on v2 (the re-confirm
 * that L-470 fixed had failed). Under "handle them for me" that approval is Go's to re-confirm, so the objective
 * gate left it out, and nothing went back to it: Go called the objective met while the stage read "awaiting your
 * approval".
 *
 * L-472: Draft release packet was reopened with its approval taken back. The gate's stop named the approval and
 * offered only "Carry on with the open work"; the planner, reading an old note that said the draft was approved,
 * called the objective met again on each press.
 */
const stage = (id: string, label: string, approval: string, authority: 'reserved' | 'delegable', extra: Record<string, unknown> = {}) => ({
  id, label, short_label: label, required: true, renderer: 'prose', expected_artifacts: [],
  transitions: { default_next: null, allow_skip: false, allow_return_to: [] },
  exit_criteria: [
    { id: `${id}.written`, label: `${label} is written`, check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true },
    { id: `${id}.approved`, label: approval, check: 'manual', authority, blocking: true },
  ],
  ...extra,
});
const OBJ = stage('objective_and_success', 'Objective and success', 'I approve this objective and what success looks like', 'delegable');
const DRAFT = stage('draft_release_packet', 'Draft release packet', 'I approve this draft of the inspection summary and provisional release notice', 'delegable');
const CHECK = stage('check_against_brief', 'Check against brief', "I approve the check's conclusion that the packet matches the brief once accepted fixes are applied", 'delegable', {
  renderer: 'review', expected_artifacts: [{ kind: 'critique_report', primary: true, cardinality: 'one' }],
});
const FINAL = stage('final_release_packet', 'Final release packet', 'I approve this release packet as it stands, with release blocked', 'reserved');
const template = { key: 'custom_alder', stages: [OBJ, DRAFT, CHECK, FINAL] } as unknown as WorkflowTemplate;
const TABLE = (n: number) => JSON.stringify({ kind: 'stage_items', items: [{ id: 'i1', finding: `Part B §1 says "cleared" (v${n}).`, why_it_matters: 'Reads as released.', suggested_change: 'Retitle §1 "Inspection result".', severity: 'moderate', status: 'accepted' }] });
const v = (id: string, n: number, content: string) => ({ id, version_number: n, content, source_operation: 'agent_revise', created_at: '2026-12-07T02:45:00Z' });
const BUNDLES = {
  objective_and_success: { artifact: null, versions: [v('o3', 3, 'Objective: a two-part packet, release blocked.')] },
  draft_release_packet: { artifact: null, versions: [v('d4', 4, 'Part A: 12 stands passed. Part B: release blocked until the signed acknowledgment.')] },
  check_against_brief: { artifact: null, versions: [v('c2', 2, TABLE(2)), v('c3', 3, TABLE(3))] },
  final_release_packet: { artifact: null, versions: [v('f6', 6, 'Inspection summary. Provisional release notice: release stays blocked.')] },
};
const ALL = ['objective_and_success', 'draft_release_packet', 'check_against_brief', 'final_release_packet'];

function ctx(opts: { routine?: 'handle' | 'ask'; draftTakenBack?: boolean; draftUnwritten?: boolean; draftReopened?: boolean; checkOnHead?: boolean; events?: unknown[] } = {}): PerformContext & { commitCriterion: ReturnType<typeof vi.fn> } {
  const routine = opts.routine ?? 'handle';
  const ticks: Record<string, boolean> = Object.fromEntries(ALL.map((s) => [`${s}.approved`, true]));
  const on: Record<string, string> = { 'objective_and_success.approved': 'o3', 'draft_release_packet.approved': 'd4', 'check_against_brief.approved': 'c2', 'final_release_packet.approved': 'f6' };
  if (opts.draftTakenBack) ticks['draft_release_packet.approved'] = false;
  if (opts.checkOnHead) on['check_against_brief.approved'] = 'c3';
  // The page's effective ticks: under Handle, Check's approval on v2 is left to Go (as `effectiveManualChecks` does).
  const effective = { ...ticks, 'check_against_brief.approved': routine === 'handle' || Boolean(opts.checkOnHead) };
  const bundles = opts.draftUnwritten ? { ...BUNDLES, draft_release_packet: { artifact: null, versions: [v('d4', 4, ' ')] } } : BUNDLES;
  return {
    project: {
      id: 'p', user_id: 'u', objective: 'Draft a two-part release packet for 12 display stands. Keep actual release blocked.', facts: [], data_files: [], sources: [], web_access: 'off',
      routine_decisions: routine, manual_checks: ticks, manual_check_versions: on,
    },
    template,
    state: {
      current_stage_id: 'final_release_packet',
      stages: Object.fromEntries(ALL.map((s) => [s, { status: s === 'draft_release_packet' && (opts.draftTakenBack || opts.draftReopened) ? 'in_progress' : 'complete' }])),
    },
    stage: FINAL,
    bundles,
    context: {
      fields: {}, itemCounts: {}, itemsMissingStatus: {}, outlineApproved: true, sections: {}, findings: {}, measured: {},
      artifactNonEmpty: Object.fromEntries(ALL.map((s) => [s, !(s === 'draft_release_packet' && opts.draftUnwritten)])),
      manualChecks: effective,
    },
    approvedOutline: [],
    run: { id: 'run1', policy: 'autonomous' },
    step: { action_key: 'declare_objective_complete', params: {}, rationale: 'Both parts are approved.' },
    digest: { recent_steps: [] },
    approvedByUser: false,
    deliverableDone: true,
    afterStageEvent: async () => undefined,
    loadEvents: async () => opts.events ?? [],
    commitCriterion: vi.fn(async () => undefined),
    signal: new AbortController().signal,
  } as unknown as PerformContext & { commitCriterion: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  for (const f of [agentAssessObjective, agentCheckDeliverable, agentCheckCriterion, appendWorkflowEvent]) f.mockReset();
  agentCheckDeliverable.mockResolvedValue({ findings: [], contradictions: [] });
  agentAssessObjective.mockResolvedValue({ outcome: 'met', reason: 'Both parts.', basis_quote: '', blockers: [], performed: [], proposed_next: [], criteria: [], model_used: 'm' });
});

describe("Go re-confirms a finished stage's routine approval before calling the objective met (L-471)", () => {
  it("Check's approval on v2 is checked on v3 as a findings table and committed there, then the objective is judged", async () => {
    agentCheckCriterion.mockResolvedValue({ met: true, reason: 'Every finding has a decision and says what it changes.' });
    const c = ctx();
    const out = await performStep(c);
    expect(agentCheckCriterion.mock.calls[0][0]).toMatchObject({ criterion: "I approve the check's conclusion that the packet matches the brief once accepted fixes are applied", findings_table: true });
    expect(appendWorkflowEvent).toHaveBeenCalledWith('p', 'u', expect.objectContaining({
      type: 'criterion_committed', stage_id: 'check_against_brief',
      payload: expect.objectContaining({ criterion_id: 'check_against_brief.approved', evidence_version_id: 'c3', reconfirmed: true }),
    }));
    expect(c.commitCriterion).toHaveBeenCalledWith('check_against_brief', 'check_against_brief.approved', 'c3');
    expect(agentAssessObjective).toHaveBeenCalled();
    expect(out.output).toMatch(/^"I approve the check's conclusion[^"]*" re-confirmed on Check against brief v3 under your routine-decision policy/);
  });

  it('one that does not hold on v3 is open work: the user is asked for it by version, with its tick, and nothing is judged met', async () => {
    agentCheckCriterion.mockResolvedValue({ met: false, reason: 'The stage text is only a list of accepted findings.' });
    const c = ctx();
    const out = await performStep(c);
    expect(c.commitCriterion).not.toHaveBeenCalled();
    expect(agentAssessObjective).not.toHaveBeenCalled();
    expect(out.stop?.reason).toBe(`Awaiting your approval of Check against brief v3: "I approve the check's conclusion that the packet matches the brief once accepted fixes are applied" was given on v2, and v3 is the version now current.`);
    expect(out.needs).toMatchObject({ kind: 'tick_criterion', stageId: 'check_against_brief', criterionId: 'check_against_brief.approved', checkedVersionId: 'c3' });
    expect(out.output).toContain('does not hold on this one');
  });

  it('under "Ask me" Go re-confirms nothing: the approval is the user\'s, asked by version as before', async () => {
    const out = await performStep(ctx({ routine: 'ask' }));
    expect(agentCheckCriterion).not.toHaveBeenCalled();
    expect(out.needs).toMatchObject({ kind: 'tick_criterion', criterionId: 'check_against_brief.approved' });
  });
});

describe('an approval still to be given on a stage whose work is done is asked with its tick (L-472)', () => {
  it('Draft reopened with its approval taken back: the stop asks for it on v4, not "Carry on with the open work"', async () => {
    agentCheckCriterion.mockResolvedValue({ met: true, reason: 'ok' });
    const out = await performStep(ctx({ draftTakenBack: true }));
    expect(out.stop?.reason).toBe('Awaiting your approval of Draft release packet v4: "I approve this draft of the inspection summary and provisional release notice".');
    expect(out.needs).toMatchObject({ kind: 'tick_criterion', stageId: 'draft_release_packet', criterionId: 'draft_release_packet.approved', checkedVersionId: 'd4' });
    expect(agentAssessObjective).not.toHaveBeenCalled();
  });

  it('work that is more than an approval keeps the open-work stop', async () => {
    agentCheckCriterion.mockResolvedValue({ met: true, reason: 'ok' });
    const out = await performStep(ctx({ draftTakenBack: true, draftUnwritten: true }));
    expect(out.needs).toMatchObject({ kind: 'objective_check', finding: 'work_open' });
    expect(out.stop?.reason).toMatch(/^The deliverable is written, but the work is not finished: Draft release packet/);
  });
});

describe('a stage the user reopened and has since approved is closed by Go, and Go never "carries on" to one behind it (L-474)', () => {
  // 7 Dec, the same copy after L-472 went live: the user approved Draft v4 after reopening it; Go said "still to
  // do: Draft release packet. Carrying on under your routine-decision policy" three times, then asked to finish.
  const reopened = { type: 'stage_reopened', stage_id: 'draft_release_packet', actor: 'user', payload: {} };
  const approvedV4 = { type: 'approval_given', stage_id: 'draft_release_packet', actor: 'user', payload: { criterion_id: 'draft_release_packet.approved', version_id: 'd4', check_id: 'e4' } };

  it('approved on v4 after reopening: Go closes it on v4 and the objective is met', async () => {
    const out = await performStep(ctx({ draftReopened: true, checkOnHead: true, events: [reopened, approvedV4] }));
    expect(appendWorkflowEvent).toHaveBeenCalledWith('p', 'u', expect.objectContaining({
      type: 'stage_marked_complete', stage_id: 'draft_release_packet', actor: 'system', payload: expect.objectContaining({ evidence_version_id: 'd4' }),
    }));
    expect(out.stop).toMatchObject({ status: 'completed' });
    expect(out.output).toContain('Closed Draft release packet: you approved its current version after reopening it');
  });

  it('approved only before it was reopened: it stays the user\'s, and the run stops rather than saying it carries on', async () => {
    const out = await performStep(ctx({ draftReopened: true, checkOnHead: true, events: [approvedV4, reopened] }));
    expect(appendWorkflowEvent).not.toHaveBeenCalledWith('p', 'u', expect.objectContaining({ type: 'stage_marked_complete' }));
    expect(out.output).not.toContain('Carrying on');
    expect(out.stop).toMatchObject({ status: 'awaiting_decision' });
    expect(out.needs).toMatchObject({ kind: 'objective_check', finding: 'stages_left', next: 'Draft release packet' });
  });
});
