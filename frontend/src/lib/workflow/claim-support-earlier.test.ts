import { describe, expect, it } from 'vitest';

import type { Project } from '@/types/project';
import { suppliedMaterial } from './claim-support';

describe('an approval on an earlier version is said as such to the claim check (1 Dec second pass, Pine Bell)', () => {
  const project = { context: '', facts: [], inherited: null } as unknown as Project;

  it('v4 approved while v5 is current: v5 is not covered', () => {
    const out = suppliedMaterial({ ...project, approvals: [{ stage: 'Final handoff for Jo', approval: 'I approve this exact version as the final handoff to Jo', version: 4, current: 5 }] } as never);
    expect(out).toContain('Final handoff for Jo v4: approved by the user ("I approve this exact version as the final handoff to Jo") — given on v4, an earlier version; v5 is current and has not been approved');
  });

  it('an approval on the current version reads as before', () => {
    const out = suppliedMaterial({ ...project, approvals: [{ stage: 'Brief', approval: 'I approve the brief', version: 2, current: 2 }] } as never);
    expect(out).toContain('- Brief v2: approved by the user ("I approve the brief")');
    expect(out).not.toContain('earlier version');
  });
});
