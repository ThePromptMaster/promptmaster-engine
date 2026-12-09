import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { ReviewRequests } from './review-requests';

describe('the review button is not named by a bare version (E2E, 29 Nov)', () => {
  it('reads "Send v2 for review" but is named "Send version 2 for review"', () => {
    render(<ReviewRequests head={{ id: 'v', version_number: 2 }} approvals={[]} rows={[]} canSend onCreate={async () => { throw new Error('x'); }} onRevoke={async () => {}} />);
    expect(screen.getByText('Send v2 for review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send version 2 for review' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /\bv2\b/ })).toHaveLength(0);
  });
});

describe('who can open it, said where the link is made (8 Dec, production pass)', () => {
  it('with "only the invited email" chosen, the note under the form no longer says anyone with the link reads it', async () => {
    const { fireEvent } = await import('@testing-library/react');
    render(<ReviewRequests head={{ id: 'v', version_number: 2 }} approvals={[]} rows={[]} canSend onCreate={async () => { throw new Error('x'); }} onRevoke={async () => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send version 2 for review' }));
    expect(document.querySelector('[data-review-link-note]')!.textContent).toMatch(/^Anyone with the link reads only this version/);
    const email = screen.getByLabelText(/Their email/) as HTMLInputElement;
    fireEvent.change(email, { target: { value: 'maya@example.com' } });
    fireEvent.click(document.querySelector('[data-review-open-invited]')!);
    expect(document.querySelector('[data-review-link-note]')!.textContent).toBe('Only maya@example.com, signed in, can open it, and reads only this version and your note.');
  });
});

// L-496 (9 Dec, a client's Lakeside): the link was sent for v2, v3 was saved, and the reviewer answered on v2 with
// nothing on either side saying so. The owner's list says which version was current when the answer came.
describe('an answer given after a newer version was saved', () => {
  const row = {
    id: 'r1', project_id: 'p', user_id: 'u', stage_id: 'plan', version_id: 'v2', version_number: 2, criterion_id: null, ask: 'comment', kind: 'review', open_to: 'link',
    reviewer_name: 'Maya', reviewer_email: null, message: '', token: 't'.repeat(43), created_at: '2026-12-09T10:00:00Z', revoked_at: null,
    response: 'commented', response_note: 'Fine by me.', responder_name: 'Maya', responder_email: null, responded_at: '2026-12-09T11:00:00Z',
  } as unknown as Parameters<typeof ReviewRequests>[0]['rows'][number];

  it('reads "answered on v2 while v3 was current" from the answer event', () => {
    render(<ReviewRequests head={{ id: 'v3', version_number: 3 }} approvals={[]} rows={[row]} canSend onCreate={async () => row} onRevoke={async () => {}} answeredWhile={{ r1: 3 }} />);
    expect(screen.getByText('Answered on v2 while v3 was current; the answer stays on v2.')).toBeInTheDocument();
  });

  it('an answer on the version that was current then says only that a newer one exists now', () => {
    render(<ReviewRequests head={{ id: 'v3', version_number: 3 }} approvals={[]} rows={[row]} canSend onCreate={async () => row} onRevoke={async () => {}} answeredWhile={{ r1: 2 }} />);
    expect(document.querySelector('[data-review-answered-older]')).toBeNull();
  });

  it('copying a link tells the page, so the version is recorded as given then and not when the link was made', async () => {
    const { fireEvent, waitFor } = await import('@testing-library/react');
    Object.assign(navigator, { clipboard: { writeText: async () => {} } });
    const copied: string[] = [];
    const open = { ...row, response: null, responded_at: null, response_note: null } as typeof row;
    render(<ReviewRequests head={{ id: 'v2', version_number: 2 }} approvals={[]} rows={[open]} canSend onCreate={async () => open} onRevoke={async () => {}} onCopied={(r) => copied.push(r.id)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(copied).toEqual(['r1']));
  });
});

describe('several reviewers in one press (L-501)', () => {
  it('makes one link each, copies them together with whose each is, and records each as given', async () => {
    const { fireEvent, waitFor } = await import('@testing-library/react');
    const written: string[] = [];
    Object.assign(navigator, { clipboard: { writeText: async (s: string) => { written.push(s); } } });
    const made: unknown[] = [];
    const copied: string[] = [];
    const onCreate = async (input: { reviewerName: string; reviewerEmail: string | null }) => {
      const r = { id: `r${made.length + 1}`, token: `t${made.length + 1}`.padEnd(43, 'x'), version_number: 2, reviewer_name: input.reviewerName, reviewer_email: input.reviewerEmail, ask: 'comment', response: null, revoked_at: null, created_at: '2026-12-09T10:00:00Z' };
      made.push(input);
      return r as never;
    };
    render(<ReviewRequests head={{ id: 'v2', version_number: 2 }} approvals={[]} rows={[]} canSend onCreate={onCreate} onRevoke={async () => {}} onCopied={(r) => copied.push(r.id)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send version 2 for review' }));
    fireEvent.change(screen.getAllByLabelText("Reviewer's name")[0], { target: { value: 'Dana' } });
    fireEvent.click(document.querySelector('[data-review-add-other]')!);
    fireEvent.change(screen.getAllByLabelText("Reviewer's name")[1], { target: { value: 'Lee' } });
    expect(screen.getByText('Each reviewer gets a link of their own, and each answer is theirs.')).toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-review-create]')!);
    await waitFor(() => expect(copied).toEqual(['r1', 'r2']));
    expect(made.map((m) => (m as { reviewerName: string }).reviewerName)).toEqual(['Dana', 'Lee']);
    expect(written[0].split('\n')).toEqual([expect.stringMatching(/^Dana: .*\/review\/t1/), expect.stringMatching(/^Lee: .*\/review\/t2/)]);
  });
});

describe('the button counts the links (production pass, 9 Dec)', () => {
  it('reads "Make 2 links" once a second reviewer is named', async () => {
    const { fireEvent } = await import('@testing-library/react');
    render(<ReviewRequests head={{ id: 'v2', version_number: 2 }} approvals={[]} rows={[]} canSend onCreate={async () => ({}) as never} onRevoke={async () => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send version 2 for review' }));
    expect(document.querySelector('[data-review-create]')!.textContent).toBe('Make the link');
    fireEvent.click(document.querySelector('[data-review-add-other]')!);
    expect(document.querySelector('[data-review-create]')!.textContent).toBe('Make the link');
    fireEvent.change(screen.getAllByLabelText("Reviewer's name")[1], { target: { value: 'Lee' } });
    expect(document.querySelector('[data-review-create]')!.textContent).toBe('Make 2 links');
  });
});
