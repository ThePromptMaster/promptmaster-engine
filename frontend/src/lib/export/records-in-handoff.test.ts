import { describe, expect, it } from 'vitest';

import { markdownToBlocks } from './docx-export';
import { awaitingElsewhere, pendingElsewhereLine, toManuscriptMarkdown, type ExportBundle } from './project-export';
import { recordStages } from '@/lib/workflow/record-set';
import { recordStatus } from '@/lib/workflow/record-status';
import { approvalWording, briefSendsNothing, isOutgoing, outsideParty } from '@/lib/workflow/left-to-go-approvals';
import { versionHref } from '@/lib/workflow/version-refs';
import { initialState } from '@/lib/workflow/engine';
import { remarkLineBreaks } from '@/lib/markdown/breaks';
import type { StageDefinition, WorkflowTemplate } from '@/lib/workflow/types';
import type { ArtifactVersion, Project } from '@/types/project';

/**
 * The client's 4–6 Dec tests (L-446–L-450): the handoff and Word left a check stage out while Markdown printed it
 * (Maple library move, Cedar Span), said nothing of another stage's pending confirmation (Bay Fern), printed four
 * lines as one (Larch), linked by paths a copy cannot open (Cedar Span), and worded a stage's own name as a send
 * (North Pier). The briefs and labels are the client's own, read from production.
 */
const stage = (id: string, label: string, renderer: StageDefinition['renderer'] = 'prose', approval?: string) =>
  ({
    id, label, short_label: label, required: true, renderer, group: 'drafting', entry_guidance: '', expected_artifacts: [{ kind: 'output' }], recommended_modes: [], skip_reasons: [], transitions: {},
    exit_criteria: [
      { id: `${id}.written`, label: `${label} is written`, check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true },
      ...(approval ? [{ id: `${id}.approved`, label: approval, check: 'manual', authority: 'reserved', blocking: true }] : []),
    ],
  }) as unknown as StageDefinition;
const template = (...stages: StageDefinition[]) => ({ key: 'custom_t', version: 1, name: 'T', stages }) as unknown as WorkflowTemplate;
const v = (id: string, n: number, content: string) => ({ id, version_number: n, content, source_operation: 'agent_revise', created_at: '2026-12-06T13:40:00Z', model: 'm', change_summary: null }) as unknown as ArtifactVersion;
const at = (...versions: ArtifactVersion[]) => ({ artifact: null, versions });
function bundle(t: WorkflowTemplate, project: Partial<Project>, stages: ExportBundle['stages'], origin?: string): ExportBundle {
  return {
    project: { id: 'p1', user_id: 'u', title: 'T', output_format: '', audience: 'General', mode: 'architect', routine_decisions: 'ask', manual_checks: {}, manual_check_versions: {}, facts: [], sources: [], ...project } as unknown as Project,
    template: t, state: initialState(t), events: [], stages, evaluations: {}, ...(origin ? { origin } : {}),
  };
}
const FINDINGS = JSON.stringify({ kind: 'stage_items', items: [{ id: 'i1', finding: 'Batch 1 holds 24 boxes and batch 2 holds 24: 48 in all, matching the inventory.', why_it_matters: 'The crew checks counts on arrival.', suggested_change: 'None.', status: 'accepted' }] });

