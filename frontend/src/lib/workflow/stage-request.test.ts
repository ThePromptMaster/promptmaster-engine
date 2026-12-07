/**
 * L-441, a client's Sable Pier (5350eb23) and Alder (ebc9ad4b), 6 Dec: a requirement to add a stage between two
 * others, worded his way, was read as nothing. The handoff took it in as text, Go said there was no button to add
 * it, and Alder's Reconciliation passed with Label check never made. Each sentence below is his, word for word.
 */
import { describe, expect, it } from 'vitest';

import { describeNeed, needHeading } from '@/lib/agent/needs';
import type { ProjectFact } from '@/types/project';
import { askedStageReason, mayAskForStage, placedFromReading, stageAskedFor, stagePlacementAskedFor, stageRequestTexts } from './added-stages';
import { templateFromDesign } from './custom';
import { designFromStages, statedStages } from './stated-stages';

const sable = templateFromDesign(designFromStages(['Inventory', 'Draft labels', 'Final handoff'], ['Keep the final handoff pending human approval.'], 'Sable Pier handoff'), 'sable');
const alder = templateFromDesign(designFromStages(['Inventory', 'Batch plan', 'Reconciliation', 'Crew handoff'], [], 'Alder handoff'), 'alder');

const SABLE_FACT = 'Approved workflow change to the original three-stage plan: insert exactly one new stage titled Condition check immediately after Draft labels and before Final handoff. Give it its own draft. Record: bowl rim has a small chip; handle by its base. In the final handoff include all four stages in order and preserve human approval as pending.';
const SABLE_DECLINE = 'The user declined Final handoff v2 ("I approve this handoff for the installation crew"): Fictional QA test: Add an actual separate project stage titled exactly Condition check, after Draft labels and before Final handoff. Its own saved draft must record SP-17: bowl rim has a small chip; handle by its base. The heading in Final handoff is already correct. Keep final approval pending. The decision is recorded on v2; any approval given on an earlier version stays on that version only.';
const SABLE_ANSWER = 'Decided by the user — asked "Should I try again to add it? If I try, the crew gets a separate Condition check draft before the handoff. If you add it, the workflow stays as it is until you do.", answered: Yes, try again to add the Condition check stage';
const ALDER_FACT = 'Fictional Alder workflow change after setup: replace the original four-stage outline with exactly five separately actionable, clickable workflow stages, in this order: Inventory, Batch plan, Label check, Reconciliation, Crew handoff. Insert a real workflow stage with the exact title Label check immediately after Batch plan and immediately before Reconciliation. In Label check, compare the 48 placeholder IDs against both batch lists and flag any duplicate or missing ID. Preserve all four original stages and keep the counts unchanged. The new stage must have its own saved work when Go reaches it. No external research, messages, or release.';

describe('a stage asked for in the words the client used', () => {
  it('"insert exactly one new stage titled Condition check immediately after Draft labels" (Sable Pier)', () => {
    expect(stagePlacementAskedFor([SABLE_FACT], sable)).toMatchObject({ title: 'Condition check', after: 'draft_labels' });
  });

  it('"Add an actual separate project stage titled exactly Condition check, after Draft labels" in a decline note', () => {
    expect(stagePlacementAskedFor([SABLE_DECLINE], sable)).toMatchObject({ title: 'Condition check', after: 'draft_labels' });
  });

  it('"add the Condition check stage" takes its place from the earlier words that asked for it', () => {
    expect(stagePlacementAskedFor([SABLE_FACT, SABLE_ANSWER], sable)).toMatchObject({ title: 'Condition check', after: 'draft_labels', text: SABLE_ANSWER });
    // Alone, it names the stage and no place.
    expect(stagePlacementAskedFor([SABLE_ANSWER], sable)).toMatchObject({ title: 'Condition check', after: null });
  });

  it('"exactly five separately actionable, clickable workflow stages, in this order: …" (Alder)', () => {
    expect(statedStages(ALDER_FACT)).toEqual(['Inventory', 'Batch plan', 'Label check', 'Reconciliation', 'Crew handoff']);
    expect(stagePlacementAskedFor([ALDER_FACT], alder)).toMatchObject({ title: 'Label check', after: 'batch_plan' });
  });

  it('"Insert a real workflow stage with the exact title Label check immediately after Batch plan" on its own', () => {
    const one = 'Insert a real workflow stage with the exact title Label check immediately after Batch plan and immediately before Reconciliation.';
    expect(stagePlacementAskedFor([one], alder)).toMatchObject({ title: 'Label check', after: 'batch_plan' });
  });

  it('reads the setup\'s "Use exactly four separately actionable workflow stages" list too', () => {
    expect(statedStages('Use exactly four separately actionable workflow stages, in this order, and show them in the outline: Inventory, Batch plan, Reconciliation, Crew handoff.'))
      .toEqual(['Inventory', 'Batch plan', 'Reconciliation', 'Crew handoff']);
  });

  it('adds nothing once the stage is there', () => {
    const withIt = templateFromDesign(designFromStages(['Inventory', 'Draft labels', 'Condition check', 'Final handoff'], [], 'x'), 'sable2');
    expect(stagePlacementAskedFor([SABLE_FACT, SABLE_DECLINE, SABLE_ANSWER], withIt)).toBeNull();
  });

  it('reads no stage where none is asked for', () => {
    for (const text of [
      'In the final handoff include all four stages in order and preserve human approval as pending.',
      'Final handoff includes the inventory and the label, in stage order.',
      'Use exactly three project stages, in order: Inventory, Draft labels, Final handoff.',
      'Each stage produces its own draft.',
      'Add the label text to the Final handoff.',
      'Keep the final handoff pending human approval.',
    ]) expect(stagePlacementAskedFor([text], sable)).toBeNull();
  });
});


