/**
 * L-528 (12 Dec hand pass, a rebuild of the client's Cobalt Workshop): the revised note's v5 headed its copy of the
 * original "Original reminder (as approved, unchanged)". Nobody had approved the original: the user approved the
 * check of it and decided which reviewer changes to accept.
 */
import { describe, expect, it } from 'vitest';
import { approvalClaimFindings, approvalClaims, stagesApproved } from './approval-claims';

const stages = [
  { id: 'original_reminder', label: 'Original reminder', exit_criteria: [{ id: 'original_reminder.approved', label: 'I approve the original', check: 'manual' as const }] },
  { id: 'check_of_the_original', label: 'Check of the original', exit_criteria: [{ id: 'check_of_the_original.approved', label: 'The check is fair', check: 'manual' as const }] },
  { id: 'reviewer_changes_to_accept', label: 'Reviewer changes to accept', exit_criteria: [{ id: 'reviewer_changes_to_accept.approved', label: 'I choose which reviewer changes to accept', check: 'manual' as const }] },
  { id: 'revised_reminder', label: 'Revised reminder', exit_criteria: [{ id: 'revised_reminder.approved', label: 'I approve the revised reminder for internal use', check: 'manual' as const }] },
];
const events = [
  { type: 'approval_given' as const, stage_id: 'check_of_the_original' },
  { type: 'approval_given' as const, stage_id: 'reviewer_changes_to_accept' },
];
const V5 = [
  '## Original reminder (as approved, unchanged)',
  '',
  '**Subject: Please return your workshop equipment by Tuesday at 4:00 p.m.**',
  '',
  "If you're not sure whether something needs to come back, ask your workshop coordinator.",
  '',
  '## Revised reminder (internal)',
  '',
  '**Status:** Approval pending.',
].join('\n');

describe('another record called approved with no approval on record', () => {
  it("flags Cobalt v5's heading: the original was never approved", () => {
    const found = approvalClaimFindings(V5, stages, 'revised_reminder', events);
    expect(found).toHaveLength(1);
    expect(found[0].category).toBe('Approval not on record');
    expect(found[0].summary).toBe('"Original reminder (as approved, unchanged)" calls Original reminder approved, but no approval of Original reminder is on record.');
  });

  it('says nothing when an approval of that record is on record, as an event or a stored tick', () => {
    expect(approvalClaimFindings(V5, stages, 'revised_reminder', [...events, { type: 'approval_given', stage_id: 'original_reminder' }])).toEqual([]);
    expect(approvalClaimFindings(V5, stages, 'revised_reminder', events, { 'original_reminder.approved': true })).toEqual([]);
  });

  it('reads the other forms: "v1 was approved", "the approved Original reminder"', () => {
    const approved = stagesApproved(stages, events);
    expect(approvalClaims('Original reminder v1 was approved on Tuesday.', stages, 'revised_reminder', approved)).toHaveLength(1);
    expect(approvalClaims('This keeps the approved Original reminder as it is.', stages, 'revised_reminder', approved)).toHaveLength(1);
  });

  it('leaves alone what says it is not approved, a condition, and approved records', () => {
    const approved = stagesApproved(stages, events);
    for (const text of [
      'Original reminder is not approved yet.',
      'Original reminder (unapproved) is kept as it was saved.',
      'Once Original reminder is approved, it can go out.',
      'Check of the original (approved by you).',
      'Reviewer changes to accept: approved.',
      'Original reminder, unchanged.',
    ]) expect(approvalClaims(text, stages, 'revised_reminder', approved), text).toEqual([]);
  });

  it("never reads the stage's own approval words, which are the record's own (L-518)", () => {
    expect(approvalClaims('Revised reminder (approved).', stages, 'revised_reminder', new Set())).toEqual([]);
  });

  it('says nothing without the record', () => {
    expect(approvalClaimFindings(V5, stages, 'revised_reminder', undefined)).toEqual([]);
  });
});
