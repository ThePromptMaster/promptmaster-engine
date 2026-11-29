import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { planFromScreen, type QuestionScreen } from '@/lib/agent/question-screen';
import { decisionClaimFindings, decisionClaims, pendingOn } from './decision-claims';
import { reservedApprovalAsked, reservedApprovalLabels } from './left-to-go-approvals';
import { declinesApproval } from './declines';
import { approverFor, decisionsPending } from './pending-decisions';
import { withApprovals } from './approvals';
import type { WorkflowTemplate } from './types';
import type { Project } from '@/types/project';

/**
 * 28 Nov, Sean's Northline PE test (L-345, L-346). The committee approved Committee
 * Recommendation v1. After the bid fell to $62M, Go asked on Legal Checklist "Do you approve
 * version 3 of the Committee Recommendation …?", its question screen read that as a routine
 * choice, and Go recorded "Chosen by Go …: version 3 … is approved". Committee v3 opened "The
 * committee recommends proceeding with the $62m equity bid" while the sidebar said Re-approve.
 */

const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf8');
const V1 = fixture('northline-pe-committee-v1.md');
const V3 = fixture('northline-pe-committee-v3.md');

const OBJECTIVE =
  'Fictional Northline PE handoff test. Save four independently openable, versioned records: Valuation, Investment Memo, Committee Recommendation, and Legal Checklist. Committee approves the exact baseline recommendation for internal planning only while implied equity value covers the bid.';
const APPROVAL = 'I approve this baseline recommendation for internal planning only, while implied equity value covers the bid';

const stage = (id: string, label: string, criteria: { id: string; label: string; authority?: 'delegable' | 'reserved' }[]) => ({
  id, label, short_label: label, renderer: 'prose', transitions: {},
  exit_criteria: criteria.map((c) => ({ ...c, check: 'manual' as const, blocking: true })),
});
const NORTHLINE = {
  id: 't', key: 'custom_x', version: 1,
  stages: [
    stage('valuation', 'Valuation', []),
    stage('investment_memo', 'Investment Memo', []),
    stage('committee_recommendation', 'Committee Recommendation', [{ id: 'committee_recommendation.approved', label: APPROVAL, authority: 'reserved' }]),
    stage('legal_checklist', 'Legal Checklist', []),
  ],
} as unknown as WorkflowTemplate;

const ASKED =
  'Do you approve version 3 of the Committee Recommendation, which uses a $64m implied equity value against the $62m bid ($2m headroom), for internal planning only while implied equity value covers the bid? If you approve, the record shows your approval on version 3 and the baseline is complete.';

const version = (id: string, n: number, content: string) => ({ id, version_number: n, content, source_operation: 'agent_revise', created_at: '' });
const bundles = (committee: ReturnType<typeof version>[]) => ({ committee_recommendation: { versions: committee } }) as never;

describe('Go never answers its own approval question (L-345)', () => {
  it('finds the reserved approval a question on another stage asks for', () => {
    const found = reservedApprovalAsked(NORTHLINE, ASKED);
    expect(found?.criterion.id).toBe('committee_recommendation.approved');
    expect(found?.stage.id).toBe('committee_recommendation');
  });
  it('a question that asks for no approval, or an approval left to Go, is not one', () => {
    expect(reservedApprovalAsked(NORTHLINE, 'Should the checklist list the entity names in a table or as bullets?')).toBeNull();
    const left = { ...NORTHLINE, stages: NORTHLINE.stages.map((s) => ({ ...s, exit_criteria: s.exit_criteria.map((c) => ({ ...c, authority: 'delegable' as const })) })) } as WorkflowTemplate;
    expect(reservedApprovalAsked(left, ASKED)).toBeNull();
  });
  it('a question naming the approver is one too (Northline hand pass, 29 Nov)', () => {
    const goAsked = 'Does the investment committee approve the current Committee Recommendation for internal planning only? It shows implied equity value of $64m ($10m EBITDA × 8, less $16m net debt) covering the $62m bid. Approving records it as approved for internal planning only and completes the handoff. Declining records it as declined, and the recommendation is not used for planning.';
    expect(reservedApprovalAsked(NORTHLINE, goAsked)?.criterion.id).toBe('committee_recommendation.approved');
    expect(declinesApproval('The investment committee declines the $62M bid: no headroom left for diligence risk.')).toBe(true);
    expect(reservedApprovalAsked(NORTHLINE, 'Does the memo need a table of the committee approval history for internal planning?')).toBeNull();
  });
  it('the screen is told every stage’s reserved approvals, named with the stage', () => {
    expect(reservedApprovalLabels(NORTHLINE)).toEqual([`Committee Recommendation: ${APPROVAL}`]);
  });
  it('a routine-choice verdict on an approval question is asked, never settled by Go', () => {
    const screen: QuestionScreen = { verdict: 'routine_choice', reason: 'Either fits.', instruction: '', target_stage: '', action: '', requirement_quote: '' };
    const input = { question: ASKED, template: NORTHLINE, stage: NORTHLINE.stages[3], allowed: ['revise_stage'], returnsLeft: 2 };
    expect(planFromScreen(screen, input)).toEqual({ kind: 'ask' });
    // The same verdict on a real routine choice still becomes Go's revision.
    expect(planFromScreen(screen, { ...input, question: 'Should the checklist list the entity names in a table or as bullets?' }).kind).toBe('repair');
  });
});

