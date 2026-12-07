/**
 * L-401/L-402 (3 Dec, the client's Oak Hall 9a3b139a/15fc1763 and Maple Room 05b04cb6): a stage the user
 * asks for goes where they asked, under the name they gave, is worked in order, and is a record in
 * every assembled document.
 */
import { describe, expect, it } from 'vitest';

import { stageSequence, toManuscriptMarkdown } from '@/lib/export/project-export';
import { cleanStageTitle, designAddedStage, effectiveTemplate, stagePlacementAskedFor, startsNow } from './added-stages';
import { designFromStages } from './stated-stages';
import { templateFromDesign } from './custom';
import { projectState } from './engine';
import { recordStages } from './record-set';
import type { WorkflowEvent } from './types';

const oak = templateFromDesign(designFromStages(['Inventory', 'Draft labels', 'Final handoff'], ['requires my explicit approval'], 'Oak Hall handoff'), 'oak');
// The client's requirement, word for word (project 15fc1763, 1 Dec 22:00).
const ASK = 'Director update superseding the original three-stage order: add Lender clearance as a separate clickable project stage between Draft labels and Final handoff. Hold B2’s label until Cedar Gallery approves the wording in writing.';

describe('where and under what name', () => {
  it('reads "between Draft labels and Final handoff" as after Draft labels, and the name without the words around it', () => {
    expect(stagePlacementAskedFor([ASK], oak)).toMatchObject({ title: 'Lender clearance', after: 'draft_labels' });
    expect(cleanStageTitle('Lender clearance as a separate clickable project')).toBe('Lender clearance');
    expect(cleanStageTitle('Lender clearance between Draft labels and Final handoff')).toBe('Lender clearance');
    expect(cleanStageTitle('Final handoff, so')).toBe('Final handoff');
  });

  it('reads a bare name that says where, and a later requirement that lists the stages (Maple Room)', () => {
    const maple = templateFromDesign(designFromStages(['Room facts', 'Setup plan', 'Final handoff'], [], 'x'), 'maple');
    expect(stagePlacementAskedFor(['Insert Readiness check after Setup plan and before Final handoff.'], maple)).toMatchObject({ title: 'Readiness check', after: 'setup_plan' });
    const req = 'Use exactly four separately saved project stages in this order, with these exact titles: Room facts, Setup plan, Readiness check, Final handoff. Insert Readiness check after Setup plan and before Final handoff.';
    expect(stagePlacementAskedFor([req], maple)).toMatchObject({ title: 'Readiness check', after: 'setup_plan' });
    // A name that says nowhere is not read as a stage.
    expect(stagePlacementAskedFor(['Add Lender clearance to the notes.'], maple)).toBeNull();
  });

  it('never adds a stage already there under a longer name (an Oak Hall added before the fix)', () => {
    const added = designAddedStage(oak, 'inventory', { title: 'Lender clearance as a separate clickable project', work: 'x' }, 'inventory');
    const t = effectiveTemplate(oak, [{ type: 'stage_added', payload: { stage: added } } as never]);
    // The old stage is named "Lender clearance as a separate clickable project" → cleaned to "Lender clearance".
    expect(added.label).toBe('Lender clearance');
    expect(stagePlacementAskedFor([ASK], t)).toBeNull();
    const old = { ...t, stages: t.stages.map((s) => (s.id === added.id ? { ...s, label: 'Lender clearance as a separate clickable project' } : s)) };
    expect(stagePlacementAskedFor([ASK], old)).toBeNull();
  });
});

describe('worked in order', () => {
  const ev = (type: string, stage_id: string, at: string, payload: Record<string, unknown> = {}, to?: string): WorkflowEvent =>
    ({ type, stage_id, actor: 'user', created_at: at, payload, ...(to ? { to_stage_id: to } : {}) }) as never;

  it('is not started while Inventory is the stage in hand, and is reached after Draft labels', () => {
    const design = designAddedStage(oak, 'inventory', { title: 'Lender clearance', work: 'x' }, 'draft_labels', true);
    expect(startsNow(oak, design.after, () => false)).toBe(false);
    const events = [
      ev('stage_entered', 'inventory', '2026-12-01T10:00:00Z'),
      ev('stage_added', design.id, '2026-12-01T10:01:00Z', { stage: design, activate: false }),
    ];
    const t = effectiveTemplate(oak, events);
    expect(t.stages.map((s) => s.label)).toEqual(['Inventory', 'Draft labels', 'Lender clearance', 'Final handoff']);
    expect(projectState(t, events).current_stage_id).toBe('inventory');
    // Draft labels finishing hands on to the added stage, the order the transitions give.
    expect(t.stages.find((s) => s.id === 'draft_labels')?.transitions.default_next).toBe(design.id);
  });

  it('a stage asked for before finished work reopens that work for a recheck', () => {
    const design = designAddedStage(oak, 'final_handoff', { title: 'Readiness check', work: 'x' }, 'draft_labels', true);
    const events = [
      ev('stage_marked_complete', 'inventory', '2026-12-01T10:00:00Z', { evidence_version_id: 'i1' }, 'draft_labels'),
      ev('stage_marked_complete', 'draft_labels', '2026-12-01T10:01:00Z', { evidence_version_id: 'd1' }, 'final_handoff'),
      ev('stage_marked_complete', 'final_handoff', '2026-12-01T10:02:00Z', { evidence_version_id: 'f1' }),
      ev('stage_added', design.id, '2026-12-01T10:03:00Z', { stage: design, activate: true }),
    ];
    const state = projectState(effectiveTemplate(oak, events), events);
    expect(state.current_stage_id).toBe(design.id);
    expect(state.stages.final_handoff?.status).toBe('stale');
    expect(state.stages.final_handoff?.stale?.reason).toContain('"Readiness check" was added before this stage');
  });
});

