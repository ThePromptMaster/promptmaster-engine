/**
 * "Who has this?" (L-289, L-484). A review link PromptMaster made says the review's own state, never "recorded by you",
 * which is for something the person wrote down themselves (8 Dec, production pass on a three-stage notice).
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { SentRecord } from './sent-record';
import type { SharedRecord } from '@/lib/workflow/shared-versions';

const rec = (over: Partial<SharedRecord>): SharedRecord => ({
  recordId: 'r', stageId: 'draft_notice', versionId: 'dn2', versionNumber: 2, to: 'Maya (test) (maya@example.com)', on: '2026-12-08', at: '2026-12-08T03:42:48Z',
  how: 'review link', status: 'review', ...over,
});

function show(records: SharedRecord[], state: ReturnType<NonNullable<Parameters<typeof SentRecord>[0]['reviewStateOf']>>) {
  render(<SentRecord head={{ id: 'dn2', version_number: 2 }} records={records} behind={null} canRecord onRecord={async () => {}} onUndo={async () => {}} reviewStateOf={() => state} />);
}

describe('who has this, for a review link', () => {
  it('says the review is awaiting a response', () => {
    show([rec({})], 'waiting');
    // L-496 (9 Dec, a client's Lakeside): an unanswered link was copied for them, not sent: never "went to".
    expect(screen.getByText(/v2: review link copied for Maya \(test\).*· awaiting response/)).toBeInTheDocument();
    expect(screen.queryByText(/went to/)).toBeNull();
    expect(screen.queryByText(/recorded by you/)).toBeNull();
  });

  it('once the reviewer has answered, the version reads as theirs', () => {
    show([rec({})], 'commented');
    expect(screen.getByText(/v2 went to Maya \(test\).*· responded$/)).toBeInTheDocument();
  });

  it('says the reviewer approved, once they have', () => {
    show([rec({})], 'approved');
    expect(screen.getByText(/· approved$/)).toBeInTheDocument();
  });

  it('a review it cannot find still reads as a review link', () => {
    show([rec({})], null);
    expect(screen.getByText(/· review link$/)).toBeInTheDocument();
  });

  it('a record by hand still reads "recorded by you"', () => {
    show([rec({ how: 'printed', status: 'recorded', to: 'Front desk' })], null);
    expect(screen.getByText(/· recorded by you$/)).toBeInTheDocument();
  });

  it('lists everyone who has it, newest first, each with its own state', () => {
    show([rec({ recordId: 'a', how: 'copied', status: 'drafted', to: 'john@example.com', at: '2026-12-08T03:40:15Z' }), rec({ recordId: 'b' })], 'waiting');
    const lines = [...document.querySelectorAll('[data-sent-list] li')].map((li) => li.textContent);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/Maya.*awaiting response/);
    expect(lines[1]).toMatch(/john@example.com.*copied.*drafted/);
  });

  it('with a newer version, the others who have it are still listed under the correction (8 Dec)', () => {
    const behind = { stageId: 'draft_notice', sent: rec({ recordId: 's', how: 'Gmail (me@example.com)', status: 'sent', to: 'john@example.com', at: '2026-12-08T03:55:06Z' }), current: 3, changes: [] };
    render(
      <SentRecord head={{ id: 'dn3', version_number: 3 }} records={[rec({ recordId: 'b' }), behind.sent]} behind={behind as never} canRecord onRecord={async () => {}} onUndo={async () => {}} reviewStateOf={() => 'waiting'} />
    );
    expect(document.querySelector('[data-sent-behind]')?.textContent).toMatch(/john@example.com/);
    const others = [...document.querySelectorAll('[data-sent-others] li')].map((li) => li.textContent);
    expect(others).toHaveLength(1);
    expect(others[0]).toMatch(/v2: review link copied for Maya.*awaiting response/);
  });
});
