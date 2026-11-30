import { describe, expect, it, vi } from 'vitest';

/** A query builder that resolves to the rows given for its table, whatever filters it is sent. */
const tables: Record<string, unknown[]> = {};
function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'in', 'order', 'limit', 'eq']) b[m] = () => b;
  b.then = (resolve: (v: { data: unknown[] }) => unknown) => resolve({ data: tables[table] ?? [] });
  return b;
}
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ from: (t: string) => builder(t) }) }));

import { projectAttention } from './workflow';

describe('Needs attention is not shown for an approval already given (30 Nov production pass, Copper Fern)', () => {
  it('a stop for an approval now on the asked version is answered; one still open, or another stop, is not', async () => {
    tables.workflow_events = [{ project_id: 'closed', type: 'project_finalized', payload: { open_approvals: ['Final pack: I approve'] }, seq: 9 }];
    tables.agent_runs = [
      { project_id: 'given', status: 'awaiting_decision', stop_reason: 'Needs your approval', needs: { kind: 'tick_criterion', criterionId: 'memo.approved', checkedVersionId: 'v8' } },
      { project_id: 'open', status: 'awaiting_decision', stop_reason: 'Needs your approval', needs: { kind: 'tick_criterion', criterionId: 'memo.approved', checkedVersionId: 'v3' } },
      { project_id: 'stuck', status: 'blocked', stop_reason: 'I stopped repairing Final pack', needs: { kind: 'repair_stuck' } },
    ];
    tables.projects = [
      { id: 'given', manual_check_versions: { 'memo.approved': 'v8' } },
      { id: 'open', manual_check_versions: { 'memo.approved': 'v1' } },
    ];
    const out = await projectAttention(['given', 'open', 'stuck', 'closed']);
    expect(out.has('given')).toBe(false);
    expect(out.get('open')?.kind).toBe('needs_attention');
    expect(out.get('stuck')?.kind).toBe('needs_attention');
    expect(out.get('closed')?.kind).toBe('closed_pending');
  });
});
