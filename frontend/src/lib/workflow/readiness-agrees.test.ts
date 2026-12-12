import { describe, expect, it } from 'vitest';

import { awaitingElsewhere, objectiveCheckNote, readyWords, recordStatuses, sourceLine, toManuscriptMarkdown } from '@/lib/export/project-export';
import { withRecordedDecision } from './decision-status';
import { recordReady, upstreamAwaiting, upstreamWords } from './record-status';
import { stageStatusSummary } from './stage-status';
import type { WorkflowTemplate } from './types';

const stage = (id: string, label: string) => ({
  id, label, short_label: label, required: true, renderer: 'prose', expected_artifacts: [],
  transitions: { default_next: null, allow_skip: false, allow_return_to: [] },
  exit_criteria: [{ id: `${id}.approved`, label: `I approve the ${label.toLowerCase()}`, check: 'manual', authority: 'reserved', blocking: true }],
});
const v = (id: string, n: number, content = `${id} text`) => ({ id, version_number: n, content, source_operation: 'agent_revise', created_at: '2026-12-06T16:30:00Z' });

/**
 * A client's Maple fixture (f633d46b), as it stands: Inventory v2 approved, Receiving procedure approved on v2 and now
 * at v6 (edited by hand on 8 Dec), Final handoff approved on v6. The record set's table said Final handoff "Ready".
 */
const maple = { key: 'custom_maple', stages: [stage('inventory', 'Inventory'), stage('receiving_procedure', 'Receiving procedure'), stage('final_handoff', 'Final handoff')] } as unknown as WorkflowTemplate;
const mapleStages = {
  inventory: { artifact: null, versions: [v('236aa8a2', 1), v('f7932b35', 2)] },
  receiving_procedure: { artifact: null, versions: [v('0d64ff04', 1), v('a5367010', 2), v('7a297d2a', 3), v('1028ead0', 4), v('38057fd3', 5), v('3075a087', 6)] },
  final_handoff: { artifact: null, versions: [v('3183470e', 1), v('53ba017d', 2), v('b32d8fdb', 3), v('a05b54b3', 4), v('92c1d2da', 5), v('852d14a7', 6)] },
};
const mapleProject = {
  id: 'p', user_id: 'u', title: 'Maple', objective: 'A receiving handoff', facts: [], sources: [],
  manual_checks: { 'inventory.approved': true, 'receiving_procedure.approved': true, 'final_handoff.approved': true },
  manual_check_versions: { 'inventory.approved': 'f7932b35', 'receiving_procedure.approved': 'a5367010', 'final_handoff.approved': '852d14a7' },
};

describe('Ready means every record it rests on is approved (L-490, Maple)', () => {
  it('names the earlier record still awaiting approval', () => {
    expect(upstreamWords(upstreamAwaiting(maple, 'final_handoff', mapleStages, mapleProject))).toEqual(['Receiving procedure v6']);
    expect(upstreamAwaiting(maple, 'receiving_procedure', mapleStages, mapleProject)).toEqual([]);
  });
  it('the table and the status line say Not yet, with what holds it', () => {
    const st = recordStatuses({ project: mapleProject, template: maple, stages: mapleStages } as never);
    expect(recordReady(st.final_handoff)).toBe(false);
    expect(readyWords(st.final_handoff)).toBe('Not yet: Receiving procedure v6 awaiting approval');
    expect(st.final_handoff.line).toBe('v6 current · approved · Receiving procedure v6 still awaiting approval');
    expect(readyWords(st.inventory)).toBe('Ready');
  });
  it('a skipped stage, an optional approval, or one re-given on the current version holds nothing', () => {
    expect(upstreamAwaiting(maple, 'final_handoff', mapleStages, mapleProject, new Set(['receiving_procedure']))).toEqual([]);
    const optional = { ...maple, stages: maple.stages.map((s) => ({ ...s, exit_criteria: s.exit_criteria.map((c) => ({ ...c, blocking: false })) })) } as unknown as WorkflowTemplate;
    expect(upstreamAwaiting(optional, 'final_handoff', mapleStages, mapleProject)).toEqual([]);
    const reapproved = { ...mapleProject, manual_check_versions: { ...mapleProject.manual_check_versions, 'receiving_procedure.approved': '3075a087' } };
    expect(upstreamAwaiting(maple, 'final_handoff', mapleStages, reapproved)).toEqual([]);
  });
  it('the stage status line says it beside the approval', () => {
    const line = stageStatusSummary({
      stage: maple.stages[2], versions: mapleStages.final_handoff.versions, checkedVersionIds: new Set(['852d14a7']), events: [],
      manualChecks: mapleProject.manual_checks, manualCheckVersions: mapleProject.manual_check_versions, actionable: [],
      upstream: ['Receiving procedure v6'],
    });
    expect(line?.upstream).toEqual(['Receiving procedure v6']);
  });
});

