/**
 * L-480, the client's Willow Room and Juniper Room (6 Dec): the approval trail. The stages, questions, answers and
 * texts are the client's own, read from production.
 */
import { describe, expect, it } from 'vitest';

import { approvalGivenInAnswer, approvalInAnswer, approvalNamedInAnswer } from '@/lib/agent/answer-approval';
import { checkHoldsApproval } from './approval-check';
import { approvalAnswersReplaced, approvalCovers, approvedThrough } from './approval-covers';
import { citedQuoteConflicts, citedQuoteFindings, fixCitedQuotes } from './cited-quotes';
import { answerNamesOtherRecord, approvesApproval } from './declines';
import { namedVersionOf, reservedApprovalAsked } from './left-to-go-approvals';
import { recordStatus } from './record-status';
import { stageStatusSummary } from './stage-status';
import { viewedVersionLine } from './timeline';
import { versionConflicts } from './version-refs';
import type { StageDefinition, WorkflowTemplate } from './types';

const stage = (id: string, label: string, approval?: string): StageDefinition =>
  ({
    id, label, short_label: label, renderer: 'prose', entry_prompt_hint: '',
    exit_criteria: approval ? [{ id: `${id}.approved`, label: approval, check: 'manual', blocking: true, authority: 'reserved' }] : [],
    transitions: { default_next: null },
  }) as unknown as StageDefinition;

const willow = { stages: [stage('draft_notice', 'Draft notice'), stage('human_approval', 'Human approval', 'I approve the current draft notice for the final handoff'), stage('final_handoff', 'Final handoff', 'I approve this final handoff')] } as unknown as WorkflowTemplate;
const juniper = { stages: [stage('draft_notice', 'Draft notice'), stage('human_approval', 'Human approval', 'I approve the exact current Draft notice version shown here'), stage('final_handoff', 'Final handoff', 'I approve this Final handoff as written')] } as unknown as WorkflowTemplate;

const INTRO = 'This is an internal, fictional QA handoff for the Willow Room. Success means this exact sentence is drafted, a person explicitly approves the current draft, and the final handoff records the approved sentence and the version that was approved.';
const notice = (time: string) => `${INTRO}\n\nThe Willow Room opens at ${time}`;
const v = (id: string, n: number, content: string) => ({ id, version_number: n, content });

const WILLOW_Q3 = 'Do you approve Draft notice v3, "The Willow Room opens at 11:45 a.m.", for the final handoff? It differs from your original sentence, which says 9:00 a.m. If you approve, the handoff will record the 11:45 a.m. sentence and v3 as the approved version. If you don\'t, nothing moves forward until the Draft notice is settled.';
const JUNIPER_Q = 'Do you approve Draft notice v3, "The Juniper Room closes at 5:30 p.m.", as the exact wording for the Final handoff? If yes, tick "I approve the exact current Draft notice version shown here" in the "To finish this stage" checklist. The handoff will then quote that sentence and name v3. If no, the sentence goes back to Draft notice for revision, and the new version will need your approval again before any handoff is written.';

