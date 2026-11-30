import { describe, expect, it } from 'vitest';

import { leftoverMentions, supersededValues } from './fact-values';
import { linkedMaterial, suppliedMaterial } from './claim-support';
import { approverSources } from './approver-support';
import { buildInputsUsed } from '@/lib/folders/inputs-used';
import { choosesSeparateProject, linkedBrief, linkedFactStatement, recordsWorkElsewhere } from '@/lib/agent/linked-project';
import { describeNeed } from '@/lib/agent/needs';
import type { ReferenceMaterial } from './references';

const handoff: ReferenceMaterial = {
  referenceId: 'r1', projectId: 'p-handoff', title: 'Pine Bell shift handoff', objective: 'Hand the shift to Jo.', deliverable: 'Final handoff',
  text: '| Bay | Crates | Status |\n|---|---|---|\n| Bay 1 | 12 | Cleared |\n| Bay 2 | 9 | On hold |\n| Bay 3 | 3 | Cleared by Friday\'s written partial clearance (Bay 3 only) |',
  facts: ['The inspector issued a written partial clearance on Friday covering the 3 Bay 3 crates only.'],
  deleted: false, updatedAt: '2026-11-29T15:34:00Z', snapshotAt: '2026-11-29T19:00:00Z', version: 3, approval: 'approved',
};

describe('a replaced date\'s weekday is left behind only beside that date (L-370, Cedar Span)', () => {
  const s = supersededValues('Crate delivery: Monday, March 1, 2027.', 'Crate delivery: Thursday, March 4, 2027.');
  it('a run of working days, and another date\'s weekday, are not the old value', () => {
    const text = 'Working days are Monday to Friday, with no holidays.\n\nSaturday March 6 and Sunday March 7 are not working days, so the next working day after Friday March 5 is Monday March 8.\n\nDelivery: Thursday, March 4.';
    expect(leftoverMentions(text, s)).toEqual([]);
  });
  it('the old day with the old date still is', () => {
    const left = leftoverMentions('Crate delivery is Monday, March 1, 2027.', s);
    expect(left.map((l) => l.value.kind)).toContain('weekdays');
  });
});

describe('a linked project is supplied material for every check (L-367, Pine Bell)', () => {
  const project = { context: '', facts: [], approvals: [], inherited: null, objective: 'Next-shift checklist for Jo.', references: [handoff] } as never;
  it('claim support reads [R1] with its facts', () => {
    const supplied = suppliedMaterial(project);
    expect(supplied).toContain('LINKED PROJECTS');
    expect(supplied).toContain('[R1] Pine Bell shift handoff');
    expect(supplied).toContain('partial clearance on Friday');
  });
  it('a deleted reference is not read', () => {
    expect(linkedMaterial([{ ...handoff, deleted: true }])).toBe('');
  });
  it('the approver check counts what a linked project names', () => {
    expect(approverSources({ objective: '', constraints: '', audience: '', output_format: '', context: '', facts: [], references: [handoff] } as never).join('\n')).toContain('partial clearance');
  });
});

describe('What this used records the linked copy (L-368)', () => {
  it('[R1], the version copied and its approval', () => {
    const used = buildInputsUsed({ template: null, stage: { id: 'answer', label: 'Answer' }, model: 'm', facts: [], inherited: null, inFolder: false, context: '', references: [handoff] });
    expect(used.linked).toEqual([{ n: 1, project_id: 'p-handoff', title: 'Pine Bell shift handoff', deliverable: 'Final handoff', version: 3, approval: 'approved', taken: '2026-11-29T19:00:00Z' }]);
  });
});