const fact = (statement: string, at: string, via?: string, origin: ProjectFact['origin'] = 'user_stated'): ProjectFact => ({
  id: at, project_id: 'p', user_id: 'u', statement, subject: null, kind: 'requirement', source_kind: via ? 'chat' : 'user_edit',
  source_ref: via ? { via } : {}, accepted_by: 'user', origin, agent_run_id: null, supersedes: null, retired_at: null, retired_reason: null, created_at: at,
});

describe('the words a stage may be asked for in (L-441)', () => {
  it('are what the user recorded after setup and their brief edits, oldest first; never the setup facts or a model\'s', () => {
    const texts = stageRequestTexts(
      [
        fact('Use exactly three project stages, in order: Inventory, Draft labels, Final handoff.', '2026-12-06T01:46:49Z', 'front door'),
        fact(SABLE_DECLINE, '2026-12-06T01:54:11Z'),
        fact(SABLE_FACT, '2026-12-06T01:47:18Z'),
        fact('Assume a Condition check stage after Draft labels.', '2026-12-06T01:50:00Z', undefined, 'model_assumed'),
      ],
      [{ type: 'brief_changed', created_at: '2026-12-06T01:50:30Z', payload: { field: 'constraints', after: 'Keep the label short.' } } as never]
    );
    expect(texts).toEqual([SABLE_FACT, 'Keep the label short.', SABLE_DECLINE]);
  });

  // 7 Dec hand pass, a North Pier rebuild: the constraints were changed to ask for a Press check stage and put
  // back a minute later. The edit that asked still counted, and Go would not call the work finished without it.
  const NP_BEFORE = 'Use exactly three stages: Job recap, Proof authorization, Release handoff. Job NP-17 is 80 copies; the proof PDF is ready. Do not invent approvals, schedule production, send anything, or use external sources.';
  const NP_ASK = 'Add a separate Press check stage to the workflow.';
  const npEdits = [
    { type: 'brief_changed', created_at: '2026-12-07T00:00:12Z', payload: { field: 'constraints', kind: 'intent', before: NP_BEFORE, after: NP_ASK } },
    { type: 'brief_changed', created_at: '2026-12-07T00:01:51Z', payload: { field: 'constraints', kind: 'intent', before: NP_ASK, after: NP_BEFORE } },
  ] as never[];
  const northPier = { stages: [{ id: 'job_recap', label: 'Job recap' }, { id: 'proof_authorization', label: 'Proof authorization' }, { id: 'release_handoff', label: 'Release handoff' }] } as never;

  it('a brief edit put back asks for nothing: only each field\'s latest edit, while the field still says it', () => {
    expect(stageRequestTexts([], npEdits, { constraints: NP_BEFORE })).toEqual([NP_BEFORE]);
    expect(stageAskedFor(stageRequestTexts([], npEdits, { constraints: NP_BEFORE }), northPier)).toBeNull();
    // Still standing, it asks.
    const standing = [npEdits[0]];
    expect(stageRequestTexts([], standing, { constraints: NP_ASK })).toEqual([NP_ASK]);
    expect(stageAskedFor(stageRequestTexts([], standing, { constraints: NP_ASK }), northPier)).toBe('Press check');
    // Changed since by other means (the field no longer says it): not read.
    expect(stageRequestTexts([], standing, { constraints: NP_BEFORE })).toEqual([]);
  });

  it('the same request as a fact still asks, whatever the brief says', () => {
    expect(stageAskedFor(stageRequestTexts([fact(NP_ASK, '2026-12-07T00:05:00Z')], npEdits, { constraints: NP_BEFORE }), northPier)).toBe('Press check');
  });

  it('a stage named in the setup is never added on opening the project', () => {
    const setup = [fact('Use exactly four separately saved project stages in this order: Inventory, Draft labels, Condition check, Final handoff.', '2026-12-06T01:46:49Z', 'front door')];
    expect(stagePlacementAskedFor(stageRequestTexts(setup, []), sable)).toBeNull();
  });

  it('says where the stage went and that the user asked for it', () => {
    expect(askedStageReason(sable, { label: 'Condition check', after: 'draft_labels' })).toBe('Added Condition check between Draft labels and Final handoff, as your requirement asked.');
    expect(askedStageReason(sable, { label: 'Sign-off', after: 'final_handoff' })).toBe('Added Sign-off after Final handoff, as your requirement asked.');
  });
});

