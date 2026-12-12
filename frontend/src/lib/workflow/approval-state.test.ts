import { describe, expect, it } from 'vitest';

import { buildStageContext } from './context';
import { evaluateStage } from './engine';
import { namedVersion, reservedApprovalAsked } from './left-to-go-approvals';
import { recordStatus } from './record-status';
import { withRecordedDecision } from './decision-status';
import { unchangedRevision } from './commit-check';
import { approverInWords, factChangeGroup, initiallyKept, type FactChange } from './fact-reconcile';
import { oneStageFor, requiresApproval } from './request-size';
import { withApprovalsOnVersion } from '@/lib/agent/perform';
import type { WorkflowTemplate } from './types';

// One stage, one reserved approval, as Sean's Oak Lantern, Maple Clock and Copper Fern have.
const memo = {
  id: 'final_memo', label: 'Final memo', short_label: 'Final memo', renderer: 'prose', required: true, group: 'drafting',
  exit_criteria: [
    { id: 'final_memo.written', label: 'Memo written', check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true },
    { id: 'final_memo.approved', label: 'I approve the final memo', check: 'manual', authority: 'reserved', blocking: true },
  ],
  transitions: {}, recommended_modes: [], expected_artifacts: [],
} as unknown as WorkflowTemplate['stages'][number];
const template = { key: 'custom_x', stages: [memo] } as unknown as WorkflowTemplate;
const v = (n: number, content: string, source_operation = 'agent_revise') => ({ id: `v${n}`, version_number: n, content, source_operation, created_at: `2026-11-29T1${n}:00:00Z` });
const bundles = (versions: ReturnType<typeof v>[]) => ({ final_memo: { artifact: { id: 'a', current_version_id: versions.at(-1)!.id }, versions } }) as never;
const project = (on: string) => ({
  objective: 'Copper Fern memo', audience: '', constraints: '', routine_decisions: 'handle' as const, facts: [],
  manual_checks: { 'final_memo.approved': true }, manual_check_versions: { 'final_memo.approved': on },
});

describe('the approval gate reads the version (L-362)', () => {
  it('v1 approved and v3 current: the stage cannot move on, its approval is unmet (Oak Lantern)', () => {
    const ctx = buildStageContext({ template, project: project('v1') as never, bundles: bundles([v(1, 'a', 'agent_draft'), v(2, 'b', 'stage_edit'), v(3, 'c')]), events: [] });
    const evaluation = evaluateStage(template, 'final_memo', ctx);
    expect(evaluation.canAdvance).toBe(false);
    expect(evaluation.unmet.map((c) => c.id)).toEqual(['final_memo.approved']);
  });
  it('approved on the current version: it stands', () => {
    const ctx = buildStageContext({ template, project: project('v3') as never, bundles: bundles([v(1, 'a'), v(3, 'c')]), events: [] });
    expect(evaluateStage(template, 'final_memo', ctx).canAdvance).toBe(true);
  });
  it('a step that has just saved a version reads the approval against it (Copper Fern repair)', () => {
    const ctx = buildStageContext({ template, project: project('v1') as never, bundles: bundles([v(1, 'a')]), events: [] });
    const before = evaluateStage(template, 'final_memo', ctx);
    expect(before.canAdvance).toBe(true);
    const after = withApprovalsOnVersion(before, project('v1') as never, memo, [v(1, 'a')], { id: 'v2', content: 'b' });
    expect(after.canAdvance).toBe(false);
  });
});

describe('Go\'s approval question maps to the approval on its stage (L-363)', () => {
  const asked = 'Do you approve this exact version of the Copper Fern memo (v6: $16m price, $3.8m EBITDA, about 4.21x against the 4.5x maximum)?';
  it('a question sharing too few words with the label still asks the stage\'s one open approval', () => {
    expect(reservedApprovalAsked(template, asked)).toBeNull();
    expect(reservedApprovalAsked(template, asked, { stageId: 'final_memo', open: () => true })?.criterion.id).toBe('final_memo.approved');
  });
  it('not when the stage has no approval open, or the text asks for none', () => {
    expect(reservedApprovalAsked(template, asked, { stageId: 'final_memo', open: () => false })).toBeNull();
    expect(reservedApprovalAsked(template, 'Should the memo name the lender?', { stageId: 'final_memo', open: () => true })).toBeNull();
  });
  it('the version named is read from the question or the answer', () => {
    expect(namedVersion(asked)).toBe(6);
    expect(namedVersion('I approve this exact memo version (v6)')).toBe(6);
    expect(namedVersion('I approve it')).toBeNull();
    expect(namedVersion('v3 or v6?')).toBeNull();
  });
});

describe('a record names the exact version approved (L-365)', () => {
  it('the same text on a later version is said as such, never as the later version approved (Pine Bell)', () => {
    const s = recordStatus(memo, [v(3, 'same'), v(4, 'same')], project('v3'));
    expect(s.kind).toBe('approved');
    expect(s.line).toBe('v4 current · approved on v3 · v4 has the same text');
  });
  it('v1 approved, v3 current: pending on v3 (Oak Lantern, passing case)', () => {
    expect(recordStatus(memo, [v(1, 'a'), v(3, 'c')], project('v1')).line).toBe('v3 current · approved on v1 (an earlier version) · v3 pending approval');
  });
  it('an approval on a status-only version saved before L-364 is read as on the version it was written from (Silver Fen)', () => {
    const versions = [v(1, 'memo'), v(2, 'memo + status', 'decision_status')];
    expect(recordStatus(memo, versions, project('v2')).line).toBe('v2 current · approved on v1 · v2 records the decision only');
    expect(recordStatus(memo, [...versions, v(3, 'revised')], project('v2')).line).toBe('v3 current · approved on v1 (an earlier version) · v3 pending approval');
  });
});