describe('the answer approves what the question asks, on the stage it was asked on (W1)', () => {
  const versions: Record<string, { id: string; version_number: number }[]> = {
    draft_notice: [v('d1', 1, ''), v('d2', 2, ''), v('d3', 3, '')],
    human_approval: [v('h1', 1, ''), v('h2', 2, ''), v('h3', 3, '')],
    final_handoff: [],
  };

  it('Willow Q3: "I approve v3 (11:45 a.m.) for the final handoff" approves Human approval, never Final handoff', () => {
    const got = approvalInAnswer({
      template: willow, stageId: 'human_approval', question: WILLOW_Q3, answer: 'I approve v3 (11:45 a.m.) for the final handoff',
      choices: ['I approve v3 (11:45 a.m.) for the final handoff', 'Not yet. Go back and use the original 9:00 a.m. sentence'],
      open: () => true, versions: (id) => versions[id] ?? [],
    });
    expect(got).toMatchObject({ criterionId: 'human_approval.approved', stageId: 'human_approval', gives: 'approval' });
    // "v3" there is Draft notice's: the approval is given on Human approval's current version, not a guessed v3.
    expect(got?.versionId).toBeUndefined();
  });

  it('a stage with nothing written is never the approval asked for, even when the question names it', () => {
    const got = reservedApprovalAsked(willow, WILLOW_Q3, { stageId: 'human_approval', anyAuthority: true, written: (id) => (versions[id] ?? []).length > 0 });
    expect(got?.criterion.id).toBe('human_approval.approved');
  });

  it('a later stage the question only names as the destination is not what it asks to approve, written or not', () => {
    expect(reservedApprovalAsked(willow, WILLOW_Q3, { stageId: 'human_approval', anyAuthority: true })?.criterion.id).toBe('human_approval.approved');
    expect(reservedApprovalAsked(willow, WILLOW_Q3, { stageId: 'human_approval', anyAuthority: true, open: () => true, written: () => true })?.criterion.id).toBe('human_approval.approved');
    // Named as the thing approved, it is.
    expect(reservedApprovalAsked(willow, 'Do you approve the Final handoff as written?', { stageId: 'final_handoff', anyAuthority: true, written: () => true })?.criterion.id).toBe('final_handoff.approved');
  });

  it('the control Go named is the approval', () => {
    const got = reservedApprovalAsked(juniper, 'Shall I record it?', { stageId: 'final_handoff', control: 'I approve the exact current Draft notice version shown here' });
    expect(got?.criterion.id).toBe('human_approval.approved');
  });

  it('a version number counts only after the approving stage\'s own name', () => {
    expect(namedVersionOf('Do you approve Draft notice v3 for the final handoff?', willow.stages[1], willow.stages)).toBeNull();
    expect(namedVersionOf('I approve Human approval v2', willow.stages[1], willow.stages)).toBe(2);
    expect(namedVersionOf('I approve v2', willow.stages[1], willow.stages)).toBe(2);
  });

  it('Juniper: "I approve Draft notice v3 as shown" approves Human approval; Draft notice is what its label names (J)', () => {
    const label = juniper.stages[1].exit_criteria[0].label;
    expect(approvesApproval('I approve Draft notice v3 as shown', label)).toBe(true);
    expect(answerNamesOtherRecord('I approve Draft notice v3 as shown', juniper.stages[1], juniper.stages, label)).toBe(false);
    // Without the label, as before: read as naming another record, and kept as a fact.
    expect(answerNamesOtherRecord('I approve Draft notice v3 as shown', juniper.stages[1], juniper.stages)).toBe(true);
    const got = approvalInAnswer({
      template: juniper, stageId: 'human_approval', question: JUNIPER_Q, answer: 'I approve Draft notice v3 as shown',
      choices: ['I approve Draft notice v3 as shown', 'Not approved: go back and revise the Draft notice'],
      control: 'I approve the exact current Draft notice version shown here',
      open: () => true, versions: (id) => versions[id] ?? [],
    });
    expect(got).toMatchObject({ criterionId: 'human_approval.approved', gives: 'approval' });
  });

  it('an approval that names a genuinely other record is still not given here', () => {
    expect(answerNamesOtherRecord('I approve the Final handoff', willow.stages[1], willow.stages, willow.stages[1].exit_criteria[0].label)).toBe(true);
  });
});