describe('Go makes the separate project the user chose (L-369, Pine Bell)', () => {
  it('reads the choice, and not its refusal', () => {
    expect(choosesSeparateProject('Write the checklist as a separate page, and leave the approved handoff untouched')).toBe(true);
    expect(choosesSeparateProject('Use the new-project option you suggested.')).toBe(true);
    expect(choosesSeparateProject('Add it to the handoff, not as a separate page.')).toBe(false);
    expect(choosesSeparateProject('Approve it.')).toBe(false);
  });
  it('the brief names the deliverable, the source version and the requirement', () => {
    const brief = linkedBrief({
      project: { title: 'Pine Bell shift handoff', constraints: 'Internal only.' },
      question: 'The next-shift checklist for Jo still needs to be written, and adding it reopens the handoff you approved. How should it be added?',
      answer: 'Write the checklist as a separate page, and leave the approved handoff untouched',
      facts: [{ statement: 'Separate next-shift checklist for Jo giving the count, status and permitted action for each bay, kept internal.', kind: 'requirement', retired_at: null }],
      source: 'Final handoff v3',
    });
    expect(brief?.deliverable).toBe('next-shift checklist for Jo');
    expect(brief?.title).toBe('Pine Bell shift handoff — Next-shift checklist for Jo');
    expect(brief?.objective).toContain('[R1] (Pine Bell shift handoff, Final handoff v3)');
    expect(brief?.objective).toContain('count, status and permitted action');
  });
  it('a name the user gave is the title', () => {
    const brief = linkedBrief({ project: { title: 'Pine Bell', constraints: '' }, question: 'How should it be added?', answer: 'Create and save a separate internal project named Pine Bell — Next-shift checklist for Jo, with a saved checklist.', facts: [], source: 'Final handoff v3' });
    expect(brief?.title).toBe('Pine Bell — Next-shift checklist for Jo');
  });
  it('the fact it leaves names the project and reopens nothing', () => {
    const statement = linkedFactStatement({ projectId: 'p2', title: 'Pine Bell — Next-shift checklist for Jo', versionNumber: 1 }, 'next-shift checklist for Jo', 'Final handoff v3');
    expect(statement).toBe('Next-shift checklist for Jo: saved as its own project, "Pine Bell — Next-shift checklist for Jo" (v1), made from Final handoff v3 and linked to it as [R1]; Final handoff v3 is left as it is.');
    expect(recordsWorkElsewhere({ source_ref: { via: 'linked_project' } } as never)).toBe(true);
  });
});

describe('the stop says why a minor finding is the user\'s (L-370, Cedar Span)', () => {
  it('a finding that changes a supplied fact is said as such, not as major or unrated', () => {
    expect(describeNeed({ kind: 'triage_findings', stageId: 's', count: 1, changesFacts: 1 } as never, () => 'Cross-check').message).toBe('1 finding would change a fact or requirement you supplied, so it is yours to decide: accept, reject or defer it in the table below.');
    expect(describeNeed({ kind: 'triage_findings', stageId: 's', count: 2 } as never, () => 'Cross-check').message).toContain('major or unrated');
  });
});

describe('a separate section of this document is not a separate project (30 Nov production pass)', () => {
  it("Go's own placement options stay in the document; Sean's answers still make a project", async () => {
    const { choosesSeparateProject } = await import('@/lib/agent/linked-project');
    expect(choosesSeparateProject('Yes, add it as a separate checklist after the handoff')).toBe(false);
    expect(choosesSeparateProject('Yes, add it inside the handoff, right after the main table')).toBe(false);
    expect(choosesSeparateProject('Write the checklist as a separate page, and leave the approved handoff untouched.')).toBe(true);
    expect(choosesSeparateProject('Use the new-project option you suggested. Create and save a separate internal project named Pine Bell — Next-shift checklist for Jo. Link to the saved project from this project if possible.')).toBe(true);
    expect(choosesSeparateProject('Make it its own project, after the approval')).toBe(true);
  });
});

describe('one fact that names what it replaces (30 Nov production pass, Cedar Span rebuild)', () => {
  it('the new date is current, so a bare Monday beside another date passes; the old pairing still fails', async () => {
    const { supersededFactValues } = await import('./facts');
    const fact = { id: 'f1', statement: 'Confirmed Cedar Span update: crate delivery moves to Thursday, March 4, 2027, replacing Monday, March 1. All other schedule rules, the four-person crew and fixed $4,800 cost still apply.', kind: 'fact', retired_at: null, supersedes: null, created_at: '2026-11-30T21:05:00Z' } as never;
    const s = supersededFactValues([fact]);
    expect(s.map((v) => v.value)).toContain('monday');
    const rows = [
      '| 3 | Installation, day 2 | March 8, 2027 | Monday | 1 | Installation takes two working days. |',
      '| March 6–7 is a weekend, so the second working day is Monday | Reasoned |',
      'The Monday-to-Friday rule therefore moves installation day 2, validation and cutover each by two calendar days (Reasoned).',
    ].join('\n\n');
    expect(leftoverMentions(rows, s).filter((l) => l.value.kind === 'weekdays')).toEqual([]);
    expect(leftoverMentions('Crate delivery is Monday, March 1, 2027.', s).map((l) => l.value.kind)).toContain('weekdays');
  });
});
