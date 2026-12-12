/**
 * L-484, the client's 6 Dec emails 11 and 12 (Willow Room): what a message sent with one version may say. The
 * approvals are read from the record for that exact version, a later approval that covered it counts only while it
 * stands, and a correction starts from the version the recipient was recorded as having.
 */
import { describe, expect, it } from 'vitest';

import { approvalsOn, approvedEarlier, changesBetween, mailtoHref, oneAddress, pendingOn, receivedBefore, saysInternal } from './share-message';
import type { SharedRecord } from './shared-versions';

const draft = {
  id: 'draft_notice',
  label: 'Draft notice',
  exit_criteria: [{ id: 'draft_notice.ok', label: 'I approve the current draft of the notice', check: 'manual' as const }],
};
const human = {
  id: 'human_approval',
  exit_criteria: [{ id: 'human_approval.ok', label: 'I approve Draft notice v3 for the final handoff', check: 'manual' as const }],
};
const labels: Record<string, string> = { draft_notice: 'Draft notice', human_approval: 'Human approval' };
const stageLabel = (id: string) => labels[id] ?? id;
const versionNumber = (_s: string, v: string) => ({ dn3: 3, dn4: 4, ha3: 3 } as Record<string, number>)[v] ?? null;
const covering = {
  type: 'approval_given' as const,
  stage_id: 'human_approval',
  payload: { criterion_id: 'human_approval.ok', version_id: 'ha3', covers: [{ stage_id: 'draft_notice', version_id: 'dn3', version_number: 3 }], check_id: 'c1' },
};

describe('approvalsOn', () => {
  it('a tick on this exact version is an approval of it, by you', () => {
    const project = { manual_checks: { 'draft_notice.ok': true }, manual_check_versions: { 'draft_notice.ok': 'dn3' } };
    expect(approvalsOn({ stage: draft, version: { id: 'dn3', version_number: 3 }, project, events: [], stages: [draft, human], versionNumber, stageLabel, you: 'you' })).toEqual([
      { record: 'Draft notice v3', approval: 'I approve the current draft of the notice', by: 'you' },
    ]);
  });

  it("a routine approval Go gave is Go's, never the user's (12 Dec hand pass, L-517)", () => {
    const project = { manual_checks: { 'draft_notice.ok': true }, manual_check_versions: { 'draft_notice.ok': 'dn3' } };
    const committed = [{ type: 'criterion_committed' as const, stage_id: 'draft_notice', actor: 'system', payload: { criterion_id: 'draft_notice.ok', evidence_version_id: 'dn3' } }];
    const input = { stage: draft, version: { id: 'dn3', version_number: 3 }, project, stages: [draft, human], versionNumber, stageLabel, you: 'you', go: 'Go (routine)' };
    expect(approvalsOn({ ...input, events: committed })[0].by).toBe('Go (routine)');
    // The user's own approval of that version after Go's is the user's.
    const mine = [...committed, { type: 'approval_given' as const, stage_id: 'draft_notice', actor: 'user', payload: { criterion_id: 'draft_notice.ok', version_id: 'dn3' } }];
    expect(approvalsOn({ ...input, events: mine })[0].by).toBe('you');
    // A tick with no record of who gave it stays the user's.
    expect(approvalsOn({ ...input, events: [] })[0].by).toBe('you');
  });

  it('a tick on v3 is not an approval of v4', () => {
    const project = { manual_checks: { 'draft_notice.ok': true }, manual_check_versions: { 'draft_notice.ok': 'dn3' } };
    expect(approvalsOn({ stage: draft, version: { id: 'dn4', version_number: 4 }, project, events: [], stages: [draft, human], versionNumber, stageLabel, you: 'you' })).toEqual([]);
  });

  it('Human approval v3, which covered Draft notice v3, is shown as given through it', () => {
    const project = { manual_checks: { 'human_approval.ok': true }, manual_check_versions: { 'human_approval.ok': 'ha3' } };
    expect(approvalsOn({ stage: draft, version: { id: 'dn3', version_number: 3 }, project, events: [covering], stages: [draft, human], versionNumber, stageLabel, you: 'you' })).toEqual([
      { record: 'Draft notice v3', approval: 'I approve Draft notice v3 for the final handoff', by: 'you', through: 'Human approval v3' },
    ]);
  });

  it('a covering approval that no longer stands (unticked, or moved to a later version) is not stated', () => {
    const gone = { manual_checks: { 'human_approval.ok': false }, manual_check_versions: { 'human_approval.ok': 'ha3' } };
    const moved = { manual_checks: { 'human_approval.ok': true }, manual_check_versions: { 'human_approval.ok': 'ha4' } };
    for (const project of [gone, moved]) {
      expect(approvalsOn({ stage: draft, version: { id: 'dn3', version_number: 3 }, project, events: [covering], stages: [draft, human], versionNumber, stageLabel, you: 'you' })).toEqual([]);
    }
  });

  it('pendingOn names the approval not given on this version; approvedEarlier names where it is', () => {
    const project = { manual_checks: { 'draft_notice.ok': true }, manual_check_versions: { 'draft_notice.ok': 'dn3' } };
    expect(pendingOn({ stage: draft, version: { id: 'dn4' }, project, stageLabel, notYet: 'not given yet' })).toEqual([
      'Draft notice: "I approve the current draft of the notice" — not given yet',
    ]);
    expect(approvedEarlier(draft, { id: 'dn4' }, project, [{ id: 'dn3', version_number: 3 }, { id: 'dn4', version_number: 4 }])).toBe(3);
    expect(approvedEarlier(draft, { id: 'dn3' }, project, [{ id: 'dn3', version_number: 3 }])).toBeNull();
  });
});

