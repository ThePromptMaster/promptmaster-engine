import { describe, expect, it } from 'vitest';

import { decisionClaims } from './decision-claims';
import { declineRipple, rippleKey } from './decline-ripple';
import type { Decline } from './declines';
import type { WorkflowTemplate } from './types';

/**
 * 28 Nov, a peer's acceptance pass on a Northline rebuild (L-347 follow-up): the decline's change
 * reopened nothing, while Valuation v4 still said "The committee has approved the baseline
 * recommendation for internal planning only". And a reviewer's decline is written by the database,
 * so no change to the facts is ever seen by the page.
 */
const template = { stages: [
  { id: 'valuation', label: 'Valuation', exit_criteria: [] },
  { id: 'committee', label: 'Committee Recommendation', exit_criteria: [] },
  { id: 'legal', label: 'Legal Checklist', exit_criteria: [] },
] } as unknown as WorkflowTemplate;
const head = (content: string) => ({ versions: [{ id: 'x', version_number: 4, content }] });
const decline = (via: 'project' | 'review'): Decline => ({ criterionId: 'committee.approved', stageId: 'committee', versionId: 'v5', versionNumber: 5, by: 'Investment committee', note: '', at: '', via });
const state = { stages: { valuation: { status: 'done' }, committee: { status: 'done' }, legal: { status: 'done' } } } as never;
const brief = 'Committee approves the exact baseline recommendation for internal planning only while implied equity value covers the bid.';

describe('what a decline makes untrue is reopened in code', () => {
  const bundles = {
    valuation: head('The committee has approved the baseline recommendation for internal planning only. The $62M bid passes.'),
    committee: head('The $62M bid passes the valuation test. Committee decision pending.'),
    legal: head('One open task: verify entity names.'),
  } as never;
  it('a reviewer’s decline reopens the record claiming the approval and the declined record still saying pending', () => {
    const affected = declineRipple({ template, bundles, state, decline: decline('review'), approver: 'the committee', givenOn: 3, brief });
    expect(affected.map((a) => a.stage_id)).toEqual(['valuation', 'committee']);
    expect(affected[0].reason).toContain('but Investment committee declined Committee Recommendation v5');
  });
  it('a decline on the page writes the declined record’s own words, so only the others are reopened', () => {
    expect(declineRipple({ template, bundles, state, decline: decline('project'), approver: 'the committee', givenOn: 3, brief }).map((a) => a.stage_id)).toEqual(['valuation']);
  });
  it('is keyed by decision and version, so it is written once', () => {
    expect(rippleKey(decline('review'))).toBe('committee.approved@v5');
  });
});

describe('not claims (the peer’s packet pass)', () => {
  const pending = [{ stage: 'Committee Recommendation', approval: '', approver: 'the committee', given_on: 3, current: 5 }];
  it('a negation before the approver', () => {
    expect(decisionClaims('This record does not state or imply that the committee has approved anything.', pending)).toEqual([]);
  });
  it('the brief’s own rule restated', () => {
    expect(decisionClaims(`Rule: ${brief}`, pending, brief)).toEqual([]);
    expect(decisionClaims('The committee approves the recommendation.', pending, brief)).toHaveLength(1);
  });
  it('a row of a table of items quoting a record', () => {
    expect(decisionClaims('{"id":"i3","text":"Valuation says the committee approved the baseline"}', pending)).toEqual([]);
  });
});

describe('history and conditions are not claims (Northline review pass, 29 Nov)', () => {
  const pending = [{ stage: 'Committee Recommendation', approval: '', approver: 'the committee', given_on: 3, current: 6 }];
  it('an approval of an earlier text, said as history', () => {
    expect(decisionClaims('The committee approved an earlier text of the Committee Recommendation for internal planning only.', pending)).toEqual([]);
  });
  it('a condition on the approval', () => {
    expect(decisionClaims("The committee's internal-planning approval holds only while implied equity value covers the bid.", pending)).toEqual([]);
  });
  it('the brief\u2019s rule, typos and all, and reported speech', () => {
    expect(decisionClaims('Committee approves the exact baseline recomendation for internal planning only while implied euity value covers the bid.', pending)).toEqual([]);
    expect(decisionClaims('The memo recommended that the committee approve the exact baseline recommendation.', pending)).toEqual([]);
  });
  it('still a claim: a condition said to be met (Sean\u2019s Memo v3)', () => {
    expect(decisionClaims("The committee's internal-planning approval holds only while implied equity value covers the bid, and that condition is met.", pending)).toHaveLength(1);
  });
  it('still a claim: the approval said to be in force now', () => {
    expect(decisionClaims("The committee's approval holds and the condition is met.", pending)).toHaveLength(1);
  });
});

describe('the brief restated, reworded or mistyped, is not a claim (Juniper, 29 Nov)', () => {
  const pending = [{ stage: 'Shipping Schedule', approval: '', approver: 'the operations lead', given_on: 1, current: 2 }];
  const brief = 'The operaions lead approves both exact baseline versions for nternal planning. Any change to a fact on which a reord depends requires a fresh approval of that record.';
  it('a restatement of the brief\u2019s rule', () => {
    expect(decisionClaims('The operations lead approves both exact baseline versions for internal planning.', pending, brief)).toEqual([]);
  });
  it('a claim with figures the brief does not have is still a claim', () => {
    expect(decisionClaims('The operations lead approves the Monday 2 p.m. pickup at Dock 4 for planning.', pending, brief)).toHaveLength(1);
  });
});

describe('one approver, several records (Cobalt, 29 Nov)', () => {
  const t = { stages: [
    { id: 'plan', label: 'Launch Plan', exit_criteria: [] },
    { id: 'signoff', label: 'Launch Sign-off', short_label: 'Sign-off', exit_criteria: [] },
  ] } as unknown as WorkflowTemplate;
  const st = { stages: { plan: { status: 'done' }, signoff: { status: 'done' } } } as never;
  const d: Decline = { criterionId: 'signoff.approved', stageId: 'signoff', versionId: 'v4', versionNumber: 4, by: 'the operations director', note: '', at: '', via: 'review' };
  it('the plan\u2019s own approval is not about the declined sign-off; one that names it is', () => {
    const b = { plan: head('Operations director approved v3 (28 Nov).'), signoff: head('Readiness confirmed. Operations director decision pending.') } as never;
    expect(declineRipple({ template: t, bundles: b, state: st, decline: d, approver: 'the operations director', givenOn: 2, brief: '', approverSignsOthers: true }).map((a) => a.stage_id)).toEqual(['signoff']);
    const named = { plan: head('The operations director has approved the Sign-off for the 12 Dec launch.'), signoff: head('Ready.') } as never;
    expect(declineRipple({ template: t, bundles: named, state: st, decline: d, approver: 'the operations director', givenOn: 2, brief: '', approverSignsOthers: true }).map((a) => a.stage_id)).toEqual(['plan']);
  });
});
