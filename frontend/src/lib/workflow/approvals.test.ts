import { describe, expect, it } from 'vitest';

import { approvalsGiven, approvalsLeftBehind, approvalsOnEarlierVersion, effectiveManualChecks } from './approvals';
import type { WorkflowTemplate } from './types';

const stage = { id: 'final', label: 'Final', exit_criteria: [{ id: 'ok', label: 'I approve this.', check: 'manual', authority: 'reserved' }] } as unknown as WorkflowTemplate['stages'][number];
const v = (n: number, source_operation: string, change_summary = '') => ({ id: `v${n}`, version_number: n, source_operation, content: `text ${n}`, change_summary });
const project = { manual_checks: { ok: true }, manual_check_versions: { ok: 'v9' } };

describe('an approval stands for the version it was given on (L-362)', () => {
  const tpl = { stages: [stage] };
  it('counts on the head, or on a version with the same text', () => {
    const versions = [v(9, 'agent_draft'), { ...v(10, 'agent_revise'), content: 'text 9' }];
    expect(effectiveManualChecks(project as never, tpl, { final: { artifact: null, versions } } as never)).toEqual({ ok: true });
  });
  it('is unmet once a later text is current, even after only Go\'s routine repairs (Oak Lantern, Maple Clock)', () => {
    const versions = [v(9, 'agent_draft'), v(10, 'agent_revise'), v(11, 'agent_apply')];
    expect(effectiveManualChecks(project as never, tpl, { final: { artifact: null, versions } } as never)).toEqual({});
  });
  it('a routine approval under "handle them for me" is Go\'s to re-confirm: not the user\'s to re-give, and not standing for the new text (L-426, Alder Park)', () => {
    const delegable = { ...stage, exit_criteria: [{ ...stage.exit_criteria[0], authority: 'delegable' }] } as never;
    const versions = [v(9, 'agent_draft'), v(10, 'agent_revise')];
    const handle = { ...project, routine_decisions: 'handle' } as never;
    const bundles = { final: { artifact: null, versions } } as never;
    expect(effectiveManualChecks(handle, { stages: [delegable] }, bundles)).toEqual({});
    expect(approvalsOnEarlierVersion(handle, { stages: [delegable] }, bundles)).toEqual([]);
    // Given on the current text, it stands.
    expect(effectiveManualChecks({ ...project, routine_decisions: 'handle', manual_check_versions: { ok: 'v10' } } as never, { stages: [delegable] }, bundles)).toEqual({ ok: true });
  });
  it('a tick with no version on record is not guessed at', () => {
    const versions = [v(9, 'agent_draft'), v(10, 'agent_revise')];
    expect(effectiveManualChecks({ manual_checks: { ok: true }, manual_check_versions: {} } as never, tpl, { final: { artifact: null, versions } } as never)).toEqual({ ok: true });
  });
  it('a step that has just saved a version reads the approval against it (Copper Fern)', () => {
    const versions = [v(1, 'agent_draft'), v(2, 'agent_revise')];
    const p = { manual_checks: { ok: true }, manual_check_versions: { ok: 'v1' } };
    expect(approvalsLeftBehind(p as never, stage, versions, versions[1])).toEqual(['ok']);
    expect(approvalsLeftBehind(p as never, stage, versions, { id: 'v2', content: 'text 1' })).toEqual([]);
  });
  it('says what changed since, against the version it was given on', () => {
    const out = approvalsOnEarlierVersion(project as never, { stages: [stage] }, { final: { artifact: null, versions: [v(9, 'agent_draft'), v(10, 'agent_revise', 'Shortened to fit the target.\nMore.')] } } as never);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ version: 9, current: 10, since: ['Shortened to fit the target.'] });
  });
});

describe('an approval Go gave under the routine policy is marked as Go\'s (16 Nov, hand pass)', () => {
  const template = { stages: [stage] } as unknown as WorkflowTemplate;
  const bundles = { final: { artifact: null, versions: [v(9, 'agent_draft'), v(10, 'agent_revise')] } } as never;
  const committed = (version: string, reconfirmed = false) => ({
    type: 'criterion_committed', payload: { criterion_id: 'ok', policy: 'routine_decisions', evidence_version_id: version, ...(reconfirmed ? { reconfirmed: true } : {}) },
  });

  it('Go committed it on the version it stands on', () => {
    const [a] = approvalsGiven({ manual_checks: { ok: true }, manual_check_versions: { ok: 'v9' }, facts: [] }, template, bundles, [committed('v9')] as never);
    expect(a).toMatchObject({ approval: 'I approve this.', by_policy: true });
  });

  it("the user's own tick is not, and neither is the user's approval Go only re-confirmed", () => {
    const [mine] = approvalsGiven({ manual_checks: { ok: true }, manual_check_versions: { ok: 'v9' }, facts: [] }, template, bundles, []);
    expect(mine.by_policy).toBeUndefined();
    const [kept] = approvalsGiven({ manual_checks: { ok: true }, manual_check_versions: { ok: 'v10' }, facts: [] }, template, bundles, [committed('v10', true)] as never);
    expect(kept.by_policy).toBeUndefined();
    // Go committed it on v9; the user ticked it again on v10 themselves.
    const [retick] = approvalsGiven({ manual_checks: { ok: true }, manual_check_versions: { ok: 'v10' }, facts: [] }, template, bundles, [committed('v9')] as never);
    expect(retick.by_policy).toBeUndefined();
  });

  it('a re-confirmation since approvals are recorded, of one nobody gave on record, is Go\'s (L-505, Copper Lantern Replay)', () => {
    const at = (created_at: string) => ({ ...committed('v10', true), created_at });
    const [go] = approvalsGiven({ manual_checks: { ok: true }, manual_check_versions: { ok: 'v10' }, facts: [] }, template, bundles, [at('2026-12-11T01:54:43Z')] as never);
    expect(go.by_policy).toBe(true);
    // The user gave it on record: Go only re-confirmed the user's approval.
    const given = { type: 'approval_given', payload: { criterion_id: 'ok', version_id: 'v9' }, created_at: '2026-12-11T01:50:00Z' };
    const [mine] = approvalsGiven({ manual_checks: { ok: true }, manual_check_versions: { ok: 'v10' }, facts: [] }, template, bundles, [given, at('2026-12-11T01:54:43Z')] as never);
    expect(mine.by_policy).toBeUndefined();
    // Before approvals were recorded, a bare tick may have been the user's.
    const [old] = approvalsGiven({ manual_checks: { ok: true }, manual_check_versions: { ok: 'v10' }, facts: [] }, template, bundles, [at('2026-11-20T10:00:00Z')] as never);
    expect(old.by_policy).toBeUndefined();
  });
});
