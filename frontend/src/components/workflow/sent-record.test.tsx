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

// L-501 (the client, 8 Dec: "I believe you can only record one item … make it so you can record multiple people").
describe('several people on one version', () => {
  it('one press records each person once, in one batch', async () => {
    const { fireEvent, waitFor } = await import('@testing-library/react');
    const calls: { to: string; batchId?: string }[] = [];
    render(<SentRecord head={{ id: 'v3', version_number: 3 }} records={[]} behind={null} canRecord onRecord={async (i) => { calls.push(i); }} onUndo={async () => {}} />);
    fireEvent.click(document.querySelector('[data-sent-open]')!);
    fireEvent.change(screen.getByPlaceholderText(/Bayview Grocers/), { target: { value: 'Harbor Crew Hire\nJ. Ortiz\n\nharbor crew hire\nPia (Northwind)' } });
    expect(screen.getByText('3 people: one record each.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record it' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls.map((c) => c.to)).toEqual(['Harbor Crew Hire', 'J. Ortiz', 'Pia (Northwind)']);
    expect(new Set(calls.map((c) => c.batchId)).size).toBe(1);
    expect(calls[0].batchId).toBeTruthy();
  });

  it('a batch reads as one line, each person can be undone, all can be, and a second press undoes nothing more', async () => {
    const { fireEvent, waitFor } = await import('@testing-library/react');
    const batch = [
      rec({ recordId: 'a', to: 'Harbor Crew Hire', how: 'email', status: 'recorded', batchId: 'b1', versionNumber: 3, versionId: 'v3' }),
      rec({ recordId: 'b', to: 'J. Ortiz', how: 'email', status: 'recorded', batchId: 'b1', versionNumber: 3, versionId: 'v3' }),
      rec({ recordId: 'c', to: 'Pia', how: 'email', status: 'recorded', batchId: 'b1', versionNumber: 3, versionId: 'v3' }),
    ];
    let release: () => void = () => {};
    const undone: string[] = [];
    render(
      <SentRecord head={{ id: 'v3', version_number: 3 }} records={batch} behind={null} canRecord onRecord={async () => {}}
        onUndo={(r) => { undone.push(r.recordId); return new Promise<void>((ok) => { release = ok; }); }} />
    );
    expect(document.querySelector('[data-sent-batch]')!.textContent).toMatch(/v3 went to Harbor Crew Hire, J\. Ortiz,? and Pia/);
    expect(document.querySelector('[data-sent-another]')).not.toBeNull();
    const one = screen.getByRole('button', { name: 'Undo the record for J. Ortiz' });
    fireEvent.click(one);
    fireEvent.click(one);
    fireEvent.click(document.querySelector('[data-sent-undo-all]')!);
    expect(undone).toEqual(['b']);
    release();
    // J. Ortiz leaves the line once taken back; the others can be pressed again.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo the record for J. Ortiz' })).toBeNull());
    expect((screen.getByRole('button', { name: 'Undo the record for Pia' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

// Production pass, 9 Dec: presses that land before the page redraws undid J. Ortiz three times (seq 6, 7, 9), and a
// batch typed Harbor, Ortiz, Pia was listed Pia, Ortiz, Harbor.
describe('a batch on the page as it is used', () => {
  it('presses before a redraw undo each record once', async () => {
    const { act, waitFor } = await import('@testing-library/react');
    const batch = [
      rec({ recordId: 'a', to: 'Harbor Crew Hire', how: 'email', status: 'recorded', batchId: 'b1', versionNumber: 1, versionId: 'v1', at: '2026-12-09T19:33:11Z' }),
      rec({ recordId: 'b', to: 'J. Ortiz', how: 'email', status: 'recorded', batchId: 'b1', versionNumber: 1, versionId: 'v1', at: '2026-12-09T19:33:12Z' }),
      rec({ recordId: 'c', to: 'Pia (Northwind)', how: 'email', status: 'recorded', batchId: 'b1', versionNumber: 1, versionId: 'v1', at: '2026-12-09T19:33:13Z' }),
    ];
    const undone: string[] = [];
    render(<SentRecord head={{ id: 'v1', version_number: 1 }} records={batch} behind={null} canRecord onRecord={async () => {}} onUndo={async (r) => { undone.push(r.recordId); }} />);
    expect(document.querySelector('[data-sent-batch]')!.textContent).toMatch(/v1 went to Harbor Crew Hire, J\. Ortiz,? and Pia \(Northwind\)/);
    const one = screen.getByRole('button', { name: 'Undo the record for J. Ortiz' });
    await act(async () => {
      one.click();
      one.click();
      (document.querySelector('[data-sent-undo-all]') as HTMLButtonElement).click();
    });
    await waitFor(() => expect(undone).toEqual(['b']));
    await act(async () => {
      (document.querySelector('[data-sent-undo-all]') as HTMLButtonElement).click();
    });
    // Each record once, whatever was pressed: J. Ortiz is not undone a second time.
    await waitFor(() => expect(undone).toEqual(['b', 'a', 'c']));
  });
});

describe('a copied message is a draft, not a send (production pass, 9 Dec)', () => {
  it('reads "message drafted for", never "went to"', () => {
    render(<SentRecord head={{ id: 'v1', version_number: 1 }} records={[rec({ recordId: 'd', to: 'Dana Ruiz', how: 'copied', status: 'drafted', versionNumber: 1, versionId: 'v1' })]} behind={null} canRecord onRecord={async () => {}} onUndo={async () => {}} />);
    const line = document.querySelector('[data-sent-list]')!.textContent!;
    expect(line).toMatch(/v1: message drafted for Dana Ruiz on .* \(copied\)\. · drafted/);
    expect(line).not.toMatch(/went to/);
  });
});
