// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { lastSent, sentSuperseded, sharedPayload, sharedVersions, undoPayload } from './shared-versions';
import type { WorkflowEvent } from './types';

const at = (m: number) => `2026-11-26T10:${String(m).padStart(2, '0')}:00Z`;
const sent = (stage: string, recordId: string, versionId: string, n: number, to: string, extra: Record<string, unknown> = {}, m = 0): WorkflowEvent =>
  ({ type: 'version_shared', stage_id: stage, actor: 'user', created_at: at(m), payload: sharedPayload({ recordId, versionId, versionNumber: n, to, on: '2026-11-26', ...extra }) }) as WorkflowEvent;

describe('which version people already received (25 Nov, Sean; L-289)', () => {
  it('keeps each record, takes back an undone one, and knows the newest version sent', () => {
    const events = [
      sent('commitment', 'r1', 'c1', 1, 'Bayview Grocers', { how: 'email' }, 1),
      sent('commitment', 'r2', 'c1', 1, 'Dana Ruiz', {}, 2),
      { type: 'version_shared', stage_id: 'commitment', actor: 'user', created_at: at(3), payload: undoPayload({ recordId: 'r2', versionId: 'c1' }) } as WorkflowEvent,
      { type: 'stage_marked_complete', stage_id: 'commitment', actor: 'user', created_at: at(4) } as WorkflowEvent,
    ];
    const shared = sharedVersions(events);
    expect(shared.commitment.map((r) => [r.recordId, r.to, r.how ?? null])).toEqual([['r1', 'Bayview Grocers', 'email']]);
    expect(lastSent(shared.commitment)?.versionNumber).toBe(1);
  });

  it('says which stages\' readers have an older version, with what changed since', () => {
    const events = [sent('commitment', 'r1', 'c1', 1, 'Bayview Grocers'), sent('plan', 'r2', 'p2', 2, 'Operations team')];
    const versions = {
      commitment: [
        { id: 'c1', version_number: 1, change_summary: 'First draft.' },
        { id: 'c2', version_number: 2, change_summary: 'Switch date moved to March 30 after the delivery date changed.' },
      ],
      plan: [{ id: 'p1', version_number: 1, change_summary: null }, { id: 'p2', version_number: 2, change_summary: 'x' }],
    };
    const behind = sentSuperseded({ events, stageOrder: ['commitment', 'plan'], versions });
    expect(behind).toEqual([
      expect.objectContaining({ stageId: 'commitment', current: 2, changes: [{ version: 2, summary: 'Switch date moved to March 30 after the delivery date changed.' }] }),
    ]);
    expect(behind[0].sent.to).toBe('Bayview Grocers');
  });

  it('"keep the older version with them" on the current version means nothing is owed, until a newer one', () => {
    const keep = sent('commitment', 'r3', 'c2', 2, 'Bayview Grocers', { notSending: true, note: 'They keep v1.' }, 5);
    const events = [sent('commitment', 'r1', 'c1', 1, 'Bayview Grocers'), keep];
    const two = { commitment: [{ id: 'c1', version_number: 1, change_summary: '' }, { id: 'c2', version_number: 2, change_summary: 'moved' }] };
    expect(sentSuperseded({ events, stageOrder: ['commitment'], versions: two })).toEqual([]);
    expect(lastSent(sharedVersions(events).commitment)?.versionNumber).toBe(1);
    const three = { commitment: [...two.commitment, { id: 'c3', version_number: 3, change_summary: 'moved again' }] };
    expect(sentSuperseded({ events, stageOrder: ['commitment'], versions: three }).map((b) => b.current)).toEqual([3]);
  });

  it('the payload carries the version id the database asks for, and is clipped', () => {
    const p = sharedPayload({ recordId: 'r', versionId: 'v', versionNumber: 3, to: 'x'.repeat(300), on: '2026-11-26', how: '  email  ' });
    expect(p).toMatchObject({ record_id: 'r', version_id: 'v', version_number: 3, on: '2026-11-26', how: 'email' });
    expect((p.to as string).length).toBe(200);
    expect(undoPayload({ recordId: 'r', versionId: 'v' })).toEqual({ undoes: 'r', version_id: 'v' });
  });
});