describe('an approval names what it covers (W4)', () => {
  const read = [{ stage: 'draft_notice', id: 'a6ac0a12', number: 3, hash: '6811327b' }];

  it('Human approval v3 approves Draft notice v3, the version it read', () => {
    expect(approvalCovers(willow, 'human_approval', 'I approve the current draft notice for the final handoff', read)).toEqual([{ stage_id: 'draft_notice', version_id: 'a6ac0a12', version_number: 3 }]);
    expect(approvalCovers(willow, 'final_handoff', 'I approve this final handoff', read)).toEqual([]);
  });

  it('names Draft notice when its words are apart: "the current draft of the notice" (8 Dec hand pass, a Willow rebuild)', () => {
    expect(approvalCovers(willow, 'human_approval', 'I approve the current draft of the notice', read)).toEqual([{ stage_id: 'draft_notice', version_id: 'a6ac0a12', version_number: 3 }]);
    // One word of the name is not the name: "the notice board" does not name Draft notice.
    expect(approvalCovers(willow, 'human_approval', 'I approve the notice board', read)).toEqual([]);
  });

  const events = [
    { type: 'approval_given', stage_id: 'human_approval', created_at: '2026-12-06T21:59:10Z', payload: { criterion_id: 'human_approval.approved', version_id: 'h3', version_number: 3, covers: [{ stage_id: 'draft_notice', version_id: 'a6ac0a12', version_number: 3 }] } },
  ];

  it('Draft notice v3, read later, says it was approved through Human approval v3', () => {
    const line = viewedVersionLine({ viewed: { id: 'a6ac0a12', version_number: 3 }, current: { id: 'e69909b1', version_number: 4 }, events: events as never, stages: willow.stages });
    expect(line).toBe('Reading v3 · approved through Human approval v3 · by you, 6 Dec · v4 is current');
  });

  it('the stage status line and every export say it too', () => {
    const through = approvedThrough(events, willow.stages, 'draft_notice', { 'human_approval.approved': true });
    expect(through).toEqual({ version: 3, versionId: 'a6ac0a12', through: 'Human approval v3' });
    expect(approvedThrough(events, willow.stages, 'draft_notice', { 'human_approval.approved': false })).toBeNull();
    // Only while the approval stands on the version it was given on (L-520).
    expect(approvedThrough(events, willow.stages, 'draft_notice', { 'human_approval.approved': true }, { 'human_approval.approved': 'h3' })?.version).toBe(3);
    expect(approvedThrough(events, willow.stages, 'draft_notice', { 'human_approval.approved': true }, { 'human_approval.approved': 'h4' })).toBeNull();
    const status = recordStatus(willow.stages[0], [v('a6ac0a12', 3, notice('11:45 a.m.'))] as never, {}, {}, false, undefined, new Set(), {}, through);
    expect(status.line).toBe('v3 current · approved through Human approval v3');
    const line = stageStatusSummary({
      stage: willow.stages[0], versions: [v('a6ac0a12', 3, '')], checkedVersionIds: new Set(['a6ac0a12']), events: events as never,
      manualChecks: { 'human_approval.approved': true }, manualCheckVersions: {}, actionable: [], stages: willow.stages,
    });
    expect(line?.approvedThrough).toEqual({ version: 3, through: 'Human approval v3' });
  });

  it('an earlier answer that gave the approval in words is replaced once it is approved (J)', () => {
    const facts = [
      { id: 'f1', statement: `Decided by the user — asked "${JUNIPER_Q.slice(0, 120)}", answered: I approve Draft notice v3 as shown`, source_ref: { via: 'go answer', question: JUNIPER_Q, stage_id: 'human_approval' }, retired_at: null },
      { id: 'f2', statement: 'The Juniper Room is on the second floor.', source_ref: {}, retired_at: null },
    ];
    expect(approvalAnswersReplaced(facts as never, juniper, 'human_approval.approved')).toEqual(['f1']);
    expect(approvalAnswersReplaced(facts as never, juniper, 'final_handoff.approved')).toEqual([]);
  });
});

