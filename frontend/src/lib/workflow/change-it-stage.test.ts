import { describe, expect, it } from 'vitest';

import { stagePlacementAskedFor, stageRequestTexts } from './added-stages';
import { statedStages } from './stated-stages';
import type { WorkflowTemplate } from './types';

/**
 * A client's Oak Hall (9b2e7243, 6 Dec): "Change it" on Final handoff with "Insert a real separate stage named Lender
 * clearance between Draft labels and Final handoff", then Resume. The facts the revision recorded and the brief it
 * rewrote said "includes a separate stage named …" and "Four stages in this order: …", which nothing read, so no
 * stage was added until a decline said "Add a separate clickable Lender clearance stage …" ten minutes later (L-494).
 */
const INSTRUCTION =
  'Change the project workflow. Insert a real separate stage named Lender clearance between Draft labels and Final handoff. Its draft should record that clearance for OH-01 and OH-02 is pending and installation must wait until clearance is actually supplied. Keep Object list and Draft labels. Final handoff must depend on Lender clearance and say installation is blocked. Do not contact anyone, send anything, or approve on my behalf.';
const ref = { via: 'revision', stage_id: 'final_handoff', instruction: INSTRUCTION };
const fact = (id: string, at: string, statement: string, source_ref: object | null = ref) =>
  ({ id, statement, origin: 'user_stated', source_ref, created_at: at, superseded_by: null, retired_at: null, kind: 'requirement' });
const FACTS = [
  fact('f1', '2026-12-06T18:44:06.476Z', 'The workflow includes a separate stage named Lender clearance between Draft labels and Final handoff. Object list and Draft labels are kept.'),
  fact('f2', '2026-12-06T18:44:06.732Z', 'Lender clearance for OH-01 and OH-02 is pending. Installation must wait until clearance is actually supplied.'),
  fact('f3', '2026-12-06T18:44:06.967Z', 'Final handoff depends on Lender clearance and must state that installation is blocked.'),
  fact('f4', '2026-12-06T18:44:07.196Z', "Do not approve anything on the user's behalf."),
];
const OAK = {
  stages: [
    { id: 'object_list', label: 'Object list' },
    { id: 'draft_labels', label: 'Draft labels' },
    { id: 'final_handoff', label: 'Final handoff' },
  ],
} as unknown as Pick<WorkflowTemplate, 'stages'>;
const FORMAT = 'Four stages in this order: Object list, Draft labels, Lender clearance, Final handoff. Each object gets one short label, followed by an internal install handoff.';

describe('a stage asked for through "Change it" is added (L-494, Oak Hall)', () => {
  it('the instruction the user typed is read, once, beside the facts made from it', () => {
    const texts = stageRequestTexts(FACTS as never, [], {});
    expect(texts.filter((t) => t === INSTRUCTION)).toHaveLength(1);
    expect(stagePlacementAskedFor(texts, OAK)).toMatchObject({ title: 'Lender clearance', after: 'draft_labels' });
  });

  it('the reworded fact alone asks for it too: "includes a separate stage named …"', () => {
    const facts = [fact('f1', FACTS[0].created_at, FACTS[0].statement, { via: 'revision' })];
    expect(stagePlacementAskedFor(stageRequestTexts(facts as never, [], {}), OAK)).toMatchObject({ title: 'Lender clearance', after: 'draft_labels' });
  });

  it('the rewritten brief alone asks for it: "Four stages in this order: …"', () => {
    expect(statedStages(FORMAT)).toEqual(['Object list', 'Draft labels', 'Lender clearance', 'Final handoff']);
    const events = [{ type: 'brief_changed', created_at: '2026-12-06T18:44:12Z', payload: { field: 'output_format', after: FORMAT } }];
    expect(stagePlacementAskedFor(stageRequestTexts([], events as never, { output_format: FORMAT }), OAK)).toMatchObject({ title: 'Lender clearance', after: 'draft_labels' });
  });

  it('never twice, and never from what a stage holds', () => {
    const withIt = { stages: [...OAK.stages.slice(0, 2), { id: 'added_lender_clearance', label: 'Lender clearance' }, OAK.stages[2]] } as never;
    expect(stagePlacementAskedFor(stageRequestTexts(FACTS as never, [], {}), withIt)).toBeNull();
    expect(stagePlacementAskedFor(['The handoff includes the Draft labels stage output and has a stage for nothing new.'], OAK)).toBeNull();
    expect(stagePlacementAskedFor(['Final handoff contains the lender clearance status for each object.'], OAK)).toBeNull();
    // A count that does not match the list is not a list of stages.
    expect(statedStages('Three stages in this order: Object list, Draft labels, Lender clearance, Final handoff.')).toEqual([]);
  });
});
