import { describe, expect, it } from 'vitest';

import type { ProjectFact } from '@/types/project';
import { outdatedRecord } from './outdated';

const fact = (id: string, statement: string, created_at: string): ProjectFact => ({ id, statement, created_at, kind: 'fact', retired_at: null }) as unknown as ProjectFact;
const template = { stages: [{ id: 'brief' }, { id: 'drafts' }, { id: 'pack' }] } as never;

// 28 Nov (Sean, Quartz; L-340): Brief v5 restated Q1–Q8 and said the Annex move was not approved;
// Q9 and Q10 came after it, and Final pack v10 carried them.
describe('a finished record a later decision in its series made out of date', () => {
  const bundles = {
    brief: { versions: [{ version_number: 5, created_at: '2026-11-28T06:56:00Z', content: 'Decisions Q1–Q8. Moving the launch there is not approved (Q7, Q8).' }] },
    drafts: { versions: [{ version_number: 4, created_at: '2026-11-28T07:00:00Z', content: 'Schedule and handoff.' }] },
    pack: { versions: [{ version_number: 10, created_at: '2026-11-28T07:12:00Z', content: 'Q9 authorised nine bundles; Q10: none bought, purchasing blocked. Annex is approved for planning only (Q8).' }] },
  };
  const facts = [
    fact('f8', 'Simulated Dec 7, Q8: Director confirms Annex as venue for planning only.', '2026-11-28T06:55:54Z'),
    fact('f9', 'Simulated Dec 8, Q9. The director authorizes purchasing exactly nine replacement bundles at $40 each.', '2026-11-28T07:05:10Z'),
    fact('f10', 'Simulated Dec 10, Q10. No bundles were bought by 5 p.m. Dec 9.', '2026-11-28T07:09:19Z'),
  ];
  const state = { stages: { brief: { status: 'complete' }, drafts: { status: 'complete' }, pack: { status: 'complete' } } } as never;

  it('names the newer decisions, newest first, and the record that carries them', () => {
    const out = outdatedRecord({ template, state, bundles, facts, stageId: 'brief' });
    expect(out?.version).toBe(5);
    expect(out?.later.map((l) => l.ids)).toEqual([['Q10'], ['Q9']]);
    expect(out?.later[0].factId).toBe('f10');
    expect(out?.carriedBy).toEqual({ stageId: 'pack', version: 10 });
  });

  it('a finished record that keeps no series, or carries the decision, is not out of date', () => {
    expect(outdatedRecord({ template, state, bundles, facts, stageId: 'drafts' })).toBeNull();
    expect(outdatedRecord({ template, state, bundles, facts, stageId: 'pack' })).toBeNull();
  });
});

// Helix Alder: the brief waits for its recheck at v1, and D7 is the newest fact; nothing carries it yet.
describe('a record waiting for its recheck', () => {
  it('lists what was recorded after its version that it does not carry', () => {
    const bundles = { brief: { versions: [{ version_number: 1, created_at: '2026-11-28T07:27:39Z', content: 'Packet P1, List A only. Range $210k–$240k internal.' }] } };
    const facts = [
      fact('a', 'Packet P1 is authorized for List A only.', '2026-11-28T07:27:12Z'),
      fact('b', 'D5: Director restores Milwaukee relocation. P4 for List A and P5 for List B.', '2026-11-28T07:30:20Z'),
      fact('c', 'D7: The director withdraws D6 effective immediately.', '2026-11-28T07:31:21Z'),
    ];
    const state = { stages: { brief: { status: 'stale', stale: { since: '2026-11-28T07:28:43Z', reason: 'x' } } } } as never;
    const out = outdatedRecord({ template, state, bundles, facts, stageId: 'brief' });
    expect(out?.later.map((l) => l.factId)).toEqual(['c', 'b']);
    expect(out?.carriedBy).toBeNull();
  });
});

// L-483, Phase 7 hand pass: the Parking note waited for its recheck only because the Staff briefing was saved again.
// The opening time moved from 9:00 to 11:45 a.m., and the note, which never gave a time, read "Outdated".
describe('a waiting record and a change to something it never said', () => {
  const t = { stages: [{ id: 'staff_briefing' }, { id: 'parking_note' }] } as never;
  const bundles = {
    staff_briefing: { versions: [{ version_number: 4, created_at: '2026-12-08T03:01:45Z', content: 'The Willow Room opens at 11:45 a.m. this Saturday, December 12, 2026.' }] },
    parking_note: { versions: [{ version_number: 1, created_at: '2026-12-08T02:57:53Z', content: 'This note is for Willow Room staff working this Saturday, December 12, 2026. Staff parking location: to confirm.' }] },
  };
  const old = { ...fact('f1', 'The Willow Room opens at 9:00 a.m. on Saturday.', '2026-12-08T02:58:40Z'), retired_at: '2026-12-08T02:59:49Z' } as ProjectFact;
  const now = { ...fact('f2', 'The Willow Room opens at 11:45 a.m. on Saturday.', '2026-12-08T02:59:49Z'), supersedes: 'f1' } as ProjectFact;
  const state = { stages: { staff_briefing: { status: 'complete' }, parking_note: { status: 'stale' } } } as never;

  it('is not outdated by it', () => {
    expect(outdatedRecord({ template: t, state, bundles, facts: [old, now], stageId: 'parking_note' })).toBeNull();
  });

  it('a record that stated the replaced value still is', () => {
    const stated = { ...bundles, parking_note: { versions: [{ version_number: 1, created_at: '2026-12-08T02:57:53Z', content: 'Park by 8:30; the room opens at 9:00 a.m. on Saturday.' }] } };
    expect(outdatedRecord({ template: t, state, bundles: stated, facts: [old, now], stageId: 'parking_note' })?.later[0].factId).toBe('f2');
  });
});