describe('a quote that contradicts the version it cites holds the approval (W3)', () => {
  const bundles = {
    draft_notice: { versions: [v('d1', 1, notice('9:00 a.m.')), v('d2', 2, notice('10:30 a.m.')), v('d3', 3, notice('11:45 a.m.'))] },
  };
  // Final handoff v3, as Go saved it at 22:24:38.
  const HANDOFF_V3 = '# Willow Room: Internal Handoff\n\n**INTERNAL ONLY.** This is a fictional QA project and is not for distribution.\n\n**Notice sentence:**\n\n> The Willow Room opens at 9:00 a.m.\n\n**Version approved:** Draft notice — v3\n\n**Draft approval:** Given at the Human approval stage, on Draft notice — v3: "I approve the current draft notice for the final handoff."\n\n**Final handoff approval:** Approval pending.';
  // Final handoff v6's history line: each quote with its own version.
  const HISTORY = '- **Superseded:** Draft notice v1, "The Willow Room opens at 9:00 a.m.", was replaced for the final handoff by approved Draft notice v3, "The Willow Room opens at 11:45 a.m."';
  // Human approval v3: the original sentence is quoted beside no citation.
  const APPROVAL_V3 = '# Human approval\n\n**Draft under review:** Draft notice — v3\n\n> The Willow Room opens at 11:45 a.m.\n\nThis sentence differs from the original exact sentence, "The Willow Room opens at 9:00 a.m.": the opening time is 11:45 a.m. instead of 9:00 a.m.';

  it('finds the 9:00 a.m. quote under Draft notice v3', () => {
    const found = citedQuoteConflicts(willow, bundles, 'final_handoff', HANDOFF_V3);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ stageId: 'draft_notice', version: 3, quote: 'The Willow Room opens at 9:00 a.m.', says: 'The Willow Room opens at 11:45 a.m.', quoted: ['9:00 a.m.'], cited: ['11:45 a.m.'] });
    expect(citedQuoteFindings(found)[0].summary).toBe('Quotes 9:00 a.m. as Draft notice v3; Draft notice v3 says 11:45 a.m.: "The Willow Room opens at 11:45 a.m."');
  });

  it('holds the handoff\'s approval, naming the quote first', () => {
    const findings = [{ id: 'f1', category: 'Accuracy', summary: 'The owner line says "to confirm".' }, ...citedQuoteFindings(citedQuoteConflicts(willow, bundles, 'final_handoff', HANDOFF_V3))];
    const says = checkHoldsApproval({ version_id: 'fh3', findings, completeness_status: 'complete' } as never, willow.stages[2], 'fh3');
    expect(says).toBe('2 problems, for example: Quotes 9:00 a.m. as Draft notice v3; Draft notice v3 says 11:45 a.m.: "The Willow Room opens at 11:45 a.m."');
  });

  it('reads history and a quote of the original as they are', () => {
    expect(citedQuoteConflicts(willow, bundles, 'final_handoff', HISTORY)).toEqual([]);
    expect(citedQuoteConflicts(willow, bundles, 'human_approval', APPROVAL_V3)).toEqual([]);
  });

  it('copies the cited sentence in code, on its own line only', () => {
    const text = `${HANDOFF_V3}\n\n${HISTORY}`;
    const fixed = fixCitedQuotes(text, citedQuoteConflicts(willow, bundles, 'final_handoff', text));
    expect(fixed.text).toContain('> The Willow Room opens at 11:45 a.m.\n\n**Version approved:** Draft notice — v3');
    expect(fixed.text).toContain('Draft notice v1, "The Willow Room opens at 9:00 a.m.", was replaced');
    expect(fixed.changed).toEqual(['Draft notice v3: "The Willow Room opens at 11:45 a.m."']);
  });
});

describe('version references read the words, not the quotes (J)', () => {
  const bundles = { draft_notice: { versions: [v('d1', 1, ''), v('d2', 2, ''), v('d3', 3, ''), v('d4', 4, '')] } };
  it('a quoted tick label with "current" does not make the line name the current version', () => {
    // Juniper's Final handoff v2: the answer and the tick label are quoted; v3 is the version the answer named.
    const line = '**Approval on record:** On 6 Dec the user answered, "I approve Draft notice v3 as shown." The user also ticked "I approve the exact current Draft notice version shown here" on the Human approval checklist.';
    expect(versionConflicts(juniper, bundles, {}, 'final_handoff', line)).toEqual([]);
  });
  it('a line recording the version approved is the approval\'s, never renumbered', () => {
    expect(versionConflicts(juniper, bundles, {}, 'final_handoff', '**Approved version:** Draft notice v3, the current approved wording.')).toEqual([]);
  });
  it('a line calling an older version current is still found', () => {
    expect(versionConflicts(juniper, bundles, {}, 'final_handoff', 'The current wording is Draft notice v3.')).toHaveLength(1);
  });
});

