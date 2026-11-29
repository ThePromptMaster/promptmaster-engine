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
