import { describe, expect, it } from 'vitest';

import { bringsComments, holdSentence, reviewerHold } from './reviewer-hold';
import type { WorkflowTemplate } from './types';

// Shaped on the client's Cobalt Workshop brief and stages (11 Dec; L-522).
const BRIEF = 'Write a short equipment return reminder for volunteers. Save the first written version as my original. You may check it and report any issues, but do not edit, rewrite, apply findings to it, or create a replacement version until I provide reviewer comments in a later session. Wait if no reviewer comments have arrived.';
const template = {
  stages: [
    { id: 'brief', label: 'Reminder brief', renderer: 'prose', exit_criteria: [] },
    { id: 'original', label: 'Original reminder', renderer: 'prose', exit_criteria: [] },
    { id: 'check', label: 'Check of the original', renderer: 'review', exit_criteria: [] },
    { id: 'changes', label: 'Reviewer changes to accept', renderer: 'list', exit_criteria: [{ id: 'changes.ok', label: 'I choose which reviewer changes to accept', check: 'manual' }] },
    { id: 'revised', label: 'Revised reminder', renderer: 'prose', exit_criteria: [] },
  ],
} as unknown as WorkflowTemplate;

describe('the original waits for reviewer comments (L-522, Cobalt Workshop)', () => {
  it('reads the brief\'s own sentence', () => {
    expect(holdSentence([BRIEF])).toMatch(/^You may check it and report any issues, but do not edit/);
    expect(holdSentence(['Write a reminder. Revise it once the check is done.'])).toBeNull();
    expect(holdSentence(['Use separate stages. No reviewer comments have arrived. Stop at that gate. Do not edit it, apply findings, rewrite it, or create a replacement version until I supply reviewer comments in a later session.'])).toMatch(/until I supply reviewer comments/);
  });

  it('holds while no comment has arrived, and names the original and the reviewer stage', () => {
    const hold = reviewerHold({ brief: [BRIEF], template, versions: () => [] });
    expect(hold).toMatchObject({ originalStageId: 'original', reviewerStageIds: ['changes'], waiting: true });
  });

  it('Go\'s own rows on the reviewer stage, and the brief restated as a fact, bring no comment', () => {
    const hold = reviewerHold({
      brief: [BRIEF], template,
      versions: (id) => (id === 'changes' ? [{ source_operation: 'agent_draft', content: '{"kind":"stage_items","items":[]}' }] : []),
      facts: [{ statement: 'No reviewer comments have arrived.', source_kind: 'brief', retired_at: null }],
    });
    expect(hold?.waiting).toBe(true);
  });

  it('comments the user wrote on the stage, recorded as a fact, or a reviewer\'s answer release it', () => {
    const base = { brief: [BRIEF], template };
    expect(reviewerHold({ ...base, versions: (id) => (id === 'changes' ? [{ source_operation: 'stage_edit', content: 'Say "by 4:00 p.m.", not "at".' }] : []) })?.waiting).toBe(false);
    expect(reviewerHold({ ...base, versions: () => [], facts: [{ statement: 'Reviewer comments: say "by 4:00 p.m." and name the blue bin first.', source_kind: 'user_edit', retired_at: null }] })?.waiting).toBe(false);
    expect(reviewerHold({ ...base, versions: () => [], events: [{ type: 'review_answered' }] })?.waiting).toBe(false);
  });

  it('a fact that says none have come does not release it', () => {
    expect(bringsComments('Reviewer comments have not arrived yet.')).toBe(false);
    expect(bringsComments('Wait if no reviewer comments have arrived.')).toBe(false);
    expect(bringsComments('The reviewer asked for "by 4:00 p.m." instead of "at 4:00 p.m.".')).toBe(true);
  });

  it('Juniper Room: "Wait for those comments before revising", with First draft as the original', () => {
    const brief = 'Draft a 100-word volunteer welcome note. Save this first draft so I can return to it. I will provide a reviewer’s comments in a later session. Wait for those comments before revising, and keep the original draft alongside the revised version so I can compare them.';
    const juniper = {
      stages: [
        { id: 'brief', label: 'Brief and success measure', renderer: 'prose', exit_criteria: [] },
        { id: 'first_draft', label: 'First draft', renderer: 'prose', exit_criteria: [] },
        { id: 'comments', label: 'Reviewer comments check', renderer: 'review', exit_criteria: [] },
        { id: 'both', label: 'Original and revised note', renderer: 'prose', exit_criteria: [] },
      ],
    } as unknown as WorkflowTemplate;
    expect(holdSentence([brief])).toMatch(/^Wait for those comments before revising/);
    expect(reviewerHold({ brief: [brief], template: juniper, versions: () => [] })).toMatchObject({ originalStageId: 'first_draft', reviewerStageIds: ['comments'], waiting: true });
    expect(holdSentence(['Wait for those comments before revising.'])).toBeNull();
  });

  it('no original stage, no hold', () => {
    const plain = { stages: template.stages.filter((s) => s.id !== 'original') } as unknown as WorkflowTemplate;
    expect(reviewerHold({ brief: [BRIEF], template: plain, versions: () => [] })).toBeNull();
  });
});
