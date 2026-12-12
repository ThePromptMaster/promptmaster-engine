import { describe, expect, it } from 'vitest';
import { templateFromDesign } from './custom';
import { oneStageFor, requiresApproval } from './request-size';
import { approvalsFromText, designFromStages, keepsStatedStages, missingStatedStage, shortLabel, statedStages } from './stated-stages';
import { validateTemplate } from './validate';

// The client's own constraint texts, 1–2 Dec (projects 7c28fb45, 8c706385, b415c91b, 05b04cb6, 15fc1763).
const CEDAR = 'Use four stages in order: Objective, Step dates, Check dates, Schedule. The crate arrives Monday, March 1, 2027.';
const BIRCH_ONE = 'Exactly two sentences. Use exactly one clickable stage called Final handoff. Hard requirement: The handoff must state that Gallery B remains closed. Require my explicit human approval on the exact final version.';
const BIRCH_TWO = 'Fictional Birch Room exhibit. Use exactly two separate clickable stages in this order: Clearance facts, then Final handoff. Final handoff requires explicit human approval of the exact saved version.';
const MAPLE = 'Use exactly four separately saved project stages in this order, with these exact titles: Room facts, Setup plan, Readiness check, Final handoff. Insert Readiness check after Setup plan and before Final handoff.';
const OAK = 'Use exactly three separate clickable stages, in order: Inventory, Draft labels, Final handoff. Inventory records object IDs.';

describe('statedStages (L-400)', () => {
  it.each([
    [CEDAR, ['Objective', 'Step dates', 'Check dates', 'Schedule']],
    [BIRCH_ONE, ['Final handoff']],
    [BIRCH_TWO, ['Clearance facts', 'Final handoff']],
    [MAPLE, ['Room facts', 'Setup plan', 'Readiness check', 'Final handoff']],
    [OAK, ['Inventory', 'Draft labels', 'Final handoff']],
    ['Stages discussed: Objective › Step dates › Schedule\nApprovals wanted: x', ['Objective', 'Step dates', 'Schedule']],
    // L-524, the client's Silver Alder (11 Dec): a count, then the names after a comma.
    ['Silver Alder recruiting. Use two stages, Screening Guide then Outreach Draft. Keep everything internal.', ['Screening Guide', 'Outreach Draft']],
    ['Use three stages, Facts then Plan then Review.', ['Facts', 'Plan', 'Review']],
  ])('reads %s', (text, stages) => {
    expect(statedStages(text)).toEqual(stages);
  });

  it('reads no stages where none are set out, or where the count disagrees', () => {
    expect(statedStages('Write a memo with two sections: background and recommendation.')).toEqual([]);
    expect(statedStages('Use three stages: Facts, Plan.')).toEqual([]);
    expect(statedStages('Use two stages, Facts then Plan then Review.')).toEqual([]);
    expect(statedStages('Use two stages, which keeps the project short.')).toEqual([]);
    expect(statedStages('The project has three stages: drafting the outline, then writing the full chapters for every reader of the book in detail, and editing.')).toEqual([]);
  });
});

describe('a request that names its stages is never the one-stage workflow (L-400)', () => {
  it('Cedar Span sized concise still gets its four stages', () => {
    expect(oneStageFor({ depth: 'concise' }, CEDAR)).toBe(false);
    expect(oneStageFor({ depth: 'concise' }, 'Write a two-line note to the team.')).toBe(true);
  });

  it('an explicit human approval, and an approvals line, are approvals required', () => {
    expect(requiresApproval('Require my explicit human approval on the exact final version.')).toBe(true);
    expect(requiresApproval('Deliverables: a note\nApprovals wanted: the final handoff')).toBe(true);
  });
});

