import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QuestionQueue } from './question-queue';
import type { QueueEntry, QueueItem } from '@/lib/agent/user-queue';

/**
 * 12 Nov (a client): "If one answer clears three blockers, Go should ask once,
 * apply the answer everywhere it matters, and keep going."
 */
const item = (over: Partial<QueueItem>): QueueItem => ({ id: 'x', kind: 'carried', stageId: 'check', stageLabel: 'Coverage check', text: 't', holdsUp: [], blocksFinish: true, ...over });
const one = (i: QueueItem): QueueEntry => ({ key: i.id, items: [i], ...(i.choices ? { choices: i.choices } : {}) });
const approval = item({ id: 'a', kind: 'approval', stageId: 'options', stageLabel: 'Options A/B', text: 'I choose the recovery option', criterionId: 'options.choice', holdsUp: ['Options A/B', 'Final package'] });
const finding = item({ id: 'f', kind: 'finding', rowId: 'i2', text: 'Named lists are missing. — suggested change: Add them.' });
const carried = item({ id: 'c', rowId: 'i5', text: 'The no-absence assumption is untested.', note: 'No absences this week.' });
const kept = item({ id: 'k', kind: 'kept_question', stageId: 'brief', stageLabel: 'Brief', stepId: 'k1', text: 'Is one trainer enough?', blocksFinish: false, choices: ['Yes', 'No, two'] });

