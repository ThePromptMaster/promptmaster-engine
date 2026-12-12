/**
 * L-415/L-416 (3 Dec): exports agree with the record and say what they are. Cases from a client's Cedar
 * Span (b563b6f4), Northline (4f0ccfc1) and Ticket Stamp (9cdb72e7).
 */
import { describe, expect, it } from 'vitest';

import { briefSinceSetup, chosenStageDocument, toJson, toMarkdown } from './project-export';
import { decisionWritten } from '@/lib/workflow/decision-status';
import { designFromStages } from '@/lib/workflow/stated-stages';
import { templateFromDesign } from '@/lib/workflow/custom';
import { projectState } from '@/lib/workflow/engine';

const t = templateFromDesign(designFromStages(['Objective', 'Step dates', 'Check dates', 'Schedule'], ['Approval of the Schedule'], 'Cedar Span'), 'cs');
const v = (id: string, n: number, content: string) => ({ id, version_number: n, content, source_operation: 'agent_revise', created_at: `2026-12-02T10:0${n}:00Z` });
const project = {
  id: 'p', title: 'Cedar Span', objective: 'Schedule', constraints: 'The crate arrives Monday, March 2, 2027.', manual_checks: {}, manual_check_versions: {},
  facts: [
    { id: 'f1', statement: 'The crate arrives Monday, March 2, 2027.', kind: 'fact', retired_at: '2026-12-02T09:00:00Z', created_at: '2026-12-01T00:00:00Z' },
    { id: 'f2', statement: 'The crate now arrives Thursday, March 5, 2027, replacing Monday, March 2.', kind: 'fact', supersedes: 'f1', retired_at: null, created_at: '2026-12-02T09:00:00Z' },
  ],
} as never;

describe('the brief says what changed since setup (Northline, Cedar Span)', () => {
  it('lists the facts now and strikes the replaced one', () => {
    const lines = briefSinceSetup(project);
    expect(lines).toContain('- The crate now arrives Thursday, March 5, 2027, replacing Monday, March 2.');
    expect(lines.join('\n')).toContain('~~The crate arrives Monday, March 2, 2027.~~ — superseded by: The crate now arrives Thursday, March 5');
  });
});

describe('a chosen earlier version is labelled as one (Cedar Span Step dates v2)', () => {
  const stages = {
    step_dates: { artifact: null, versions: [v('s1', 1, 'Step one'), v('s2', 2, 'Step two')], latest_version: 3 },
    schedule: { artifact: null, versions: [v('h1', 1, 'Final schedule')] },
  } as never;
  const bundle = { project, template: t, state: projectState(t, []), events: [], stages, evaluations: {} };

  it('Markdown says "version 2 of 3", earlier and chosen, and says so at the top', () => {
    const md = toMarkdown(bundle as never);
    expect(md).toMatch(/\[version 2\]\([^)]*[?&]v=2\) of 3 — an earlier version, chosen; v3 is current/);
    expect(md).toContain('Step dates is shown at v2, an earlier version (v3 is current); every other stage at its current version.');
    expect(md).not.toContain('version 2 of 2');
  });

  it('print and the reader show the chosen stage itself, not the final schedule', () => {
    const doc = chosenStageDocument(bundle as never, 'step_dates')!;
    expect(doc).toContain('## Step dates');
    expect(doc).toContain('Step two');
    expect(doc).not.toContain('Final schedule');
    expect(chosenStageDocument(bundle as never, 'schedule')).toBeNull();
  });
});

describe('the full record holds the facts (L-415)', () => {
  it('exports every fact with what it replaced', () => {
    const json = JSON.parse(toJson({ project, template: t, state: projectState(t, []), events: [], stages: {}, evaluations: {} } as never));
    expect(json.project.facts.map((f: { id: string; supersedes: string | null }) => [f.id, f.supersedes])).toEqual([['f1', null], ['f2', 'f1']]);
  });
});

describe('Ticket Stamp: "Decision pending" with no approver named reads as the decision on record', () => {
  it('replaces the words the writers were given', () => {
    const out = decisionWritten('Approval of the fact-check: Decision pending.', '', 'approved', 4, '');
    expect(out).toEqual({ content: 'Approval of the fact-check: Approved on v4.', changed: true });
  });
});

describe('a fact a later one replaces in its own words is shown as replaced (3 Dec production pass)', () => {
  it('lists only the latest delivery date as current', () => {
    const facts = [
      { id: 'a', statement: 'The crate arrives Monday, March 1, 2027', kind: 'fact', retired_at: null, created_at: '2026-12-03T10:00:00Z' },
      { id: 'b', statement: 'The crate now arrives Thursday, March 4, 2027, replacing Monday, March 1. All other scheduling rules still apply.', kind: 'fact', retired_at: null, created_at: '2026-12-03T11:00:00Z' },
      { id: 'c', statement: 'The crate now arrives Friday, March 5, 2027, replacing Thursday, March 4. All other scheduling rules still apply.', kind: 'fact', retired_at: null, created_at: '2026-12-03T12:00:00Z' },
      { id: 'd', statement: 'Working days are Monday through Friday, with no holidays', kind: 'requirement', retired_at: null, created_at: '2026-12-03T10:00:00Z' },
    ];
    const lines = briefSinceSetup({ facts } as never);
    const now = lines.slice(0, lines.indexOf('**Changed since setup:**'));
    expect(now.filter((l) => /crate/i.test(l))).toEqual(['- The crate now arrives Friday, March 5, 2027, replacing Thursday, March 4. All other scheduling rules still apply.']);
    expect(now).toContain('- Working days are Monday through Friday, with no holidays');
    expect(lines.join('\n')).toContain('~~The crate arrives Monday, March 1, 2027~~');
    expect(lines.join('\n')).toContain('~~The crate now arrives Thursday, March 4, 2027, replacing Monday, March 1. All other scheduling rules still apply.~~');
  });
});