/**
 * A client's Cedar Span (5fabda1b, ae1764a1): the Objective's line about the Schedule's release, and its quoted
 * description of how the finished schedule is marked, read "Approved on v1" once the Objective was approved (L-491).
 */
const cedar = { key: 'custom_cedar', stages: [stage('objective', 'Objective'), stage('step_dates', 'Step dates'), stage('check_dates', 'Check dates'), stage('schedule', 'Schedule')] } as unknown as WorkflowTemplate;
const OBJ_5FAB = '1. Delivery is Monday, December 14, 2026.\n5. The crew handoff is marked: **Schedule release — Approval pending.**';
const OBJ_AE17 = '- **Approval status is stated.** Whether the finished schedule is approved is shown as "Approval pending." until that decision is made.';
const SCHEDULE = '| Step | Date |\n|---|---|\n| Delivery | Dec 14 |\n\n**Schedule release — Approval pending.**';

describe("a bare 'Approval pending.' about another record is left alone (L-491, Cedar Span)", () => {
  const approved = (id: string, vid: string) => ({ manual_checks: { [`${id}.approved`]: true }, manual_check_versions: { [`${id}.approved`]: vid } });
  it("the Objective's lines about the Schedule stay as written", () => {
    for (const text of [OBJ_5FAB, OBJ_AE17]) {
      const out = withRecordedDecision(text, { stage: cedar.stages[0], versions: [v('o1', 1, text)], shown: { id: 'o1', content: text }, project: approved('objective', 'o1'), template: cedar });
      expect(out).toBe(text);
    }
  });
  it("the Schedule's own line reads the approval on record", () => {
    const out = withRecordedDecision(SCHEDULE, { stage: cedar.stages[3], versions: [v('s4', 4, SCHEDULE)], shown: { id: 's4', content: SCHEDULE }, project: approved('schedule', 's4'), template: cedar });
    expect(out).toContain('**Schedule release — Approved on v4.**');
  });
  it('without the workflow, as before', () => {
    const out = withRecordedDecision(OBJ_5FAB, { stage: cedar.stages[0], versions: [v('o1', 1, OBJ_5FAB)], shown: { id: 'o1', content: OBJ_5FAB }, project: approved('objective', 'o1') });
    expect(out).toContain('Approved on v1');
  });
});

/**
 * A client's Ticket Stamp (9cdb72e7): Fact-check v5 read Brief v1 and Draft manuscript v4, and quoted the draft; the
 * handoff and print never said which draft (L-493). Birch Hall's one-line Output read only the setup and a review.
 */
describe('the delivered version names the records it was made from (L-493)', () => {
  const prose = (id: string, label: string, renderer = 'prose') => ({ ...stage(id, label), renderer, exit_criteria: [] });
  // The fact-check is the deliverable and asks for its approval, as a designed workflow's last stage does.
  const approved = { id: 'fact_check.approved', label: 'I approve the fact-check', check: 'manual', authority: 'reserved', blocking: true };
  const ticket = { key: 'custom_ticket', stages: [prose('brief', 'Brief'), prose('draft_manuscript', 'Draft manuscript'), { ...prose('fact_check', 'Fact-check'), exit_criteria: [approved] }] } as unknown as WorkflowTemplate;
  const stages = {
    brief: { artifact: null, versions: [v('b1', 1)] },
    draft_manuscript: { artifact: null, versions: [v('d1', 1), v('d2', 2), v('d3', 3), v('d4', 4)] },
    fact_check: { artifact: null, versions: [v('f4', 4), v('f5', 5, 'The stamp code TS-0412 appears in the draft.')] },
  };
  const reads = { f5: [{ stage: 'brief', number: 1 }, { stage: 'draft_manuscript', number: 4 }] };
  it('Source: Draft manuscript v4, and the toManuscriptMarkdown handoff carries it', () => {
    expect(sourceLine({ template: ticket, stages, reads } as never, 'fact_check', 'f5')).toBe('Source: Draft manuscript v4');
    const md = toManuscriptMarkdown({ project: { id: 'p', title: 'Ticket Stamp', facts: [], sources: [], manual_checks: {}, manual_check_versions: {} }, template: ticket, state: { stages: {} }, events: [], stages, evaluations: {}, reads } as never);
    // The record read, a link to that exact version (L-520).
    expect(md).toContain('_Source: [Draft manuscript v4](/projects/p?stage=draft_manuscript&v=4)_');
  });
  it('says when the record has moved on since', () => {
    const later = { ...stages, draft_manuscript: { artifact: null, versions: [...stages.draft_manuscript.versions, v('d5', 5)] } };
    expect(sourceLine({ template: ticket, stages: later, reads } as never, 'fact_check', 'f5')).toBe('Source: Draft manuscript v4 (now v5)');
  });
  it('a deliverable with no status line carries no source line: Birch Hall\'s Output read the plan, and stays one line', () => {
    const prose = (id: string, label: string) => ({ ...stage(id, label), renderer: 'prose', exit_criteria: [] });
    // Single output as it is: every stage prose but the last, and the Output asks for no approval.
    const birch = { key: 'single_output', stages: [prose('input', 'Objective and setup'), prose('review', 'Review the plan'), prose('output', 'Output and evaluation'), { ...prose('realign', 'Realignment'), required: false }, { ...prose('summary', 'Final review'), renderer: 'review' }] } as unknown as WorkflowTemplate;
    const stages = { input: { artifact: null, versions: [v('i1', 1)] }, review: { artifact: null, versions: [v('r1', 1)] }, output: { artifact: null, versions: [v('o1', 1, 'Birch Hall has 8 spare badges.')] } };
    const reads = { o1: [{ stage: 'input', number: 1 }, { stage: 'review', number: 1 }] };
    const md = toManuscriptMarkdown({ project: { id: 'p', title: 'Birch Hall', facts: [], sources: [], manual_checks: {}, manual_check_versions: {} }, template: birch, state: { stages: {} }, events: [], stages, evaluations: {}, reads } as never);
    expect(md).toBe('# Birch Hall\n\nBirch Hall has 8 spare badges.\n');
  });

  it('the setup and a review are not sources; unknown reads say nothing', () => {
    const birch = { key: 'single_output', stages: [prose('input', 'Objective and setup'), prose('review', 'Review the plan', 'review'), prose('output', 'Output')] } as unknown as WorkflowTemplate;
    expect(sourceLine({ template: birch, stages: {}, reads: { o1: [{ stage: 'input', number: 1 }, { stage: 'review', number: 1 }] } } as never, 'output', 'o1')).toBe('');
    expect(sourceLine({ template: ticket, stages, reads: {} } as never, 'fact_check', 'f5')).toBe('');
  });
});

