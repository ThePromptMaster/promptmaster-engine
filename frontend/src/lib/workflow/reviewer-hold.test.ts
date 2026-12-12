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
      facts: [{ statement: 'No reviewer comments have arrived.', retired_at: null }, { statement: 'I will provide a reviewer\u2019s comments in a later session.', retired_at: null }],
    });
    expect(hold?.waiting).toBe(true);
  });

  it('comments the user wrote on the stage, recorded as a fact, or a reviewer\'s answer release it', () => {
    const base = { brief: [BRIEF], template };
    expect(reviewerHold({ ...base, versions: (id) => (id === 'changes' ? [{ source_operation: 'stage_edit', content: 'Say "by 4:00 p.m.", not "at".' }] : []) })?.waiting).toBe(false);
    expect(reviewerHold({ ...base, versions: () => [], facts: [{ statement: 'Reviewer comments: say "by 4:00 p.m." and name the blue bin first.', retired_at: null }] })?.waiting).toBe(false);
    // 12 Dec production pass: typed into the Facts panel after the original was written ("added to the brief").
    const original = (id: string) => (id === 'original' ? [{ source_operation: 'agent_draft', content: 'Return it.', created_at: '2026-12-12T03:02:17Z' }] : []);
    const typed = { statement: 'Reviewer comments from the volunteer lead: say "bring your equipment back" instead of "return equipment".', retired_at: null };
    expect(reviewerHold({ ...base, versions: original, facts: [{ ...typed, created_at: '2026-12-12T03:10:00Z' }] })?.waiting).toBe(false);
    // The same words recorded at setup, before the original existed, restate the brief.
    expect(reviewerHold({ ...base, versions: original, facts: [{ ...typed, created_at: '2026-12-12T03:01:00Z' }] })?.waiting).toBe(true);
    expect(reviewerHold({ ...base, versions: () => [], events: [{ type: 'review_answered' }] })?.waiting).toBe(false);
  });

  it('the kept original takes no correction a check accepted (12 Dec production pass: Go carried one into it four times)', async () => {
    const { pendingCorrections } = await import('./pending-corrections');
    const { keptOriginal } = await import('./reviewer-hold');
    const t = { stages: [
      { id: 'original', label: 'Original reminder', renderer: 'prose', exit_criteria: [] },
      { id: 'check', label: 'Check of the original', renderer: 'review', exit_criteria: [] },
      { id: 'changes', label: 'Reviewer changes to accept', renderer: 'list', exit_criteria: [] },
    ] } as unknown as WorkflowTemplate;
    const row = { id: 'f1', finding: 'Wording', suggested_change: 'Replace "Cobalt Workshop" with "bring your Cobalt Workshop equipment back"', status: 'accepted', status_source: 'policy' };
    const bundles = {
      original: { versions: [{ content: 'Cobalt Workshop: return equipment by Tuesday.', version_number: 1, source_operation: 'agent_draft' }] },
      check: { versions: [{ content: JSON.stringify({ kind: 'stage_items', items: [row] }), version_number: 2, source_operation: 'agent_revise' }] },
    };
    expect(pendingCorrections(t, bundles)).toHaveLength(1);
    const kept = keptOriginal({ brief: [BRIEF], template: t, versions: (id) => (bundles as Record<string, { versions: { source_operation: string; content: string }[] }>)[id]?.versions ?? [] });
    expect([...kept]).toEqual(['original']);
    expect(pendingCorrections(t, bundles, new Set(), kept)).toHaveLength(0);
  });

  it('a fact that says none have come does not release it', () => {
    expect(bringsComments('Reviewer comments have not arrived yet.')).toBe(false);
    expect(bringsComments('Wait if no reviewer comments have arrived.')).toBe(false);
    expect(bringsComments('The reviewer asked for "by 4:00 p.m." instead of "at 4:00 p.m.".')).toBe(true);
    expect(bringsComments('I will provide a reviewer\u2019s comments in a later session.')).toBe(false);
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