describe('the list of what else waits on the user', () => {
  it('shows each item with what it is, where, and what it holds up', () => {
    render(<QuestionQueue entries={[one(approval), one(finding), one(carried), one(kept)]} onAnswer={async () => undefined} />);
    expect(screen.getByText('Also waiting on you')).toBeTruthy();
    expect(screen.getByText(/1\. Approval on Options A\/B · holds up Options A\/B, Final package and the finish/)).toBeTruthy();
    expect(screen.getByText(/2\. Finding i2 on Coverage check · holds up the finish/)).toBeTruthy();
    expect(screen.getByText(/3\. Finding i5 on Coverage check, carried forward as unmet/)).toBeTruthy();
    expect(screen.getByText(/4\. Question kept for you from Brief/)).toBeTruthy();
    expect(screen.getByText('Your note on it: "No absences this week."')).toBeTruthy();
  });

  it('an approval with options is given by choosing one; without, by Approve', () => {
    const onAnswer = vi.fn(async () => undefined);
    const offers = { 'options.choice': { loading: false, question: '', options: [{ label: 'Option A: take the carrier', quote: 'q' }, { label: 'Option B: move two deadlines', quote: 'q' }] } };
    const { unmount } = render(<QuestionQueue entries={[one(approval)]} offers={offers} onAnswer={onAnswer} />);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Option B: move two deadlines' }));
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ key: 'a' }), { kind: 'choose', choice: 'Option B: move two deadlines' });
    unmount();
    render(<QuestionQueue entries={[one(approval)]} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'a' }), { kind: 'approve' });
  });

  it('a finding is accepted, or rejected with the reason typed', () => {
    const onAnswer = vi.fn(async () => undefined);
    render(<QuestionQueue entries={[one(finding)]} onAnswer={onAnswer} />);
    fireEvent.change(screen.getByLabelText('Why you reject it (optional)'), { target: { value: 'Counts are enough here.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ key: 'f' }), { kind: 'reject', reason: 'Counts are enough here.' });
  });

  it('a carried row is settled by saying so, or by an answer in words', () => {
    const onAnswer = vi.fn(async () => undefined);
    render(<QuestionQueue entries={[one(carried)]} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole('button', { name: 'It is settled' }));
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ key: 'c' }), { kind: 'settle' });
  });

  it('a kept question offers the answers it came with', () => {
    const onAnswer = vi.fn(async () => undefined);
    render(<QuestionQueue entries={[one(kept)]} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole('button', { name: 'No, two' }));
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ key: 'k' }), { kind: 'answer', text: 'No, two' });
  });

  it('items one answer settles are one question, and one answer goes to all of them', () => {
    const onAnswer = vi.fn(async () => undefined);
    const merged: QueueEntry = { key: 'c|k', items: [carried, kept], question: 'Are any absences expected that week?', choices: ['None', 'Yes'] };
    render(<QuestionQueue entries={[merged]} onAnswer={onAnswer} />);
    expect(screen.getByText('Are any absences expected that week?')).toBeTruthy();
    expect(screen.getByText(/One answer settles 2 things: Finding i5 on Coverage check, carried forward as unmet; Question kept for you from Brief/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'It is settled' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'None in any office.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    expect(onAnswer).toHaveBeenCalledWith(merged, { kind: 'answer', text: 'None in any office.' });
  });

  it('takes one answer at a time, and says when one could not be recorded', async () => {
    let fail: (e: Error) => void = () => {};
    const onAnswer = vi.fn(() => new Promise<void>((_, reject) => {
      fail = reject;
    }));
    render(<QuestionQueue entries={[one(carried), one(kept)]} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole('button', { name: 'It is settled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    fail(new Error('Could not save the table.'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not save the table.'));
  });

  it('shows nothing when nothing else is waiting', () => {
    const { container } = render(<QuestionQueue entries={[]} onAnswer={async () => undefined} />);
    expect(container.firstChild).toBeNull();
  });

  it('says what an answer was recorded for and did not settle', async () => {
    const merged: QueueEntry = { key: 'c|k', items: [carried, kept], question: 'Are any absences expected that week?', choices: ['None', 'I will confirm later'] };
    const onAnswer = vi.fn(async () => ({ open: [carried] }));
    render(<QuestionQueue entries={[merged]} onAnswer={onAnswer} />);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'I will confirm later' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(
      'Your answer is recorded. It does not settle this, which still waits for its own answer: Finding i5 on Coverage check, carried forward as unmet.'
    ));
    // An answer that settles all of it says nothing more.
    onAnswer.mockResolvedValueOnce({ open: [] });
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});

describe('findings that say they are resolved, accepted in one press (17 Nov, Sean)', () => {
  it('one button accepts each of them, and only them', async () => {
    const onAnswer = vi.fn(async () => undefined);
    const resolved = [
      one(item({ id: 'h1', kind: 'finding', rowId: 'h1', text: 'Resolved in consolidated manuscript v2, Section 1.' })),
      one(item({ id: 'h2', kind: 'finding', rowId: 'h2', text: 'Resolved in v2 text. Section 7 is additive.' })),
    ];
    render(<QuestionQueue entries={[...resolved, one(finding)]} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByText('Accept the 2 findings that say they are resolved'));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(2));
    expect(onAnswer.mock.calls.map((c) => (c as unknown as [QueueEntry, { kind: string }])[0].key)).toEqual(['h1', 'h2']);
    expect(onAnswer.mock.calls.every((c) => (c as unknown as [QueueEntry, { kind: string }])[1].kind === 'accept')).toBe(true);
  });
});

describe('an approval in the queue while an older version of its stage is open (3 Dec second pass)', () => {
  it('offers to open the current version instead of approving', async () => {
    const { render, screen, fireEvent } = await import('@testing-library/react');
    const { QuestionQueue } = await import('./question-queue');
    const item = { id: 'approval:s:c', kind: 'approval', stageId: 's', stageLabel: 'Schedule', text: 'I approve the schedule', criterionId: 's.approved', holdsUp: [] };
    const entry = { key: 'k', items: [item] };
    const onAnswer = vi.fn();
    const open = vi.fn();
    render(<QuestionQueue entries={[entry] as never} onAnswer={onAnswer} blockedFor={(id) => (id === 's' ? { label: 'You are reading v1. Open v2 to approve it', open } : null)} />);
    expect(screen.queryByRole('button', { name: /^Approve$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Open v2/ }));
    expect(open).toHaveBeenCalled();
    expect(onAnswer).not.toHaveBeenCalled();
  });
});

describe('an approval in the queue for a stage not on screen, or awaiting its recheck (L-437)', () => {
  it('takes the reviewer there and records nothing', async () => {
    const { render, screen, fireEvent } = await import('@testing-library/react');
    const { QuestionQueue } = await import('./question-queue');
    const item = { id: 'approval:count:c', kind: 'approval', stageId: 'count', stageLabel: 'Count', text: 'I confirm these counts match what I supplied.', criterionId: 'count.approved', holdsUp: [] };
    const onAnswer = vi.fn();
    const open = vi.fn();
    render(<QuestionQueue entries={[{ key: 'k', items: [item] }] as never} onAnswer={onAnswer} blockedFor={() => ({ label: 'Open Count v3 to approve it', open })} />);
    expect(screen.queryByRole('button', { name: /^Approve$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Count v3 to approve it' }));
    expect(open).toHaveBeenCalled();
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
