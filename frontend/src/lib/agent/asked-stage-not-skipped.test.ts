import { describe, expect, it } from 'vitest';

import { allowedActions } from './policy';
import { effectiveTemplate } from '@/lib/workflow/added-stages';
import { initialState } from '@/lib/workflow/engine';
import type { StageDefinition, WorkflowEvent, WorkflowTemplate } from '@/lib/workflow/types';

/**
 * 7 Dec regression pass, a fresh rebuild of a client's Oak Hall case (L-476). The request asked for "exactly
 * three separate clickable stages, in order: Inventory, Draft labels, Final handoff". After setup the user added
 * Lender clearance after Draft labels from the rail (`stage_added`, actor user, `asked: true`), and Go's first
 * move on it was propose_skip: "You asked for exactly three stages … Lender clearance is a fourth stage, so
 * skipping it keeps the work to the three you set." The labels and the stage design are the project's own.
 */
const stage = (id: string, label: string, next: string | null): StageDefinition =>
  ({
    id, label, short_label: label, required: true, renderer: 'prose', group: 'drafting', entry_guidance: '', expected_artifacts: [{ kind: 'output', cardinality: 'one', primary: true }],
    recommended_modes: [], skip_reasons: [], transitions: { default_next: next, allow_skip: false, allow_return_to: [] },
    exit_criteria: [{ id: `${id}.written`, label: `${label} is written`, check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true }],
  }) as unknown as StageDefinition;
const OAK_HALL = { key: 'custom_6acde96017', stages: [stage('inventory', 'Inventory', 'draft_labels'), stage('draft_labels', 'Draft labels', 'final_handoff'), stage('final_handoff', 'Final handoff', null)] } as unknown as WorkflowTemplate;
const added = (asked: boolean) =>
  ({
    type: 'stage_added',
    payload: { stage: { id: 'added_lender_clearance', kind: 'write', after: 'draft_labels', label: 'Lender clearance', short_label: 'Lender clearance', purpose: "An internal note of what Cedar Gallery's loan terms require before V1 and B2 can be installed, with each item marked cleared or open. Nothing is sent to the lender.", instruction: '', ...(asked ? { asked: true } : {}) } },
  }) as unknown as WorkflowEvent;

describe('Go never proposes skipping a stage the user asked for (L-476)', () => {
  it('Lender clearance, added by the user after setup, is not offered for skipping', () => {
    const template = effectiveTemplate(OAK_HALL, [added(true)]);
    const lender = template.stages.find((s) => s.id === 'added_lender_clearance')!;
    expect(lender.required).toBe(true);
    expect(allowedActions(template, initialState(template), lender, false)).not.toContain('propose_skip');
  });

  it('a stage Go added on its own may still be proposed for skipping', () => {
    const template = effectiveTemplate(OAK_HALL, [added(false)]);
    const lender = template.stages.find((s) => s.id === 'added_lender_clearance')!;
    expect(allowedActions(template, initialState(template), lender, false)).toContain('propose_skip');
  });
});