describe('a correction', () => {
  const sent = (n: number, to: string, on: string): SharedRecord => ({
    recordId: `r${n}`, stageId: 'draft_notice', versionId: `dn${n}`, versionNumber: n, to, on, at: `${on}T10:00:00Z`, status: 'sent',
  });

  it('starts from the last version recorded as sent before this one, and lists what changed since', () => {
    const had = receivedBefore([sent(2, 'Front desk', '2026-12-06'), sent(3, 'maya@example.com', '2026-12-07')], 4);
    expect(had?.versionNumber).toBe(3);
    expect(receivedBefore([sent(4, 'x', '2026-12-08')], 4)).toBeNull();
    const versions = [
      { id: 'dn3', version_number: 3, change_summary: 'Opening time 11:45 a.m.' },
      { id: 'dn4', version_number: 4, change_summary: 'Opening moved to 12:15 p.m.' },
    ];
    expect(changesBetween(versions, 3, 4)).toEqual(['v4: Opening moved to 12:15 p.m.']);
  });

  it('a hand edit, whose note says only "Edited by hand", is listed by the lines that differ (8 Dec, production pass)', () => {
    const v2 = 'Internal notice\n\nThe Willow Room opens at 11:45 a.m. on Saturday.\n\nPlease do not share it outside the organisation.';
    const v3 = 'Internal notice\n\nThe Willow Room opens at 11:45 a.m. on Saturday.\n\nPlease do not share it outside the organisation. Use the east entrance on the day.';
    const versions = [
      { id: 'dn2', version_number: 2, change_summary: null, content: v2 },
      { id: 'dn3', version_number: 3, change_summary: 'Edited by hand', content: v3 },
    ];
    expect(changesBetween(versions, 2, 3)).toEqual([
      'v3: Edited by hand',
      'Since v2, taken out: "Please do not share it outside the organisation."',
      'Since v2, added: "Please do not share it outside the organisation. Use the east entrance on the day."',
    ]);
    // The same text again lists nothing of its own.
    expect(changesBetween([{ ...versions[0] }, { ...versions[1], content: v2 }], 2, 3)).toEqual(['v3: Edited by hand']);
  });
});

describe('how it travels', () => {
  it('mailto fills one address, the subject and the body, and sends nothing', () => {
    const href = mailtoHref('maya@example.com, other@example.com', 'Willow Room: opening 11:45', 'Hi Maya,\nThe room opens at 11:45 a.m. & not 9:00.');
    expect(href.startsWith('mailto:maya@example.com?subject=')).toBe(true);
    expect(href).toContain(encodeURIComponent('& not 9:00'));
    expect(href).not.toContain('other@example.com');
  });

  it('one address only, and the brief saying "internal" warns', () => {
    expect(oneAddress(' Maya@Example.com ')).toBe('maya@example.com');
    expect(oneAddress('maya@example.com, b@example.com')).toBeNull();
    expect(saysInternal({ objective: 'Prepare an internal Willow Room opening notice.', audience: '', constraints: '' })).toBe(true);
    expect(saysInternal({ objective: 'A notice for guests.', audience: 'Guests', constraints: '' })).toBe(false);
  });
});
