import { describe, expect, it } from 'vitest';

import { sectionChanges } from './approved-sections';
import { approvalOnHead } from './facts';
import { describeNeed } from './needs';

// 28 Nov (Sean, Quartz; L-342): Final pack v4 approved; only the rider notice's "launches" became
// "service begins" in v5.
const pack = (notice: string, status = '**Status: approved for internal planning.**') => [
  '# Quartz Transit launch pack',
  status,
  '## 1. Schedule',
  '| Time | What |',
  '|---|---|',
  '| 2 p.m. | Service starts |',
  '## 2. Staff handoff',
  '- Staff set up at 1 p.m.',
  '## 3. Rider notice',
  `"${notice}"`,
  '- Wording approval: pending.',
  '## 4. Stock checklist',
  '- Count 24 sealed map bundles.',
].join('\n');

describe('what changed between an approved version and the current one, by section', () => {
  it('only the rider notice changed', () => {
    const v4 = pack('Quartz Transit launches Friday December 11 at 2 p.m.');
    const v5 = pack('Quartz Transit service begins Friday December 11 at 2 p.m.', '**Status: v5, the notice awaits approval.**');
    expect(sectionChanges(v4, v5)).toEqual([
      { name: 'Schedule', state: 'same' },
      { name: 'Staff handoff', state: 'same' },
      { name: 'Rider notice', state: 'changed' },
      { name: 'Stock checklist', state: 'same' },
    ]);
  });

  it('a section added or taken out is said so', () => {
    const v4 = pack('A');
    const v5 = `${pack('A').replace(/## 4\. Stock checklist[\s\S]*$/, '')}## 4. Where this stopped\n- Outdated — no rider notice is usable.`;
    expect(sectionChanges(v4, v5)).toEqual(expect.arrayContaining([{ name: 'Where this stopped', state: 'added' }, { name: 'Stock checklist', state: 'removed' }]));
  });

  it('a text with no sections has nothing to compare', () => {
    expect(sectionChanges('One paragraph.', 'Another paragraph.')).toEqual([]);
  });
});

describe('a re-approval asks only for what changed (L-342)', () => {
  const v4 = pack('Quartz Transit launches Friday December 11 at 2 p.m.');
  const v5 = pack('Quartz Transit service begins Friday December 11 at 2 p.m.');
  const versions = [{ id: 'v4', version_number: 4, content: v4 }, { id: 'v5', version_number: 5, content: v5 }];
  const stage = { exit_criteria: [{ id: 'pack.approved', label: 'I approve the finished launch pack', check: 'manual', authority: 'reserved' }] } as never;
  const project = { manual_checks: { 'pack.approved': true }, manual_check_versions: { 'pack.approved': 'v4' } };

  it('the approval on v4 is due again, for the rider notice only', () => {
    expect(approvalOnHead(project, stage, versions)).toEqual({
      approvedHead: false, reapprovalDue: true,
      sections: { since: 4, changed: ['Rider notice'], unchanged: ['Schedule', 'Staff handoff', 'Stock checklist'] },
    });
  });

  it('the card says so', () => {
    const need = { kind: 'tick_criterion', stageId: 'pack', criterionId: 'pack.approved', label: 'I approve the finished launch pack', authority: 'reserved', sections: { since: 4, changed: ['Rider notice'], unchanged: ['Schedule', 'Staff handoff', 'Stock checklist'] } } as never;
    const { message } = describeNeed(need, () => 'Final pack', { versionOf: { pack: 5 } } as never);
    expect(message).toContain('Since you approved v4, only Rider notice changed: that is what to approve now. Schedule, Staff handoff and Stock checklist are word for word what you approved and stay approved.');
  });

  it('nothing is said by section when every section changed, or none did', () => {
    const all = [{ id: 'v4', version_number: 4, content: v4 }, { id: 'v5', version_number: 5, content: v4.replace(/2 p\.m\./g, '3 p.m.').replace('1 p.m.', '2 p.m.').replace('24 sealed', '30 sealed') }];
    expect(approvalOnHead(project, stage, all).sections).toBeUndefined();
  });
});
