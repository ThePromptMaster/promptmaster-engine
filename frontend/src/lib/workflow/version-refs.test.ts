import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { refreshVersionRefs, versionConflicts, versionRefFindings } from './version-refs';

const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf8');

// 28 Nov (Sean, Larkspur retest; L-341): "the saved status table inside Scorecard still said Outreach
// v2 was current … Can the status table pull the current version and approval status directly from
// the saved Outreach stage? … someone opening the project should see v3 pending approval in both
// places." His saved stages: Outreach Wording v3 (approved on v1), Scorecard v5.
const manual = (id: string) => ({ id, label: 'I approve', check: 'manual', authority: 'reserved' });
const template = {
  stages: [
    { id: 'candidate_brief', label: 'Candidate Brief', short_label: 'Candidate Brief', exit_criteria: [{ ...manual('candidate_brief.approved'), authority: 'delegable' }] },
    { id: 'screening_guide', label: 'Screening Guide', short_label: 'Screening Guide', exit_criteria: [] },
    { id: 'outreach_wording', label: 'Outreach Wording', short_label: 'Outreach', exit_criteria: [manual('outreach_wording.approved')] },
    { id: 'interview_scorecard', label: 'Interview Scorecard', short_label: 'Scorecard', exit_criteria: [manual('interview_scorecard.approved')] },
  ],
} as never;
const v = (stage: string, n: number, content = '') => ({ id: `${stage}-${n}`, version_number: n, content });
const bundles = {
  candidate_brief: { versions: [v('candidate_brief', 1), v('candidate_brief', 2), v('candidate_brief', 3)] },
  screening_guide: { versions: [v('screening_guide', 1), v('screening_guide', 2), v('screening_guide', 3)] },
  outreach_wording: { versions: [v('outreach_wording', 1), v('outreach_wording', 2), v('outreach_wording', 3, fixture('larkspur-outreach-v3.md'))] },
  interview_scorecard: { versions: [1, 2, 3, 4].map((n) => v('interview_scorecard', n)).concat([v('interview_scorecard', 5, fixture('larkspur-scorecard-v5.md'))]) },
};
const project = { manual_checks: { 'outreach_wording.approved': true }, manual_check_versions: { 'outreach_wording.approved': 'outreach_wording-1' } };

describe('versions a text names, against the saved stages', () => {
  it('the Scorecard calls Outreach v2 current; Outreach is v3, approved on v1', () => {
    const found = versionConflicts(template, bundles, project, 'interview_scorecard');
    const outreach = found.find((c) => c.names.stageId === 'outreach_wording');
    expect(outreach).toMatchObject({ kind: 'older', names: { named: 2 }, current: 3, approval: 'approved on v1; v3 not yet approved' });
    expect(outreach?.line).toMatch(/^\| Outreach Wording \| LRK-OW-001 v2 \|.*Current wording\. Pending client approval\./);
    // The history rows (v1 "Stale … Preserved as history") are not conflicts.
    expect(found.filter((c) => c.names.stageId === 'outreach_wording')).toHaveLength(1);
    // Its own title is its record's label ("Interview Scorecard v1 (baseline)"), which a stage's
    // instructions may set: not read (28 Nov, production pass on the Larkspur rebuild).
    expect(found.some((c) => c.kind === 'self')).toBe(false);
  });

  it('a text\'s own version label is never a conflict', () => {
    expect(versionConflicts(template, bundles, project, 'outreach_wording').filter((c) => c.kind === 'self')).toEqual([]);
  });

  it('each becomes a finding saying the number and approval to write', () => {
    const [f] = versionRefFindings(versionConflicts(template, bundles, project, 'interview_scorecard').filter((c) => c.names.stageId === 'outreach_wording'));
    expect(f.summary).toMatch(/names Outreach Wording v2 as current; Outreach Wording is saved as v3, approved on v1; v3 not yet approved\.$/);
    expect(f.suggested_change).toBe('Write Outreach Wording v3 (approved on v1; v3 not yet approved) where this line names the version in use; keep v2 only as history.');
  });

  it('the number is brought up to the saved one in code; nothing else on the line changes', () => {
    const text = fixture('larkspur-scorecard-v5.md');
    const { text: fixed, changed } = refreshVersionRefs(text, versionConflicts(template, bundles, project, 'interview_scorecard'));
    expect(changed).toContain('Outreach Wording v2 → v3');
    expect(fixed).toContain('| Outreach Wording | LRK-OW-001 v3 | None given. The v1 approval does not carry over.');
    expect(fixed).toContain('| Outreach Wording | LRK-OW-001 v1 (baseline) |');
    // The heading is the writer's: told the number it is saved as.
    expect(fixed.split('\n')[0]).toBe(text.split('\n')[0]);
  });

  it('one text naming an item at two versions, both as in use', () => {
    const text = '## Staff handoff\nUse rider notice v5 (current wording).\n\n## Rider notice\nRider notice v6 is current: "Quartz Transit service begins Friday at 2 p.m."';
    const found = versionConflicts({ stages: [] } as never, {}, {}, 'pack', text);
    expect(found).toEqual([expect.objectContaining({ kind: 'item', names: expect.objectContaining({ named: 5 }), current: 6 })]);
    // Its own words, not the word before them (28 Nov, production pass: "riders rider notice").
    expect(versionConflicts({ stages: [] } as never, {}, {}, 'pack', '- Hand riders rider notice v1 (current wording) at the door.\nRider notice v2 is current.')[0]?.names.label).toBe('rider notice');
    expect(versionConflicts({ stages: [] } as never, {}, {}, 'pack', 'Rider notice v6 is current. Rider notice v5 was superseded.')).toEqual([]);
  });
});