/** A client's Birch Hall (dba6f5e8, 8 Dec): every export of the exactly-one-line note printed the awaiting line above it (L-492). */
describe('what still waits elsewhere is said beside the document, never in it (L-492)', () => {
  const single = {
    key: 'single', stages: [
      { ...stage('output', 'Output'), exit_criteria: [] },
      { ...stage('summary', 'Final review'), renderer: 'review', exit_criteria: [{ id: 'summary.accepted', label: 'I accept this output as finished', check: 'manual', authority: 'reserved' }] },
    ],
  } as unknown as WorkflowTemplate;
  const stages = { output: { artifact: null, versions: [v('o1', 1, 'Birch Hall has 8 spare badges.')] }, summary: { artifact: null, versions: [v('s1', 1)] } };
  const bundle = { project: { id: 'p', title: 'Birch Hall', facts: [], sources: [], manual_checks: {}, manual_check_versions: {} }, template: single, state: { stages: {} }, events: [], stages, evaluations: {} };
  it('the document is the line alone', () => {
    expect(toManuscriptMarkdown(bundle as never)).toBe('# Birch Hall\n\nBirch Hall has 8 spare badges.\n');
  });
  it('an optional approval is never listed; a required one is, beside the document', () => {
    expect(awaitingElsewhere(bundle as never)).toBe('');
    const required = { ...single, stages: single.stages.map((s) => ({ ...s, exit_criteria: s.exit_criteria.map((c) => ({ ...c, blocking: true })) })) } as unknown as WorkflowTemplate;
    expect(awaitingElsewhere({ ...bundle, template: required } as never)).toBe('Still awaiting on other stages: Final review v1, your approval ("I accept this output as finished").');
    expect(toManuscriptMarkdown({ ...bundle, template: required } as never)).not.toContain('Still awaiting');
  });
  it('an objective judged on an earlier version is said', () => {
    const later = { ...stages, output: { artifact: null, versions: [...stages.output.versions, v('o2', 2, 'Birch Hall has 8 spare badges')] } };
    const events = [{ type: 'objective_assessed', created_at: '2026-12-08T16:50:48Z', payload: { outcome: 'met', basis: { version_id: 'o1', version_number: 1, stage_id: 'output', stage_label: 'Output' } } }];
    expect(objectiveCheckNote({ ...bundle, stages: later, events } as never)).toBe('Objective last checked on Output v1; v2 not checked yet.');
    const onThis = [{ type: 'objective_assessed', created_at: '2026-12-08T16:50:48Z', payload: { outcome: 'met', basis: { version_id: 'o1', version_number: 1, stage_id: 'output', stage_label: 'Output' } } }];
    expect(objectiveCheckNote({ ...bundle, events: onThis } as never)).toBe('');
  });
});
