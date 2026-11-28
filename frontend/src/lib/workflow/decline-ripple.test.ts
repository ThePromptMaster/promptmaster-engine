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
