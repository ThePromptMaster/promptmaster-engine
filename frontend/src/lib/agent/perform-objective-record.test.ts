import { beforeEach, describe, expect, it, vi } from 'vitest';

const agentAssessObjective = vi.fn();
const agentCheckDeliverable = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: {
    agentAssessObjective: (...a: unknown[]) => agentAssessObjective(...a),
    agentCheckDeliverable: (...a: unknown[]) => agentCheckDeliverable(...a),
  },
}));
vi.mock('@/lib/supabase/workflow', () => ({ appendWorkflowEvent: vi.fn(async () => undefined), listWorkflowEvents: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/sources', () => ({ saveSources: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/versions', () => ({
  getInputsUsed: vi.fn(async () => null),
  folderKeysOf: vi.fn(async () => new Map()),
  getArtifact: vi.fn(async () => null),
  listVersions: vi.fn(async () => []),
  listArtifacts: vi.fn(async () => []),
}));

import { performStep, type PerformContext } from './perform';
import type { WorkflowTemplate } from '@/lib/workflow/types';

/**
 * 7 Dec hand pass on a copy of a client's Alder project (L-469). The user approved Final release packet v5, whose
 * text (written before the approval, as the writers are told to) said "**Approval of this packet:** Approval
 * pending." Go's objective check read that raw text, called it a contradiction of the approval of record, and Go
 * wrote v6 to say "Approved by the user" and asked for the approval again. The check reads the text as the reader
 * and the exports show it: the decision from the record (L-366). The text is the start of the project's own v5.
 */
const FINAL = {
  id: 'final_release_packet', label: 'Final release packet', short_label: 'Final release packet', required: true, renderer: 'prose', expected_artifacts: [],
  transitions: { default_next: null, allow_skip: false, allow_return_to: [] },
  exit_criteria: [{ id: 'final_release_packet.approved', label: 'I approve this release packet as it stands, with release blocked', check: 'manual', authority: 'reserved', blocking: true }],
};
const template = { key: 'custom_alder', stages: [FINAL] } as unknown as WorkflowTemplate;
const V5 = [
  '# Alder Park Release Packet (fictional pilot)', '', '## Part A: Inspection Summary', '', '**Result:** 12 display stands passed inspection.', '',
  'This summary records the inspection result only. It does not release the stands from the warehouse.', '',
  '## Part B: Provisional Release Notice', '', '**Status: provisional.** Warehouse release is blocked until the signed receiver acknowledgment is supplied.', '',
  '**Approval of this packet:** Approval pending.', '', 'Any approval of this packet covers the packet only. It does not release the stands.',
].join('\n');

function ctx(approvedOn: string | null): PerformContext {
  return {
    project: {
      id: 'p', user_id: 'u', objective: 'Draft a two-part release packet for 12 display stands that passed inspection. Keep actual release blocked.', facts: [], data_files: [], sources: [], web_access: 'off',
      manual_checks: approvedOn ? { 'final_release_packet.approved': true } : {},
      manual_check_versions: approvedOn ? { 'final_release_packet.approved': approvedOn } : {},
    },
    template,
    state: { current_stage_id: 'final_release_packet', stages: { final_release_packet: { status: 'complete' } } },
    stage: FINAL,
    bundles: { final_release_packet: { artifact: null, versions: [{ id: 'f5', version_number: 5, content: V5, source_operation: 'agent_apply', created_at: '2026-12-07T02:50:00Z' }] } },
    context: { fields: {}, itemCounts: {}, itemsMissingStatus: {}, artifactNonEmpty: { final_release_packet: true }, outlineApproved: true, sections: {}, findings: {}, manualChecks: approvedOn ? { 'final_release_packet.approved': true } : {}, measured: {} },
    approvedOutline: [],
    run: { id: 'run1', policy: 'autonomous' },
    step: { action_key: 'declare_objective_complete', params: {}, rationale: 'Done.' },
    digest: { recent_steps: [] },
    approvedByUser: false,
    deliverableDone: true,
    afterStageEvent: async () => undefined,
    loadEvents: async () => [],
    signal: new AbortController().signal,
  } as unknown as PerformContext;
}

beforeEach(() => {
  agentAssessObjective.mockReset();
  agentCheckDeliverable.mockReset();
  agentCheckDeliverable.mockResolvedValue({ findings: [], contradictions: [] });
  agentAssessObjective.mockResolvedValue({ outcome: 'met', reason: 'Both parts.', basis_quote: '', blockers: [], performed: [], proposed_next: [], criteria: [], model_used: 'm' });
});

describe('the objective check reads a decision the user made on this text from the record (L-469)', () => {
  it('approved v5 reads "Approved on v5.", not "Approval pending.", in both checks', async () => {
    await performStep(ctx('f5'));
    const checked = (agentCheckDeliverable.mock.calls[0] as [{ content: string }])[0].content;
    const judged = (agentAssessObjective.mock.calls[0] as [{ content: string }])[0].content;
    for (const text of [checked, judged]) {
      expect(text).toContain('**Approval of this packet:** Approved on v5.');
      expect(text).not.toContain('Approval pending');
    }
  });

  it('with no approval on record the text is read as it stands', async () => {
    await performStep(ctx(null));
    expect((agentAssessObjective.mock.calls[0] as [{ content: string }])[0].content).toContain('**Approval of this packet:** Approval pending.');
  });

  it('an approval given on another version is not said of this one', async () => {
    await performStep(ctx('f4'));
    expect((agentAssessObjective.mock.calls[0] as [{ content: string }])[0].content).toContain('Approval pending.');
  });
});