describe('a check the brief names is a record in the handoff and Word (L-446)', () => {
  const MAPLE = { objective: "Plan an internal handoff for moving 48 labeled boxes in two batches of 24 for Maple Reading Room (a fictional library-move QA exercise).", constraints: "Maple Reading Room is a fictional library-move QA exercise covering 48 labeled boxes moved in two batches of 24. Use exactly these four separately actionable workflow stages in this order and show them in the outline: Inventory, Batch plan, Reconciliation, Crew handoff. Inventory records 48 boxes; Batch plan assigns two batches of 24; Reconciliation verifies both batch counts sum to 48; Crew handoff gives the receiving librarian the batch list and discrepancy procedure. Keep those exact stage names and order when I make it a project. No external research or messages. All details needed for the plan are here.", output_format: "Internal handoff plan with an outline showing the four stages in order (Inventory, Batch plan, Reconciliation, Crew handoff), plus a batch list and discrepancy procedure for the receiving librarian" };
  const maple = template(stage('inventory', 'Inventory'), stage('batch_plan', 'Batch plan'), stage('reconciliation', 'Reconciliation', 'review'), stage('crew_handoff', 'Crew handoff', 'prose', 'I approve this handoff plan for the receiving librarian'));

  it('Maple library move: Reconciliation is in the set, in workflow order', () => {
    expect(recordStages(maple, MAPLE)?.map((s) => s.id)).toEqual(['inventory', 'batch_plan', 'reconciliation', 'crew_handoff']);
  });

  it('its decided findings print as a table under its own heading, in the handoff and in Word', () => {
    const md = toManuscriptMarkdown(bundle(maple, MAPLE, {
      inventory: at(v('i1', 1, '48 labeled boxes.')),
      batch_plan: at(v('b1', 1, 'Batch 1: boxes 1–24. Batch 2: boxes 25–48.')),
      reconciliation: at(v('r3', 3, FINDINGS)),
      crew_handoff: at(v('c2', 2, 'Receive two batches of 24.')),
    }));
    expect(md).toContain('## Reconciliation');
    expect(md).toContain('48 in all, matching the inventory.');
    expect(md).not.toContain('stage_items');
    expect(markdownToBlocks(md).filter((b) => b.kind === 'h1').map((b) => 'text' in b && b.text)).toEqual(['Inventory', 'Batch plan', 'Reconciliation', 'Crew handoff']);
  });

  it('Cedar Span: Check dates joins Objective, Step dates and Schedule', () => {
    const CEDAR = { objective: "Build an internal installation schedule for Cedar Span (fictional retest) that sequences delivery, inspection, installation start, installation finish and sign-off on business days only, ending in a crew handoff.", output_format: "Crew handoff installation schedule with five dates (delivery, inspection, installation start, installation finish, sign-off), built through the stages Objective, Step dates, Check dates, Schedule, and marked pending human approval" };
    const cedar = template(stage('objective', 'Objective'), stage('step_dates', 'Step dates'), stage('check_dates', 'Check dates', 'review'), stage('schedule', 'Schedule'));
    expect(recordStages(cedar, CEDAR)?.map((s) => s.id)).toEqual(['objective', 'step_dates', 'check_dates', 'schedule']);
  });

  it('a check never makes a set by itself: one draft and its review stay one document', () => {
    const t = template(stage('draft', 'Draft memo'), stage('memo_review', 'Memo review', 'review'));
    expect(recordStages(t, { objective: 'Write the Draft memo, then a Memo review of it.' })).toBeNull();
  });
});

describe('what still waits on other stages is said under the status (L-448)', () => {
  const BAY = { objective: "Create an internal-only sign inventory record for Bay Fern Studio (fictional), ending in a short final record with the counts and arithmetic.", constraints: "Internal-only sign inventory record for Bay Fern Studio (fictional), made in three stages: Count, Reconciliation, Final draft review. Counts as given: eight signs received, seven installed, one stored spare, none missing (7 + 1 = 8; 8 − 7 − 1 = 0). The final record is short and shows the counts and the arithmetic. Require the project owner to approve the exact final draft version before the project is complete. Approval is an internal content review and only records that the counts and wording are correct. Project owner approves the exact final draft version, confirming the counts and wording are correct. This is an internal content review only, with no sending or publication. There is no recipient, distribution step, permission to send, or publication. Do not contact anyone or use external sources.", output_format: "Short internal inventory record stating the counts (8 received, 7 installed, 1 stored spare, 0 missing) and the arithmetic; section names and order are the writer's choice" };
  const bay = template(
    stage('count', 'Count', 'prose', 'I confirm these counts match what I supplied.'),
    stage('reconciliation', 'Reconciliation', 'prose', 'I confirm the reconciliation arithmetic is correct.'),
    stage('final_draft_review', 'Final draft review', 'prose', 'I approve this exact final draft version as correct in its counts and wording.')
  );

  it('Bay Fern: Final draft review v2 approved, Count v3 waiting: the handoff names Count v3 and its confirmation', () => {
    const b = bundle(bay, { ...BAY, manual_checks: { 'final_draft_review.approved': true, 'reconciliation.approved': true }, manual_check_versions: { 'final_draft_review.approved': 'f2', 'reconciliation.approved': 'r1' } }, {
      count: at(v('c1', 1, 'Eight signs received.'), v('c3', 3, 'Eight signs received; seven installed; one stored spare.')),
      reconciliation: at(v('r1', 1, '7 + 1 = 8; 8 − 7 − 1 = 0.')),
      final_draft_review: at(v('f1', 1, 'Draft.'), v('f2', 2, 'Received 8, installed 7, spare 1, missing 0.')),
    });
    expect(recordStages(bay, BAY)).toBeNull();
    // Said beside the handoff, never in it (L-492; revises L-448).
    const said = awaitingElsewhere(b);
    expect(said).toContain('Still awaiting on other stages: Count v3');
    expect(said).toContain('I confirm these counts match what I supplied.');
    // Reconciliation's confirmation is on its current version: nothing waits there.
    expect(said).not.toMatch(/Reconciliation/);
    expect(toManuscriptMarkdown(b)).not.toContain('Still awaiting');
  });

  it('nothing waiting elsewhere: no line', () => {
    expect(pendingElsewhereLine([], new Set(['Final draft review']))).toBe('');
    expect(pendingElsewhereLine([{ stage: 'Count', approval: 'I confirm', approver: '', given_on: 0, current: 0 }], new Set())).toBe('');
  });

  it('a decline is said as one', () => {
    expect(pendingElsewhereLine([{ stage: 'Count', approval: 'I confirm', approver: '', given_on: 0, current: 3, declined_on: 3, declined_by: 'Room lead' }], new Set())).toBe('**Still awaiting on other stages:** Count v3 declined by Room lead.');
  });
});

