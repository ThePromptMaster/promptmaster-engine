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
