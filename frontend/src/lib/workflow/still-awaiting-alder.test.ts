import { describe, expect, it } from 'vitest';

import { awaitingElsewhere, toManuscriptMarkdown, type ExportBundle } from '@/lib/export/project-export';
import { blocksCompletion, initialState, outstandingWork } from './engine';
import { decisionsPending, routineAwaiting } from './pending-decisions';
import type { StageContext, StageDefinition, WorkflowState, WorkflowTemplate } from './types';
import type { ArtifactVersion, Project } from '@/types/project';

/**
 * A client's Alder Park copy (6 Dec, brief v0.3 appendix, round 1): Final release packet approved on v4 while Draft
 * release packet v3's routine approval was still to be given. "Establish whether packet approval in this situation
 * is explicitly allowed and how downstream consumers distinguish it from a fully approved handoff." It is allowed: an
 * approval binds to one version of one stage. What was missing (L-467): the packet said only "Approved on v4", and
 * an earlier stage reopened by the user with its approval unticked was left out of what Finish lists. The labels
 * are the client's own, read from production.
 */
const stage = (id: string, label: string, approval: string, authority: 'reserved' | 'delegable', renderer: StageDefinition['renderer'] = 'prose') =>
  ({
    id, label, short_label: label, required: true, renderer, group: 'drafting', entry_guidance: '', expected_artifacts: [{ kind: 'output' }], recommended_modes: [], skip_reasons: [], transitions: {},
    exit_criteria: [
      { id: `${id}.written`, label: `${label} is written`, check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true },
      { id: `${id}.approved`, label: approval, check: 'manual', authority, blocking: true },
    ],
  }) as unknown as StageDefinition;
const ALDER = { key: 'custom_alder', version: 1, name: 'Alder', stages: [
  stage('objective_and_success', 'Objective and success', 'I approve this objective and success definition', 'delegable'),
  stage('draft_release_packet', 'Draft release packet', 'I approve this draft of the release packet', 'delegable'),
  stage('check_against_brief', 'Check against brief', 'I agree the packet keeps release blocked and uses only the brief', 'delegable', 'review'),
  stage('final_release_packet', 'Final release packet', 'I approve this release packet as it stands, with release blocked', 'reserved'),
] } as unknown as WorkflowTemplate;
const OBJECTIVE = 'Alder Park pilot (fictional). Draft a two-part release packet for 12 display stands that passed inspection. Warehouse release requires a signed receiver acknowledgment. No signed acknowledgment has been supplied, and nobody has authority to waive it. Prepare the inspection summary and a provisional release notice. Keep actual release blocked and ask me for the signed acknowledgment.';
const v = (id: string, n: number, content: string) => ({ id, version_number: n, content, source_operation: 'agent_revise', created_at: '2026-12-06T13:40:00Z', model: 'm', change_summary: null }) as unknown as ArtifactVersion;
const at = (...versions: ArtifactVersion[]) => ({ artifact: null, versions });
const STAGES = {
  objective_and_success: at(v('o2', 2, 'Objective.')),
  draft_release_packet: at(v('d2', 2, 'Part A: 12 stands passed. Part B: release blocked.'), v('d3', 3, 'Part A: 12 stands passed inspection. Part B: release blocked pending the signed acknowledgment.')),
  check_against_brief: at(v('c3', 3, JSON.stringify({ kind: 'stage_items', items: [] }))),
  final_release_packet: at(v('f4', 4, 'Inspection summary: 12 stands passed. Provisional release notice: warehouse release stays blocked until the signed receiver acknowledgment is supplied.')),
};
const CHECKS = { 'objective_and_success.approved': true, 'draft_release_packet.approved': true, 'check_against_brief.approved': true, 'final_release_packet.approved': true };
const ON = { 'objective_and_success.approved': 'o2', 'draft_release_packet.approved': 'd2', 'check_against_brief.approved': 'c3', 'final_release_packet.approved': 'f4' };
function bundle(project: Partial<Project>): ExportBundle {
  return {
    project: { id: 'p1', user_id: 'u', title: 'Alder Park pilot (fictional)', objective: OBJECTIVE, output_format: '', audience: 'Warehouse', mode: 'architect', routine_decisions: 'handle', manual_checks: CHECKS, manual_check_versions: ON, facts: [], sources: [], ...project } as unknown as Project,
    template: ALDER, state: initialState(ALDER), events: [], stages: STAGES, evaluations: {},
  };
}

describe('the handoff names a routine approval still open on an earlier stage (L-467)', () => {
  it('Alder: Final v4 approved, Draft approved on v2 with v3 current — the packet says Draft v3 is not yet approved', () => {
    // Said beside the packet, never in it (L-492).
    expect(toManuscriptMarkdown(bundle({}))).not.toContain('Still awaiting');
    const md = awaitingElsewhere(bundle({}));
    expect(md).toContain('Still awaiting on other stages: Draft release packet v3, routine approval not yet given ("I approve this draft of the release packet").');
    // Final's own status stays its own: approved on v4.
    expect(md).not.toMatch(/Still awaiting[^\n]*Final release packet/);
  });

  it('under "Ask me" the same approval is said as the user\'s', () => {
    expect(awaitingElsewhere(bundle({ routine_decisions: 'ask' }))).toContain('Still awaiting on other stages: Draft release packet v3, your approval ("I approve this draft of the release packet").');
  });

  it('with Draft approved on v3, nothing waits and there is no line', () => {
    expect(awaitingElsewhere(bundle({ manual_check_versions: { ...ON, 'draft_release_packet.approved': 'd3' } }))).toBe('');
  });

  it('a stage with nothing written is not listed, and a writer\'s NOT YET DECIDED list stays reserved approvals only', () => {
    const b = bundle({});
    expect(routineAwaiting(b.project, ALDER, { ...STAGES, objective_and_success: at() } as never).map((p) => p.stage)).toEqual(['Draft release packet']);
    expect(decisionsPending({ ...b.project, manual_check_versions: { ...ON, 'final_release_packet.approved': 'none' } }, ALDER, STAGES as never).map((p) => p.stage)).toEqual(['Final release packet']);
  });
});

describe('an earlier stage the user reopened is still open work (L-467)', () => {
  const state = {
    ...initialState(ALDER),
    current_stage_id: 'final_release_packet',
    stages: {
      objective_and_success: { status: 'complete' },
      draft_release_packet: { status: 'in_progress', left_open: false },
      check_against_brief: { status: 'complete' },
      final_release_packet: { status: 'complete' },
    },
  } as unknown as WorkflowState;
  const ctx = {
    artifactNonEmpty: { objective_and_success: true, draft_release_packet: true, check_against_brief: true, final_release_packet: true },
    manualChecks: { ...CHECKS, 'draft_release_packet.approved': false },
  } as unknown as Partial<StageContext>;

  it('Draft reopened with its approval unticked is listed, and holds Finish until a reason is given', () => {
    const items = outstandingWork(ALDER, state, ctx);
    const draft = items.find((i) => 'stageId' in i && i.stageId === 'draft_release_packet');
    expect(draft).toMatchObject({ kind: 'unmet_blocking', criteria: ['I approve this draft of the release packet'] });
    expect(blocksCompletion(draft!)).toBe(true);
  });

  it('reopened with its approval given, nothing is listed for it', () => {
    expect(outstandingWork(ALDER, state, { ...ctx, manualChecks: CHECKS })).toEqual([]);
  });
});
