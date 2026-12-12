import { describe, expect, it, vi } from 'vitest';

const agentCheckCriterion = vi.fn(async () => ({ met: true, reason: 'ok', model_used: 'm' }));
vi.mock('@/lib/api/client', () => ({ api: { agentCheckCriterion: (...a: unknown[]) => (agentCheckCriterion as (...x: unknown[]) => unknown)(...a) } }));

import { checkRoutineApproval } from './perform';
import type { StageDefinition, WorkflowEvent, WorkflowTemplate } from '@/lib/workflow/types';

/**
 * A routine approval is checked against the record (L-505), and the record lists the version the check reads even
 * when the page's stages do not hold it yet (12 Dec production pass: Objective v2, just saved by Go, was checked with
 * a record of one saved version).
 */
describe('the routine-approval check is sent the record of the version it reads', () => {
  const stage = { id: 'objective', label: 'Objective', short_label: 'Objective', renderer: 'prose', exit_criteria: [], expected_artifacts: [], transitions: {} } as unknown as StageDefinition;
  const template = { stages: [stage] } as unknown as WorkflowTemplate;
  const bundles = { objective: { artifact: null, versions: [{ id: 'o1', version_number: 1, created_at: '2026-12-11T23:01:28Z', source_operation: 'stage_draft', content: 'Objective v1.' }] } } as never;
  const events: WorkflowEvent[] = [{
    type: 'approval_given', stage_id: 'objective', actor: 'user', created_at: '2026-12-11T23:02:02Z',
    payload: { criterion_id: 'objective.approved', version_id: 'o1', version_number: 1, label: 'I approve this objective' },
  }];

  it('lists the stage versions with the one being read, and the approvals on record', async () => {
    await checkRoutineApproval(
      { project: { id: 'p', objective: 'x', facts: [] } as never, signal: undefined as never, template, bundles, loadEvents: async () => events },
      stage, { label: 'I approve this objective' }, 'Objective v2, revised by Go.'
    );
    const history = (agentCheckCriterion.mock.calls[0] as unknown as [{ history: string[] }])[0].history;
    expect(history[0]).toContain("Objective's saved versions (2, oldest first)");
    expect(history[0]).toMatch(/- v2: saved .* UTC, /);
    expect(history[1]).toContain('- Objective v1: approved by you on 11 Dec 2026 23:02 UTC — "I approve this objective"');
  });
});
