import { describe, expect, it } from 'vitest';

import { alreadyRecorded, factReplaced, sourceChangeFact, sourceChangeStatement, type SourceChange } from './source-change';
import { sourceIds } from './fact-dependencies';
import type { ProjectFact } from '@/types/project';

/**
 * 28 Nov, Sean (L-349): "Say a supplier delivery date moves in an ERP. Could PromptMaster take in
 * that change, show where it came from, and flag the launch plan and sign-off that relied on the old
 * date?" One read-only update, run through the same Latest update and re-approval flow.
 */
const change: SourceChange = { system: 'ERP', record: 'PO-4471', field: 'Supplier delivery date', previous: '3 Dec', value: '10 Dec', observedOn: '2026-11-28' };
const fact = (id: string, statement: string, ref: Record<string, unknown> | null = null) =>
  ({ id, statement, kind: 'fact', source_kind: 'brief', source_ref: ref, retired_at: null, created_at: '2026-11-27T10:00:00Z' }) as unknown as ProjectFact;

describe('a change read from another system', () => {
  it('says where it came from, in the fact itself', () => {
    expect(sourceChangeStatement(change)).toBe('ERP PO-4471: Supplier delivery date changed from 3 Dec to 10 Dec (read from ERP on 2026-11-28).');
    expect(sourceChangeFact(change).subject).toBeNull();
    expect(sourceChangeFact(change).source_ref).toMatchObject({ via: 'source_system', system: 'ERP', record: 'PO-4471', previous: '3 Dec', value: '10 Dec' });
  });
  it('names the record as an id, so what cites PO-4471 is reopened', () => {
    expect(sourceIds(sourceChangeStatement(change))).toContain('PO-4471');
  });
  it('replaces the fact that held the old value, and records a repeat read once', () => {
    const facts = [fact('a', 'Supplier delivery date for PO-4471 is 3 Dec.'), fact('b', 'Launch is on 15 Dec.')];
    expect(factReplaced(facts, change)?.id).toBe('a');
    expect(factReplaced([fact('b', 'Launch is on 15 Dec.')], change)).toBeNull();
    const recorded = [fact('c', sourceChangeStatement(change), sourceChangeFact(change).source_ref ?? null)];
    expect(alreadyRecorded(recorded, change)).toBe(true);
    expect(alreadyRecorded(recorded, { ...change, value: '12 Dec' })).toBe(false);
  });
});