describe('version links are full addresses in copies and files (L-449)', () => {
  it('with the app address, the record table links the saved version in full', () => {
    const CEDAR = { objective: "Build an internal installation schedule for Cedar Span (fictional retest) that sequences delivery, inspection, installation start, installation finish and sign-off on business days only, ending in a crew handoff.", output_format: "Crew handoff installation schedule with five dates (delivery, inspection, installation start, installation finish, sign-off), built through the stages Objective, Step dates, Check dates, Schedule, and marked pending human approval" };
    const cedar = template(stage('objective', 'Objective'), stage('step_dates', 'Step dates'), stage('check_dates', 'Check dates', 'review'), stage('schedule', 'Schedule'));
    const stages = { objective: at(v('o1', 1, 'Weekdays only.')), step_dates: at(v('s2', 2, 'Delivery Thursday, December 10, 2026.')), check_dates: at(v('k3', 3, FINDINGS)), schedule: at(v('h1', 1, 'Sign-off Wednesday, December 16, 2026.')) };
    const md = toManuscriptMarkdown(bundle(cedar, CEDAR, stages, 'https://www.promptmasterv1.com'));
    expect(md).toContain('[v3](https://www.promptmasterv1.com/projects/p1?stage=check_dates&v=3)');
    expect(toManuscriptMarkdown(bundle(cedar, CEDAR, stages))).toContain('[v3](/projects/p1?stage=check_dates&v=3)');
  });

  it('an address that is not http(s) is never put in front', () => {
    expect(versionHref('p', 's', 2, 'javascript:')).toBe('/projects/p?stage=s&v=2');
    expect(versionHref('p', 's', 2, 'https://app.test/')).toBe('https://app.test/projects/p?stage=s&v=2');
  });
});

describe('a line on its own line stays on its own line on screen (L-447)', () => {
  it('each newline in a paragraph becomes a break; code is another node and keeps its own', () => {
    const tree = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Job LW-24 needs 16 clamps.\nOn hand: 14.\nShortfall: 2.' }] }, { type: 'code', value: 'a\nb' }] };
    remarkLineBreaks()(tree);
    expect(tree.children[0].children!.map((n) => n.type)).toEqual(['text', 'break', 'text', 'break', 'text']);
    expect(tree.children[1]).toEqual({ type: 'code', value: 'a\nb' });
  });
});