describe('the decision a record waits on (L-346)', () => {
  it('whose decision it is: the role it is given in, the brief, or the body the stage is named after', () => {
    expect(approverFor({ label: 'Shipping Schedule' }, { label: 'As operations lead, I approve Shipping Schedule v1 exactly as written' }, '')).toBe('the operations lead');
    expect(approverFor({ label: 'Committee Recommendation' }, { label: APPROVAL }, OBJECTIVE)).toBe('the committee');
    expect(approverFor({ label: 'Board Note' }, { label: 'I approve this note' }, 'Write a note.')).toBe('the board');
    expect(approverFor({ label: 'Draft' }, { label: 'I approve this draft' }, 'Write a note.')).toBe('');
  });

  const project = { objective: OBJECTIVE, constraints: '', manual_checks: {}, manual_check_versions: { 'committee_recommendation.approved': 'v1' } } as unknown as Project;
  it('approved on v1, now v3: pending, with the version it was given on', () => {
    expect(decisionsPending(project, NORTHLINE, bundles([version('v1', 1, V1), version('v3', 3, V3)]))).toEqual([
      { stage: 'Committee Recommendation', approval: APPROVAL, approver: 'the committee', given_on: 1, current: 3 },
    ]);
  });
  it('approved on the current text: nothing pending', () => {
    const approved = { ...project, manual_checks: { 'committee_recommendation.approved': true } } as Project;
    expect(decisionsPending(approved, NORTHLINE, bundles([version('v1', 1, V1)]))).toEqual([]);
  });
  it('travels on the project every request is built from', () => {
    const p = withApprovals({ ...project, id: 'p' } as Project, NORTHLINE, bundles([version('v1', 1, V1), version('v3', 3, V3)]));
    expect(p.decisions_pending?.[0]).toMatchObject({ given_on: 1, current: 3, approver: 'the committee' });
  });
});

describe('a record that states a decision not on record (L-346)', () => {
  const pending = [{ stage: 'Committee Recommendation', approval: APPROVAL, approver: 'the committee', given_on: 1, current: 3 }];
  it('Sean’s v3 opening is found', () => {
    const found = decisionClaims(V3, pending);
    expect(found.map((c) => c.quote)).toContain('The committee recommends proceeding with the $62m equity bid on the baseline case, for internal planning only.');
    const [f] = decisionClaimFindings(V3, pending);
    expect(f.summary).toContain('approved on v1 only');
    expect(f.suggested_change).toContain('"Committee decision pending."');
  });
  it('any record\u2019s claim that the approval is in force is found (Northline Memo v3)', () => {
    const found = decisionClaims("The committee's internal-planning approval holds while implied equity value covers the bid, and that condition is met.", pending);
    expect(found).toHaveLength(1);
  });
  it('a question the screen calls a real-world task is still asked when it is an approval', () => {
    const screen: QuestionScreen = { verdict: 'real_world_action', reason: 'r', instruction: '', target_stage: '', action: 'Obtain committee approval of Committee Recommendation v3', requirement_quote: '' };
    expect(planFromScreen(screen, { question: ASKED, template: NORTHLINE, stage: NORTHLINE.stages[3], allowed: ['revise_stage'], returnsLeft: 2 })).toEqual({ kind: 'ask' });
  });
  it('the approval said of the version it was given on is history, not a claim', () => {
    expect(decisionClaims('Committee approved v1 (28 Nov). The committee recommends proceeding at $62m.', pending).map((c) => c.quote)).toEqual(['The committee recommends proceeding at $62m.']);
  });
  it('conditions, the approval named, and a decline are not claims', () => {
    expect(decisionClaims("Until the committee approves it, nothing is final. The committee's approval applies only within these limits. If the committee approves, the bid proceeds. The committee declines the $62m bid.", pending)).toEqual([]);
  });
  it('only the stage’s own pending decisions are read', () => {
    const project = { decisions_pending: pending };
    expect(pendingOn(project, 'Committee Recommendation')).toHaveLength(1);
    expect(pendingOn(project, 'Investment Memo')).toEqual([]);
  });
});