describe('an approval typed under a question kept from another stage (8 Dec hand pass, a Willow rebuild)', () => {
  // The rebuild's own labels and the question Go kept from Draft notice, word for word.
  const rebuilt = { stages: [stage('draft_notice', 'Draft notice'), stage('human_approval', 'Human approval', 'I explicitly approve the current draft of the notice'), stage('final_handoff', 'Final handoff', 'I approve this final handoff as it stands')] } as unknown as WorkflowTemplate;
  const KEPT_Q = 'Which opening time should the draft notice carry into approval and the final handoff? If you choose 9:00 a.m., I\'ll put the draft back to "The Willow Room opens at 9:00 a.m." as a new version. If you choose 11:45 a.m., the draft stays as you edited it, and the 9:00 a.m. fact should be updated so the handoff doesn\'t contradict it.';
  const versions: Record<string, { id: string; version_number: number }[]> = { draft_notice: [v('d1', 1, ''), v('d2', 2, '')], human_approval: [v('h1', 1, '')], final_handoff: [] };

  it('approves Human approval on its current version, though the label never names the final handoff', () => {
    const args = { template: rebuilt, stageId: 'draft_notice', question: KEPT_Q, open: () => true, versions: (id: string) => versions[id] ?? [] };
    const got = approvalGivenInAnswer({ ...args, answer: 'I approve v2 (11:45 a.m.) for the final handoff' });
    expect(got).toMatchObject({ criterionId: 'human_approval.approved', stageId: 'human_approval', gives: 'approval' });
    expect(got?.versionId).toBeUndefined();
    // The question asked for no approval, so a plain answer to it gives none.
    expect(approvalGivenInAnswer({ ...args, answer: 'Yes, 11:45 a.m.' })).toBeNull();
    expect(approvalGivenInAnswer({ ...args, answer: 'Use 11:45 a.m.; the time has changed' })).toBeNull();
  });

  it('an answer must name what it approves: "I approve cutting it" approves the cut, not the draft', () => {
    const args = { template: rebuilt, stageId: 'draft_notice', question: KEPT_Q, open: () => true, versions: (id: string) => versions[id] ?? [] };
    expect(approvalGivenInAnswer({ ...args, answer: 'Yes, I approve cutting it' })).toBeNull();
    expect(approvalNamedInAnswer(rebuilt, KEPT_Q, 'Yes, I approve cutting it', { open: () => true, written: (id) => (versions[id] ?? []).length > 0 })).toBeNull();
    // Named by a version, or in the approval's own words, it is that approval; a looser "I approve it" is not.
    const written = (id: string) => (versions[id] ?? []).length > 0;
    expect(approvalNamedInAnswer(rebuilt, KEPT_Q, 'I explicitly approve the current draft of the notice', { open: () => true, written })?.criterion.id).toBe('human_approval.approved');
    expect(approvalNamedInAnswer(rebuilt, KEPT_Q, 'Yes, I approve it', { open: () => true, written })).toBeNull();
    // Nothing written on Human approval yet (Go stopped on Draft notice first): nothing to approve.
    expect(approvalNamedInAnswer(rebuilt, KEPT_Q, 'I approve v2 (11:45 a.m.) for the final handoff', { open: () => true, written: (id) => id === 'draft_notice' })).toBeNull();
  });

  it('"I approve the Final handoff" still names another record', () => {
    expect(answerNamesOtherRecord('I approve the Final handoff', { id: 'human_approval' }, rebuilt.stages, 'I explicitly approve the current draft of the notice')).toBe(true);
    expect(answerNamesOtherRecord('I approve v2 (11:45 a.m.) for the final handoff', { id: 'human_approval' }, rebuilt.stages, 'I explicitly approve the current draft of the notice')).toBe(false);
  });

  it('the kept question the approval answered leaves the list, and the earlier answer fact is replaced by it', async () => {
    const { answeredKept } = await import('@/lib/agent/user-queue');
    expect([...answeredKept([], [], [{ type: 'approval_given', payload: { criterion_id: 'human_approval.approved', kept_step_ids: ['s9'] } }])]).toEqual(['s9']);
    const fact = { id: 'f6', retired_at: null, statement: `Decided by the user — asked "${KEPT_Q}", answered: I approve v2 (11:45 a.m.) for the final handoff`, source_ref: { via: 'go answer', question: KEPT_Q, stage_id: 'draft_notice' } };
    expect(approvalAnswersReplaced([fact], rebuilt, 'human_approval.approved', (id) => (versions[id] ?? []).length > 0)).toEqual(['f6']);
  });
});

