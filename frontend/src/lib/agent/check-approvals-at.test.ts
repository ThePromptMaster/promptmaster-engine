import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/client', () => ({ api: {} }));

import { approvalsAt } from './perform';
import { suppliedMaterial } from '@/lib/workflow/claim-support';
import type { Project } from '@/types/project';

/**
 * 7 Dec hand pass on a copy of a client's Alder project (L-475). A fact named the owner of the acknowledgment,
 * Go repaired Final release packet to v7 and checked it at once. The page's stages still held v6 as current, so
 * the claim check was given "Final release packet v6: approved by the user (…)" with nothing saying v7 was not
 * approved. It called v7's "**Approval of this packet:** Approval pending." unsupported, and Go wrote approval
 * by part into v8; v8's own check then read the earlier-version note and Go undid it in v9. The approval and the
 * versions are the project's own.
 */
const FINAL = { label: 'Final release packet' };
const project = {
  objective: 'Draft a two-part release packet for 12 display stands that passed inspection. Keep actual release blocked.',
  facts: [],
  approvals: [
    { stage: 'Objective and success', approval: 'I approve this objective and what success looks like', version: 3, current: 3 },
    // As the page had it while v7 was being checked: v6 approved, v6 the newest it held.
    { stage: 'Final release packet', approval: 'I approve this release packet as it stands, with release blocked', version: 6, current: 6 },
  ],
} as unknown as Project;

describe('a just-saved version is checked with its approvals said against it (L-475)', () => {
  it('as production sent it, v6 reads as approving the text being checked', () => {
    const supplied = suppliedMaterial(project);
    expect(supplied).toContain('- Final release packet v6: approved by the user ("I approve this release packet as it stands, with release blocked")');
    expect(supplied).not.toContain('an earlier version');
  });

  it('read at v7, the approval is said to be on an earlier version and v7 not approved', () => {
    expect(suppliedMaterial(approvalsAt(project, FINAL, 7))).toContain(
      '- Final release packet v6: approved by the user ("I approve this release packet as it stands, with release blocked") — given on v6, an earlier version; v7 is current and has not been approved'
    );
  });

  it("another stage's approvals are left as they are, and nothing changes when the page already holds the version", () => {
    const at7 = approvalsAt(project, FINAL, 7);
    expect(at7.approvals?.[0]).toEqual(project.approvals?.[0]);
    expect(approvalsAt(project, FINAL, 6)).toBe(project);
  });
});