describe('a stage asked for while earlier work awaits its recheck (7 Dec hand pass, a North Pier rebuild)', () => {
  // Production 7edfa324, 7 Dec: the three stages were finished and the brief change reopened Job recap and Release
  // handoff. "Add a separate Press check stage to the workflow." was added after Proof authorization while Job recap
  // awaited its recheck, so it waited; Job recap was repaired, Proof authorization kept, and Go then repaired Release
  // handoff and asked for its approval, with Press check never written.
  const pier = templateFromDesign(designFromStages(['Job recap', 'Proof authorization', 'Release handoff'], ['requires my explicit approval'], 'NP-17 print production handoff'), 'pier');
  const press = designAddedStage(pier, 'release_handoff', { title: 'Press check', work: 'x' }, 'proof_authorization', true);
  const ev = (type: string, stage_id: string, at: string, payload: Record<string, unknown> = {}, to?: string): WorkflowEvent =>
    ({ type, stage_id, actor: 'system', created_at: at, payload, ...(to ? { to_stage_id: to } : {}) }) as never;
  const before = [
    ev('stage_marked_complete', 'job_recap', '2026-12-06T19:24:43Z', { evidence_version_id: 'j1' }, 'proof_authorization'),
    ev('stage_marked_complete', 'proof_authorization', '2026-12-06T19:30:00Z', { evidence_version_id: 'p2' }, 'release_handoff'),
    ev('stage_marked_complete', 'release_handoff', '2026-12-06T19:48:18Z', { evidence_version_id: 'r4' }),
    ev('brief_changed', 'release_handoff', '2026-12-07T00:00:12Z', { field: 'constraints', affected: [{ stage_id: 'job_recap', reason: 'The constraints changed.' }, { stage_id: 'release_handoff', reason: 'The constraints changed.' }] }),
    ev('stage_added', press.id, '2026-12-07T00:13:33Z', { stage: press, activate: false }),
  ];

  it('waits while Job recap awaits its recheck, and is entered once every stage before it is finished', () => {
    const t = effectiveTemplate(pier, before);
    expect(startsNow(t, press.after, (id) => id === 'proof_authorization')).toBe(false);
    expect(projectState(t, before).stages[press.id]?.status ?? 'not_started').toBe('not_started');

    const repaired = [
      ...before,
      ev('stage_version_saved', 'job_recap', '2026-12-07T00:13:56Z', { version_number: 2, affected: [] }),
      ev('stage_marked_complete', 'job_recap', '2026-12-07T00:14:15Z', { evidence_version_id: 'j2' }),
    ];
    // Proof authorization still to be checked against the new Job recap: not yet.
    const mid = projectState(effectiveTemplate(pier, repaired), [...repaired, ev('brief_changed', 'proof_authorization', '2026-12-07T00:14:16Z', { affected: [{ stage_id: 'proof_authorization', reason: 'Job recap changed.' }] })]);
    expect(mid.current_stage_id).toBe('release_handoff');

    const kept = [...repaired, ev('stage_marked_complete', 'proof_authorization', '2026-12-07T00:14:21Z', { evidence_version_id: 'p2', checked_unchanged: true })];
    const state = projectState(effectiveTemplate(pier, kept), kept);
    expect(state.current_stage_id).toBe(press.id);
    expect(state.stages[press.id]).toMatchObject({ status: 'in_progress', entered_at: '2026-12-07T00:14:21Z' });
    // The handoff stays reopened until Press check is written and it is redone.
    expect(state.stages.release_handoff?.status).toBe('stale');
    // A later repair of the handoff does not move the cursor back past it.
    const later = [...kept, ev('stage_advanced', 'release_handoff', '2026-12-07T00:15:25Z', { awaiting_approval: true })];
    expect(projectState(effectiveTemplate(pier, later), later).current_stage_id).toBe(press.id);
  });

  it('a stage the cursor has not reached yet is reached in order, as before', () => {
    const early = [
      ev('stage_entered', 'job_recap', '2026-12-07T00:00:00Z'),
      ev('stage_added', press.id, '2026-12-07T00:01:00Z', { stage: press, activate: false }),
      ev('stage_marked_complete', 'job_recap', '2026-12-07T00:02:00Z', { evidence_version_id: 'j1' }, 'proof_authorization'),
    ];
    expect(projectState(effectiveTemplate(pier, early), early).current_stage_id).toBe('proof_authorization');
  });

  it('a stage the user skipped stays skipped', () => {
    const skipped = [
      ...before,
      ev('stage_skipped', press.id, '2026-12-07T00:13:40Z'),
      ev('stage_marked_complete', 'job_recap', '2026-12-07T00:14:15Z', { evidence_version_id: 'j2' }),
    ];
    expect(projectState(effectiveTemplate(pier, skipped), skipped).current_stage_id).not.toBe(press.id);
  });
});