describe('drafted, sent or recorded (L-484)', () => {
  it('a record says how it went: drafted from Copy or the email program, sent from PromptMaster with its message, recorded by hand', () => {
    const shared = sharedVersions([
      sent('draft_notice', 'r1', 'dn3', 3, 'Front desk', { how: 'by hand' }, 1),
      sent('draft_notice', 'r2', 'dn3', 3, 'maya@example.com', { status: 'drafted', how: 'copied', link: 'https://www.promptmasterv1.com/review/t1' }, 2),
      sent('draft_notice', 'r3', 'dn3', 3, 'maya@example.com', { status: 'sent', how: 'Gmail (me@example.com)', messageId: 'm-1', link: 'http://evil.example/x' }, 3),
    ]);
    expect(shared.draft_notice.map((r) => [r.recordId, r.status, r.link ?? null, r.messageId ?? null])).toEqual([
      ['r1', 'recorded', null, null],
      ['r2', 'drafted', 'https://www.promptmasterv1.com/review/t1', null],
      ['r3', 'sent', null, 'm-1'],
    ]);
    // A record by hand writes no status: the records before this change read the same.
    expect(sharedPayload({ recordId: 'r', versionId: 'v', versionNumber: 1, to: 'x', on: '2026-12-08', status: 'recorded' })).not.toHaveProperty('status');
  });
});

describe('a review link is the review, not a record by hand (8 Dec, production pass)', () => {
  it('reads "review" with its id; a link recorded before ids, by its "review link" way, reads the same', () => {
    const shared = sharedVersions([
      sent('draft_notice', 'r1', 'dn2', 2, 'Maya (test) (maya@example.com)', { how: 'review link' }, 1),
      sent('draft_notice', 'r2', 'dn2', 2, 'Sam (sam@example.com)', { how: 'review link', status: 'review', reviewId: 'rq-2' }, 2),
      sent('draft_notice', 'r3', 'dn2', 2, 'Front desk', { how: 'printed' }, 3),
    ]);
    expect(shared.draft_notice.map((r) => [r.recordId, r.status, r.reviewId ?? null])).toEqual([
      ['r1', 'review', null],
      ['r2', 'review', 'rq-2'],
      ['r3', 'recorded', null],
    ]);
  });
});

describe('a change line beside who has which version is the change itself (26 Nov production pass)', () => {
  it('drops the notes kept out of the document, and clips a long line', async () => {
    const { changeLine, CHANGE_LINE_MAX } = await import('./shared-versions');
    const note = 'Repaired after a change: the switch date is now Tuesday, March 30, 2027. — Kept out of the document, for you: - **Your approval and the new date.** You approved the version that gave March 16.';
    expect(changeLine(note)).toBe('Repaired after a change: the switch date is now Tuesday, March 30, 2027.');
    expect(changeLine('x'.repeat(400)).length).toBe(CHANGE_LINE_MAX);
    expect(changeLine(null)).toBe('');
  });
});

describe('several recipients (L-501)', () => {
  it('reads one person per line or semicolon, keeps a comma inside a name, and each once', async () => {
    const { recipientsOf } = await import('./shared-versions');
    expect(recipientsOf('Bayview Grocers, Dana Ruiz')).toEqual(['Bayview Grocers, Dana Ruiz']);
    expect(recipientsOf('Harbor Crew Hire\nJ. Ortiz; Pia\n harbor crew hire ')).toEqual(['Harbor Crew Hire', 'J. Ortiz', 'Pia']);
  });

  it('a batch id travels on the record and groups its people', async () => {
    const { sharedPayload, sharedVersions, inBatches } = await import('./shared-versions');
    const ev = (id: string, to: string, batch?: string) => ({
      type: 'version_shared', stage_id: 's', created_at: `2026-12-09T10:00:0${id}Z`,
      payload: sharedPayload({ recordId: id, versionId: 'v3', versionNumber: 3, to, on: '2026-12-09', how: 'email', batchId: batch }),
    });
    const recs = sharedVersions([ev('1', 'H', 'b'), ev('2', 'J', 'b'), ev('3', 'Solo')] as never).s;
    expect(recs.map((r) => r.batchId ?? null)).toEqual(['b', 'b', null]);
    expect(inBatches(recs).map((g) => g.map((r) => r.to))).toEqual([['H', 'J'], ['Solo']]);
  });
});
