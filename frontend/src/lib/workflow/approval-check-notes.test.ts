import { describe, expect, it } from 'vitest';

import { recordStatus } from './record-status';
import { stageStatusSummary } from './stage-status';
import type { StageDefinition } from './types';

/**
 * L-461. A client's Maple fixture (6 Dec, f633d46b): Final handoff v6 was made by Apply and approved eight seconds
 * later; reloaded, the page read "Written v6 · checked v5 · approved v6", as if nothing were missing.
 */
const handoff = {
  id: 'final_handoff', label: 'Final handoff', renderer: 'prose',
  exit_criteria: [{ id: 'final_handoff.approved', label: 'I approve this final handoff as it stands', check: 'manual', blocking: true }],
} as unknown as StageDefinition;
const versions = [5, 6].map((n) => ({ id: `v${n}`, version_number: n, content: `Handoff v${n}`, source_operation: 'applied_findings' }));
const project = { manual_checks: { 'final_handoff.approved': true }, manual_check_versions: { 'final_handoff.approved': 'v6' } };

describe('an approval without a passing check of its version is said where the record is read', () => {
  it('the stage line: "approved v6 without a check", beside "checked v5"', () => {
    const line = stageStatusSummary({
      stage: handoff, versions, checkedVersionIds: new Set(['v5']), events: [], actionable: [],
      manualChecks: project.manual_checks, manualCheckVersions: project.manual_check_versions,
      checkNotes: { 'final_handoff.approved': 'unchecked' },
    });
    expect(line).toMatchObject({ written: 6, checked: 5, approved: 6, approvedNote: 'unchecked' });
  });
  it('approved on the check of v6: shown only as it differs, with no note', () => {
    const line = stageStatusSummary({
      stage: handoff, versions, checkedVersionIds: new Set(['v5', 'v6']), events: [], actionable: [],
      manualChecks: project.manual_checks, manualCheckVersions: project.manual_check_versions, checkNotes: {},
    });
    expect(line).toBeNull();
  });
  it('the exports: "given without a check" / "given over its check" on the approval', () => {
    expect(recordStatus(handoff, versions, project, {}, false, undefined, new Set(['final_handoff.approved']), { 'final_handoff.approved': 'unchecked' }).line)
      .toContain('given without a check');
    expect(recordStatus(handoff, versions, project, {}, false, undefined, new Set(['final_handoff.approved']), { 'final_handoff.approved': 'over_check' }).line)
      .toContain('given over its check');
    expect(recordStatus(handoff, versions, project, {}, false, undefined, new Set(['final_handoff.approved'])).line).not.toContain('check');
  });
});
