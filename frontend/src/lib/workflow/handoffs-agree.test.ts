import { describe, expect, it } from 'vitest';

import { recordReady, recordStatus } from './record-status';
import { versionHref, withVersionLinks } from './version-refs';
import type { WorkflowTemplate } from './types';

const advisory = {
  id: 'advisory', label: 'Draft customer advisory',
  exit_criteria: [
    { id: 'advisory.wording', label: 'I approve the draft customer advisory wording', check: 'manual', authority: 'delegable', blocking: true },
    { id: 'advisory.send', label: 'I approve sending the advisory to the customer', check: 'manual', authority: 'reserved', blocking: true },
  ],
} as never;
const v = (n: number, content: string) => ({ id: `v${n}`, version_number: n, content, source_operation: 'agent_revise' });

describe('a record says whether it is ready to use (L-378, Cedar Span)', () => {
  const project = { routine_decisions: 'handle' as const, manual_checks: { 'advisory.wording': true }, manual_check_versions: { 'advisory.wording': 'v2' } };
  it('wording approved by Go is said apart from permission to send', () => {
    const s = recordStatus(advisory, [v(1, 'a'), v(2, 'b')], project);
    expect(s.line).toBe('v2 current · wording approved by Go (routine) · permission to send pending');
    expect(recordReady(s)).toBe(false);
  });
  it('a record awaiting a recheck says so beside its version', () => {
    const s = recordStatus(advisory, [v(1, 'a'), v(2, 'b')], project, {}, true);
    expect(s.line).toContain('Outdated: something it used has changed');
    expect(s.stale).toBe(true);
  });
  it('an export of a record the change reopened says Outdated, with why (L-429, Willow Room)', () => {
    const s = recordStatus(advisory, [v(1, 'a'), v(2, 'b')], project, {}, 'The fourth table is no longer available; the plan now seats 42 of 48.');
    expect(s.line).toBe('v2 current · wording approved by Go (routine) · permission to send pending · Outdated: The fourth table is no longer available; the plan now seats 42 of 48');
    expect(recordReady(s)).toBe(false);
  });
});

describe('a record links to the saved versions it names (L-381, Cedar Ridge)', () => {
  const template = { stages: [{ id: 'brief', label: 'Handoff brief' }, { id: 'memo', label: 'Investment Memo' }, { id: 'risk', label: 'Risk Summary' }] } as unknown as WorkflowTemplate;
  it('an older version named is linked, with the current one beside it', () => {
    const out = withVersionLinks('Risk Summary v4 is current; Investment Memo v1 is the approved original.', { projectId: 'p', template, current: { brief: 8, memo: 4, risk: 5 }, ownStageId: 'brief' });
    expect(out).toContain(`[Risk Summary v4](${versionHref('p', 'risk', 4)}) (now [v5](${versionHref('p', 'risk', 5)}))`);
    expect(out).toContain(`[Investment Memo v1](${versionHref('p', 'memo', 1)}) (now [v4](`);
  });
  it('in a table row only the version cell is a link, so the row stays a row (12 Dec hand pass)', () => {
    const row = '| Risk Summary | v5 | Approved |';
    const out = withVersionLinks(row, { projectId: 'p', template, current: { risk: 5 }, ownStageId: 'brief' });
    expect(out).toBe(`| Risk Summary | [v5](${versionHref('p', 'risk', 5)}) | Approved |`);
    expect(out.split('|')).toHaveLength(row.split('|').length);
  });
  it('a record\'s own version label and LaTeX are left alone', () => {
    expect(withVersionLinks('Handoff brief v8', { projectId: 'p', template, current: { brief: 8 }, ownStageId: 'brief' })).toBe('Handoff brief v8');
    const tex = '\\begin{document} Risk Summary v4';
    expect(withVersionLinks(tex, { projectId: 'p', template, current: { risk: 5 } })).toBe(tex);
  });
});