describe('the model fallback, for words the code does not read (L-441)', () => {
  it('is asked only of words that may ask for a stage, step or phase', () => {
    expect(mayAskForStage(['Use only the supplied facts.', 'Please slot in a Condition check step after Draft labels.'])).toMatch(/slot in/);
    expect(mayAskForStage(['In the final handoff include all four stages in order.', 'Each stage produces its own draft.'])).toBeNull();
  });

  it('keeps a reading only with a place among the stages, and never a stage the workflow has', () => {
    expect(placedFromReading(sable, { title: 'Condition check', after: 'Draft labels', before: '', quote: 'q' })).toEqual({ title: 'Condition check', after: 'draft_labels', text: 'q' });
    expect(placedFromReading(sable, { title: 'Condition check', after: '', before: 'Final handoff', quote: 'q' })).toMatchObject({ after: 'draft_labels' });
    expect(placedFromReading(sable, { title: 'Condition check', after: '', before: '', quote: 'q' })).toBeNull();
    expect(placedFromReading(sable, { title: 'Draft labels', after: 'Inventory', before: '', quote: 'q' })).toBeNull();
    expect(placedFromReading(sable, null)).toBeNull();
  });
});

describe('Go\'s card for a stage the user asked for (L-441)', () => {
  const need = { kind: 'add_stage', stageId: 'final_handoff', title: 'Condition check', stageKind: 'write', work: 'x', after: 'draft_labels', asked: true } as const;
  const label = (id: string) => ({ draft_labels: 'Draft labels', final_handoff: 'Final handoff' })[id] ?? id;

  it('names the stage and where it goes as the user\'s requirement, never as Go\'s suggestion', () => {
    const d = describeNeed(need as never, label);
    expect(d.message).toBe('You asked for a separate “Condition check” stage after Draft labels. The workflow does not have it yet, and Go finishes nothing that needs it until it is added.');
    expect(d.action).toBe('Add “Condition check” after Draft labels');
    expect(d.message).not.toMatch(/suggests/);
    expect(needHeading(need as never)).toBe('waiting');
    expect(needHeading({ ...need, asked: false } as never)).toBe('suggestion');
  });
});

describe('a stage the user asked for is required (L-443)', () => {
  it('asked: required; added by Go on its own: optional', async () => {
    const { addedStageDefinition } = await import('./added-stages');
    const base = { id: 'added_photo_record', kind: 'write' as const, label: 'Photo record', short_label: 'Photo record', purpose: 'p', instruction: 'i', after: 'added_lender_clearance' };
    expect(addedStageDefinition({ ...base, asked: true }).required).toBe(true);
    expect(addedStageDefinition(base).required).toBe(false);
  });
});