describe('a block quote a section apart from its citation (8 Dec, production pass on a copy of the notice)', () => {
  // Final handoff v5 as saved, with the approved sentence edited to 9:00 by hand, and Draft notice v2 as saved.
  const handoff = "# Internal handoff: Willow Room opening notice\n\n**Internal only. Nothing has been sent.** This handoff and the notice it carries have not been sent or distributed to anyone. Prepared for the front desk team.\n\n## Version approved\n\n**Draft notice v2.**\n\n- Approval recorded: \"I approve the current draft of the notice\"\n- Given: 8 December 2026, 02:15 UTC\n- Approver: not specified\n\n## Approved opening sentence\n\n> The Willow Room opens at 9:00 a.m. on Saturday.\n\n## Approved notice text\n\n**Internal notice: for colleagues only**\n\nThe Willow Room opens at 11:45 a.m. on Saturday.\n\nThis notice is for internal colleagues only. Please do not share it outside the organisation.\n\n## Status\n\n- **Distribution:** Not done. The notice is internal only, and nothing is to be sent.\n- **Calendar date:** The notice says \"Saturday\" without a date because no date was supplied. Readers will most likely take it to mean Saturday, 12 December 2026. This is a risk of misreading, not a defect in the approved text. Only a supplied date would remove it, and adding one would change the approved wording.\n- **Handoff approval:** Approval pending.";
  const draft = "**Objective:** Prepare an internal-only notice announcing the Willow Room opening.\n\n**Success:** A clear notice ready for approval, built around one standalone opening sentence that can be quoted exactly in the handoff.\n\n---\n\n**Internal notice: for colleagues only**\n\nThe Willow Room opens at 11:45 a.m. on Saturday.\n\nThis notice is for internal colleagues only. Please do not share it outside the organisation.\n\n---\n\n*Note (not part of the notice):* Some details have not been supplied, so the notice leaves them out on purpose. These are the calendar date of this Saturday, the location, hosts, catering and an agenda. Add them only if they are provided.";
  const template = { stages: [{ id: 'draft_notice', label: 'Draft notice' }, { id: 'human_approval', label: 'Human approval' }, { id: 'final_handoff', label: 'Final handoff' }] } as never;
  const bundles = { draft_notice: { versions: [{ version_number: 2, content: draft }] } };

  it('is read against the one version the text cites, and flagged', () => {
    const found = citedQuoteConflicts(template, bundles, 'final_handoff', handoff);
    expect(found.map((c) => [c.label, c.version, c.quoted, c.cited])).toEqual([['Draft notice', 2, ['9:00 a.m.'], ['11:45 a.m.']]]);
    // and the fix copies the approved sentence on that line only, leaving the notice text below as it is
    const fixed = fixCitedQuotes(handoff, found).text;
    expect(fixed).toContain('> The Willow Room opens at 11:45 a.m. on Saturday.');
    expect(fixed).not.toContain('9:00');
  });

  it('a text citing two versions leaves an uncited quote alone', () => {
    const two = handoff.replace('**Draft notice v2.**', '**Draft notice v2**, replacing Human approval v1.');
    expect(citedQuoteConflicts(template, { ...bundles, human_approval: { versions: [{ version_number: 1, content: 'I approve it.' }] } }, 'final_handoff', two)).toEqual([]);
  });

  it('the right quote, a section apart, is not flagged', () => {
    expect(citedQuoteConflicts(template, bundles, 'final_handoff', handoff.replace('opens at 9:00 a.m.', 'opens at 11:45 a.m.'))).toEqual([]);
  });
});