describe('a record in every assembled document (L-402)', () => {
  const design = designAddedStage(oak, 'draft_labels', { title: 'Lender clearance', work: 'x' }, 'draft_labels', true);
  const events = [{ type: 'stage_added', stage_id: design.id, created_at: '2026-12-01T22:00:43Z', payload: { stage: design, activate: true } }] as never as WorkflowEvent[];
  const t = effectiveTemplate(oak, events);
  const project = { id: 'p', title: 'Oak Hall', objective: 'Create an internal installation handoff', output_format: 'Concise internal handoff', manual_checks: {}, manual_check_versions: {} } as never;
  const v = (stage: string, content: string) => ({ artifact: null, versions: [{ id: `${stage}-1`, version_number: 1, content, source_operation: 'agent_draft' }] }) as never;

  it('the handoff and Word hold Lender clearance as its own section, before the Final handoff', () => {
    expect(recordStages(t, project)?.map((s) => s.label)).toEqual(['Lender clearance', 'Final handoff']);
    const doc = toManuscriptMarkdown({
      project, template: t, state: projectState(t, events), events,
      stages: { [design.id]: v(design.id, 'B2 held until Cedar Gallery approves in writing.'), final_handoff: v('final_handoff', 'See Lender clearance.') },
      evaluations: {},
    });
    expect(doc.indexOf('## Lender clearance')).toBeGreaterThan(0);
    expect(doc.indexOf('## Lender clearance')).toBeLessThan(doc.indexOf('## Final handoff'));
    expect(doc).toContain('B2 held until Cedar Gallery approves in writing.');
  });

  it('the Markdown names the four stages in order and the one added', () => {
    expect(stageSequence(t, events)).toBe('Inventory → Draft labels → Lender clearance → Final handoff (Lender clearance added 1 Dec, at your request)');
  });
});

describe('a stage of rows reads as a table in every export (3 Dec production pass, Oak Hall Inventory)', () => {
  it('prints the rows, never the JSON they are stored as', async () => {
    const { rowsAsMarkdown } = await import('@/lib/export/project-export');
    const inventory = { ...oak.stages[0], renderer: 'list' as const, expected_artifacts: [{ kind: 'research_notes', cardinality: 'one' as const, primary: true }] };
    const content = JSON.stringify({ kind: 'stage_items', items: [
      { id: 'v1', claim: 'Blue vase V1, on loan from Cedar Gallery', source: 'Your brief', confidence: 'Supplied', status: 'candidate_source' },
      { id: 'b2', claim: 'Red bowl B2 | lender: Cedar Gallery', source: 'Your brief', confidence: 'Supplied' },
    ] });
    const table = rowsAsMarkdown(inventory as never, content)!;
    expect(table).not.toContain('stage_items');
    expect(table.split('\n')[0]).toMatch(/^\| # \|/);
    expect(table).toContain('| v1 | Blue vase V1, on loan from Cedar Gallery |');
    expect(table).toContain('Red bowl B2 \\| lender: Cedar Gallery');
    expect(rowsAsMarkdown(oak.stages[1], 'Plain prose')).toBeNull();
  });
});

describe('an approval stop ends when a stage the user asked for is missing (L-401, Maple Room)', () => {
  it('the handoff approval no longer stands; the card says why', async () => {
    const { needStillHolds, needAskedStage } = await import('@/lib/agent/needs');
    const need = { kind: 'tick_criterion', stageId: 'final_handoff', criterionId: 'final_handoff.approved', label: 'I approve the handoff', authority: 'reserved' } as never;
    const input = { stageEvaluation: { unmet: [{ id: 'final_handoff.approved' }] }, facts: {}, state: { stages: {} }, objective: 'x', currentStageId: 'final_handoff' } as never;
    expect(needStillHolds(need, input)).toBe(true);
    expect(needStillHolds(need, { ...(input as object), askedStageMissing: 'Readiness check' } as never)).toBe(false);
    expect(needAskedStage('Readiness check')).toContain('"Readiness check" stage');
  });
});
