/**
 * L-479, a test book on production, 8 Dec: the user answered "Cut the lone sitter: the key is dropped by someone in
 * the departing crowd, and Tomas finds it as soon as they leave". Go made the change in Drafting v3, and the
 * Critique's rewrite noted its major finding c2 as "Resolved: no longer applies to Drafting v3", but nobody had
 * decided c2, so it was never read again. Go asked the user whether it "counts as resolved" and its repeat guard
 * stopped the run. An undecided finding carried from the review's last version is now read again with the
 * decided ones; one set aside with the words that show it needs no decision.
 */
import { describe, expect, it } from 'vitest';

import { findingsToRecheck } from './superseded-rows';
import { isTriaged, openFindingRows, type StageItem, type StageItemSchema } from './stage-artifact';

const schema = {
  item_label: 'finding',
  fields: [{ key: 'finding', label: 'Finding' }, { key: 'severity', label: 'Severity' }, { key: 'suggested_change', label: 'Suggested change' }],
  statuses: [
    { value: 'accepted', label: 'Accepted' },
    { value: 'rejected', label: 'Rejected', requires_reason: true },
  ],
} as unknown as StageItemSchema;

const previous: StageItem[] = [
  { id: 'c1', severity: 'major', finding: "One passenger 'sat on at the end of the bench' and makes the key's owner obvious." },
  { id: 'c2', severity: 'major', finding: "'Minutes ago. Less.' comes after the walk along Marrow Quay and the sweep, so the warmth is hard to believe." },
  { id: 'c3', severity: 'moderate', status: 'accepted', status_source: 'model', finding: "Scene One explains its own hinge: 'The clock insisted nothing had happened'." },
];
const rewritten: StageItem[] = [
  { ...previous[0], status: 'accepted', status_source: 'model', reason: 'Carries out what you already decided.' },
  { id: 'c2', severity: 'major', finding: "Resolved: no longer applies to Drafting v3. 'Minutes ago. Less.', the walk along Marrow Quay and sweeping before the find are gone." },
  previous[2],
  { id: 'c10', severity: 'moderate', status: 'accepted', status_source: 'model', finding: "The new exit contradicts the warmth's timing: 'The coats had already gone over the rise.'" },
];

describe('a review rewrite reads its carried findings again (L-479)', () => {
  it('the undecided major finding carried from the last version is read again; the one the rewrite added is not', () => {
    expect(findingsToRecheck(rewritten, previous).map((r) => r.id)).toEqual(['c1', 'c2', 'c3', 'c10']);
    // c10 is decided, so it is read as every decided finding is; an undecided new one would not be.
    const fresh = [...rewritten, { id: 'c12', severity: 'minor', finding: 'A new point about the text as it is now.' }];
    expect(findingsToRecheck(fresh, previous).map((r) => r.id)).not.toContain('c12');
    // With no earlier version, only decided findings are read, as before.
    expect(findingsToRecheck(rewritten, null).map((r) => r.id)).toEqual(['c1', 'c3', 'c10']);
  });

  it('a finding already set aside is not read again', () => {
    const aside = rewritten.map((r) => (r.id === 'c1' ? { ...r, superseded_by: 'No longer applies to Drafting v3: “on the slats where the crowd had been sitting”' } : r));
    expect(findingsToRecheck(aside, previous).map((r) => r.id)).not.toContain('c1');
  });

  it('set aside with the words that show it, the undecided major finding waits on nobody', () => {
    const c2 = rewritten[1];
    expect(isTriaged(c2, schema)).toBe(false);
    const aside = { ...c2, superseded_by: 'No longer applies to Drafting v3: “turned back to the bench, and there it was”' };
    expect(isTriaged(aside, schema)).toBe(true);
    const rows = rewritten.map((r) => (r.id === 'c2' ? aside : r));
    expect(openFindingRows(rows, schema)).toEqual([]);
  });
});