describe('an answer naming the stage and version it approves, under a question that asked for none (8 Dec, forced)', () => {
  // The client's Juniper wording, "I approve Draft notice v3 as shown", typed at a question that asks for no approval.
  const notice = { stages: [stage('draft_notice', 'Draft notice', 'I approve the exact current Draft notice version shown here'), stage('final_handoff', 'Final handoff', 'I approve this final handoff as it stands')] } as unknown as WorkflowTemplate;
  const versions: Record<string, { id: string; version_number: number }[]> = { draft_notice: [v('d1', 1, ''), v('d2', 2, ''), v('d3', 3, '')], final_handoff: [] };
  const args = { template: notice, stageId: 'draft_notice', question: 'Which way should this go?', open: () => true, versions: (id: string) => versions[id] ?? [] };

  it('is that approval, on the version it names', () => {
    expect(approvalGivenInAnswer({ ...args, answer: 'I approve Draft notice v3 as shown' })).toMatchObject({ criterionId: 'draft_notice.approved', stageId: 'draft_notice', versionId: 'd3', gives: 'approval' });
  });

  it('an answer that names nothing, or only approves a change, is still not an approval', () => {
    expect(approvalGivenInAnswer({ ...args, answer: 'Yes, I approve cutting it' })).toBeNull();
    expect(approvalGivenInAnswer({ ...args, answer: 'Yes, I approve it' })).toBeNull();
    expect(approvalGivenInAnswer({ ...args, answer: 'Use the draft as shown' })).toBeNull();
  });
});

describe('"with the revised subject line" describes the version approved; "with X corrected" asks for a change (8 Dec hand pass)', () => {
  // A test copy of the client's East Dock case: the answer Go recorded on 18 Nov, word for word.
  const EAST_DOCK = 'Yes, I approve Final announcement v2 with the revised subject line, to send to warehouse staff.';
  const LABEL = 'I approve this announcement to send to warehouse staff';

  it('approves', () => {
    expect(approvesApproval(EAST_DOCK, LABEL)).toBe(true);
    expect(approvesApproval('I approve it with the updated dates')).toBe(true);
  });

  it('a change still to make is still a condition', () => {
    expect(approvesApproval('I approve it with the approval section corrected')).toBe(false);
    expect(approvesApproval('I approve it with changes')).toBe(false);
    expect(approvesApproval('I approve it with the updated figures added')).toBe(false);
    expect(approvesApproval('I approve it with the subject line revised')).toBe(false);
  });

  it('a legacy answer saying so is retired by the approval it gave', () => {
    const announcement = { stages: [stage('final_announcement', 'Final announcement', LABEL)] } as unknown as WorkflowTemplate;
    const question = 'Paused — the objective is not met. Waiting for: The user\'s approval to send the current Final announcement v2. Their approval "I approve this announcement to send to warehouse staff" was given on v1. Do you approve Final announcement v2, with the revised subject line, to send to warehouse staff?';
    const kept = { id: 'e48cc527', statement: `Decided by the user — asked "${question}", answered: ${EAST_DOCK}`, source_ref: { via: 'go answer', question, stage_id: 'final_announcement' }, retired_at: null };
    expect(approvalAnswersReplaced([kept], announcement, 'final_announcement.approved')).toEqual(['e48cc527']);
  });

  it('an answer naming the stage and version, under a question that asked for none, is retired too', () => {
    const notice = { stages: [stage('draft_notice', 'Draft notice', 'I approve the exact current Draft notice version shown here')] } as unknown as WorkflowTemplate;
    const kept = { id: 'j1', statement: 'Decided by the user — asked "Which way should this go?", answered: I approve Draft notice v3 as shown', source_ref: { via: 'go answer', question: 'Which way should this go?', stage_id: 'draft_notice' }, retired_at: null };
    expect(approvalAnswersReplaced([kept], notice, 'draft_notice.approved', () => true)).toEqual(['j1']);
  });
});