describe('the workflow built from the stages (L-400)', () => {
  it('keeps one or two stages, each approval blocking and the user’s, on the stage it names', () => {
    const stages = statedStages(BIRCH_TWO);
    const approvals = approvalsFromText(BIRCH_TWO, stages);
    const template = templateFromDesign(designFromStages(stages, approvals, 'Birch Room note'), 'abc');
    expect(validateTemplate(template)).toEqual([]);
    expect(template.stages.map((s) => s.label)).toEqual(['Clearance facts', 'Final handoff']);
    const approval = template.stages[1].exit_criteria.find((c) => c.check === 'manual');
    expect(approval).toMatchObject({ blocking: true, authority: 'reserved', label: 'I approve the final handoff as final.' });
    expect(template.stages[0].exit_criteria.some((c) => c.check === 'manual')).toBe(false);
    expect(keepsStatedStages(template, stages, approvals)).toBe(true);

    const one = templateFromDesign(designFromStages(['Final handoff'], ['Require my explicit human approval'], 'x'), 'one');
    expect(validateTemplate(one)).toEqual([]);
    expect(one.stages).toHaveLength(1);
    expect(keepsStatedStages(one, ['Final handoff'], ['Require my explicit human approval'])).toBe(true);
  });

  it('a design that renamed, reordered or dropped an approval does not keep them', () => {
    const t = templateFromDesign(designFromStages(['Objective', 'Schedule'], [], 'x'), 'r');
    expect(keepsStatedStages(t, ['Schedule', 'Objective'])).toBe(false);
    expect(keepsStatedStages(t, ['Objective', 'Schedule'], ['Approval of the Schedule'])).toBe(false);
  });
});

describe('missingStatedStage (L-401, Maple Room)', () => {
  const template = { stages: [{ id: 'room_facts', label: 'Room facts' }, { id: 'setup_plan', label: 'Setup plan' }, { id: 'final_handoff', label: 'Final handoff' }] };
  it('finds the one stage a later requirement lists, after the stage before it in the list', () => {
    expect(missingStatedStage(MAPLE, template as never)).toEqual({ title: 'Readiness check', after: 'setup_plan' });
  });
  it('adds nothing for a list that renames stages', () => {
    expect(missingStatedStage('Use three stages: Facts, Plan, Handoff.', template as never)).toBeNull();
  });
});

describe('the outline gives stages with what each does (3 Dec production pass)', () => {
  it('takes the name before the colon', async () => {
    const { outlineStageLabels } = await import('./stated-stages');
    const outline = [
      'Clearance facts: record the rule that Gallery B remains closed until written Facilities clearance is recorded, and that ',
      'Final handoff: write a two-sentence internal note stating that rule',
    ];
    expect(outlineStageLabels(outline)).toEqual(['Clearance facts', 'Final handoff']);
    expect(statedStages(`Stages discussed: ${outline.join(' › ')}`)).toEqual(['Clearance facts', 'Final handoff']);
    expect(outlineStageLabels(['Objective — what success looks like', 'Schedule'])).toEqual(['Objective', 'Schedule']);
    expect(outlineStageLabels(['A very long description of a stage that is no name at all and runs on'])).toEqual([]);
  });
});

describe('"Stages: A, B, C." on a line of its own is a list of stages (8 Dec hand pass)', () => {
  // The request was sized a one-stage Quick answer; the backend reads the same (`request_size._HEADED`).
  const STAGES_LINE = [
    'Settle test (8 Dec): edit my flash fiction draft below into a finished piece of about 250 words for a literary magazine.',
    '',
    'Stages: My draft (kept exactly as I wrote it), Continuity check, Critique, Revision, Final review.',
    '',
    "Rules: never state the story's theme outright. Ask me before cutting any sentence of mine.",
  ].join('\n');

  it('reads it, in a bullet and with "(in order)" too', () => {
    expect(statedStages(STAGES_LINE)).toEqual(['My draft', 'Continuity check', 'Critique', 'Revision', 'Final review']);
    expect(statedStages('Workflow stages (in order): Facts, Plan, Handoff')).toEqual(['Facts', 'Plan', 'Handoff']);
    expect(statedStages('- Stages: Brief › Draft › Review\n- Approvals wanted: Review, by me')).toEqual(['Brief', 'Draft', 'Review']);
  });

  it('reads nothing when what follows is no list of names', () => {
    expect(statedStages('Stages: one.')).toEqual([]);
    expect(statedStages('Stages: we will work out the stages together once the draft is in, so do not fix them now.')).toEqual([]);
    expect(statedStages('Stages of grief: denial, anger and acceptance run under the story.')).toEqual([]);
  });
});

describe('a rail name is cut at a word (12 Dec: "Reviewer changes to acce")', () => {
  it('never ends mid-word', () => {
    expect(shortLabel('Reviewer changes to accept')).toBe('Reviewer changes to…');
    expect(shortLabel('Original reminder')).toBe('Original reminder');
    expect(shortLabel('Supercalifragilisticexpialidocious')).toBe('Supercalifragilisti…');
  });
});