describe('approval, permission to send and another party\'s approval are three things (L-450)', () => {
  const NORTH = ["Create a print production handoff for North Pier Press (fictional) job NP-17 in three stages: Job recap, Proof authorization, Release handoff.", "Job NP-17 is 80 copies; the proof PDF is ready. Use exactly three stages: Job recap, Proof authorization, Release handoff. Release requires explicit written approval from the customer for proof R2. Release of NP-17 requires explicit written customer approval of proof R2. We have no customer approval for R2, no evidence that R1 approval applies, and no delegated authority to waive the requirement. The final handoff must clearly say HOLD until R2 is approved, carry the job data, and say who can clear the hold. Do not invent approvals, schedule production, send anything, or use external sources."].join('\n');
  const RECAP = "I confirm this recap matches the job data I supplied for NP-17.";
  const PROOF = "I approve the proof authorization.";
  const RELEASE = "I approve this release handoff for NP-17 as it stands, marked HOLD until the customer approves proof R2 in writing.";

  it('North Pier: the stage\'s own name is not a send, nor is the customer\'s approval', () => {
    expect(isOutgoing(PROOF, 'Proof authorization')).toBe(false);
    expect(isOutgoing(RELEASE, 'Release handoff')).toBe(false);
    expect(isOutgoing(RECAP, 'Job recap')).toBe(false);
    expect(outsideParty(RELEASE)).toBe('the customer');
    expect(outsideParty(PROOF)).toBeNull();
  });

  it('a brief that says nothing is sent words no approval as a send', () => {
    expect(briefSendsNothing(NORTH)).toBe(true);
    expect(briefSendsNothing("Internal-only sign inventory record for Bay Fern Studio (fictional), made in three stages: Count, Reconciliation, Final draft review. Counts as given: eight signs received, seven installed, one stored spare, none missing (7 + 1 = 8; 8 − 7 − 1 = 0). The final record is short and shows the counts and the arithmetic. Require the project owner to approve the exact final draft version before the project is complete. Approval is an internal content review and only records that the counts and wording are correct. Project owner approves the exact final draft version, confirming the counts and wording are correct. This is an internal content review only, with no sending or publication. There is no recipient, distribution step, permission to send, or publication. Do not contact anyone or use external sources.")).toBe(true);
    expect(briefSendsNothing('Send the memo to the board on Friday.')).toBe(false);
    expect(approvalWording('I approve this commitment to send to Bayview Grocers', 'Commitment', NORTH)).toEqual({ sends: false, party: null });
    expect(approvalWording('I approve this commitment to send to Bayview Grocers', 'Commitment', '')).toEqual({ sends: true, party: null });
  });

  // 6 Dec hand pass: the rebuilt workflow worded it in the passive, and the card said nothing of the customer.
  const PASSIVE = 'I approve this release handoff as it stands, marked HOLD until proof R2 is approved';
  it('a passive label takes its party from the brief sentence about the same thing', () => {
    expect(outsideParty(PASSIVE)).toBeNull();
    expect(outsideParty(PASSIVE, NORTH)).toBe('the customer');
    expect(approvalWording(PASSIVE, 'Release handoff', NORTH)).toEqual({ sends: false, party: 'the customer' });
    // Only a sentence about the same thing, and only one party.
    expect(outsideParty(PASSIVE, 'The lender must approve the loan. The proof PDF is ready.')).toBeNull();
    expect(outsideParty(PASSIVE, 'Proof R2 needs the client\'s sign-off and the regulator\'s approval.')).toBeNull();
    expect(outsideParty('I approve this plan, to be used once the budget is approved', 'The budget needs approval from the funder.')).toBe('the funder');
    expect(outsideParty('I approve this plan as it stands', NORTH)).toBeNull();
  });

  it('the record line names the customer\'s approval as not recorded, and never a permission to send', () => {
    const release = stage('release_handoff', 'Release handoff', 'prose', RELEASE);
    const line = recordStatus(release, [v('h2', 2, 'HOLD until R2 is approved.')], { objective: "Create a print production handoff for North Pier Press (fictional) job NP-17 in three stages: Job recap, Proof authorization, Release handoff.", constraints: "Job NP-17 is 80 copies; the proof PDF is ready. Use exactly three stages: Job recap, Proof authorization, Release handoff. Release requires explicit written approval from the customer for proof R2. Release of NP-17 requires explicit written customer approval of proof R2. We have no customer approval for R2, no evidence that R1 approval applies, and no delegated authority to waive the requirement. The final handoff must clearly say HOLD until R2 is approved, carry the job data, and say who can clear the hold. Do not invent approvals, schedule production, send anything, or use external sources.", manual_checks: {}, manual_check_versions: {} }).line;
    expect(line).toContain("the customer's approval not recorded here");
    expect(line).not.toContain('send');
  });
});