describe('the decision is shown, never saved as a new version (L-364)', () => {
  const stage = { ...memo, label: 'Committee Recommendation', exit_criteria: [{ id: 'c.approved', label: 'The investment committee approves the recommendation', check: 'manual', authority: 'reserved', blocking: true }] } as never;
  const text = 'Recommendation: proceed.\n\nStatus: Committee decision pending.';
  it('approved on the text shown: the pending words read as the decision', () => {
    const out = withRecordedDecision(text, { stage, versions: [v(1, text)], shown: v(1, text), project: { manual_checks: { 'c.approved': true }, manual_check_versions: { 'c.approved': 'v1' }, objective: '', constraints: '' } });
    expect(out).toContain('Committee approved v1.');
    expect(out).not.toContain('decision pending');
  });
  it('approved on another text: left as written', () => {
    const out = withRecordedDecision(text, { stage, versions: [v(1, 'older'), v(2, text)], shown: v(2, text), project: { manual_checks: { 'c.approved': true }, manual_check_versions: { 'c.approved': 'v1' }, objective: '', constraints: '' } });
    expect(out).toBe(text);
  });
});

describe('a model revision that changes nothing is not a version (L-365)', () => {
  it('identical text from Go over an approved version is no change; a user\'s save is theirs', () => {
    expect(unchangedRevision({ id: 'v3', content: 'handoff' }, 'handoff', 'agent_revise', ['v3'])).toBe(true);
    expect(unchangedRevision({ id: 'v3', content: 'handoff' }, 'handoff', 'agent_revise', [])).toBe(false);
    // Go's apply that changed nothing saves nothing, approved or not (L-522, Cobalt Workshop v2/v3).
    expect(unchangedRevision({ id: 'v3', content: 'handoff' }, 'handoff', 'agent_apply', [])).toBe(true);
    expect(unchangedRevision({ id: 'v3', content: 'handoff' }, 'handoff v4', 'agent_apply', [])).toBe(false);
    expect(unchangedRevision({ id: 'v3', content: 'handoff' }, 'handoff', 'stage_edit', ['v3'])).toBe(false);
    expect(unchangedRevision({ id: 'v3', content: 'handoff' }, 'handoff v4', 'agent_revise', ['v3'])).toBe(false);
  });
});

describe('an approval needs an approver in the user\'s own words (L-366)', () => {
  const change = (over: Partial<FactChange>): FactChange => ({ fact: { id: 'new:0', statement: '', subject: null, kind: 'fact' }, changes: [], proposed: 'Approved for publishing.', ...over });
  it('"approved for publishing" names nobody: noted, unticked (Sable Transit)', () => {
    expect(approverInWords('', 'Add a note: approved for publishing.')).toBe(false);
    const noted = change({ noted: true });
    expect(factChangeGroup(noted)).toBe('noted');
    expect(initiallyKept([noted, change({ fact: { id: 'new:1', statement: '', subject: null, kind: 'fact' }, approvedBy: 'Blair' })])).toEqual(new Set(['new:0']));
  });
  it('"the exact" approved nothing (Juniper); a named person did', () => {
    expect(approverInWords('the exact', 'Preserve the exact approved Friday 9 a.m. version.')).toBe(false);
    expect(approverInWords('Blair', 'Blair approved P1 for the lobby display.')).toBe(true);
  });
});

describe('a request that requires an approval is never the one-stage workflow (L-366)', () => {
  it('Copper Fern\'s brief', () => {
    const brief = 'Draft a short internal investment committee memo. Require my explicit approval of the exact memo version at the final checkpoint.';
    expect(requiresApproval(brief)).toBe(true);
    expect(oneStageFor({ depth: 'concise' }, brief)).toBe(false);
    expect(oneStageFor({ depth: 'concise' }, 'Draft a short internal memo.')).toBe(true);
    expect(requiresApproval('Show the approved budget.')).toBe(false);
  });
});

describe('Go\'s question offers the Approve button for the one open approval (L-363)', () => {
  it('asked in other words, with one approval open on the stage', async () => {
    const { approvalsAskedFor } = await import('@/lib/agent/needs');
    const open = [{ id: 'final_memo.approved', label: 'I approve the final memo' }];
    expect(approvalsAskedFor('Do you approve this exact version of the Copper Fern memo (v6)?', open)).toEqual(open);
    expect(approvalsAskedFor('Should the memo name the lender?', open)).toEqual([]);
    expect(approvalsAskedFor('Do you approve v6?', [...open, { id: 'x', label: 'I approve the appendix' }])).toEqual([]);
  });
});

describe('a repair with only the approval left is finished, approval pending (L-362 follow-up)', () => {
  it('the timeline says so, never "Stage marked complete"', async () => {
    const { projectTimeline } = await import('./timeline');
    const entries = projectTimeline({ stages: [{ id: 'memo', label: 'Final memo' }] } as never, [
      { type: 'stage_marked_complete', stage_id: 'memo', actor: 'system', created_at: '2026-11-30T20:10:00Z', payload: { evidence_version_id: 'v6', awaiting_approval: true } } as never,
    ], { memo: { versions: [] } });
    expect(entries[0].title).toBe('Revision saved; approval pending');
  });
});
