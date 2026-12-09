/**
 * L-484 (8 Dec, production pass): a link open only to the invited account tells another account nothing of the
 * project, not even its title; a link sent with no note does not speak of "the note above".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import type { OpenedReview } from '@/lib/supabase/reviews';

const opened = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/lib/supabase/reviews', () => ({ openReview: vi.fn(async () => opened.value), respondToReview: vi.fn() }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { id: 'u', is_anonymous: false, email: 'john@example.com' }, loading: false }) }));

import { ReviewPage } from './review-page';

const shared: OpenedReview = {
  project_title: 'Willow Room opening notice', stage_label: 'Draft notice', approval: null, version_number: 2, saved_at: '2026-12-08T03:00:00Z',
  content: 'The Willow Room opens at 11:45 a.m. on Saturday.', ask: 'view', kind: 'share', open_to: 'link', restricted: false, message: '',
  reviewer_name: 'John (test)', invited_email: null, sent_at: '2026-12-08T03:39:56Z', revoked: false, response: null, response_note: null, responder_name: null, responded_at: null,
} as OpenedReview;

beforeEach(() => { opened.value = null; });

describe('the page a shared or review link opens', () => {
  it('a version shared with no note says only that nothing else of the project is shown', async () => {
    opened.value = shared;
    render(<ReviewPage token={'t'.repeat(43)} />);
    expect(await screen.findByText('The Willow Room opens at 11:45 a.m. on Saturday.')).toBeInTheDocument();
    expect(screen.getByText('You see this version, and nothing else of the project.')).toBeInTheDocument();
    expect(screen.queryByText(/the note above/)).toBeNull();
  });

  it('says when a newer version was saved after the link was sent, and that the answer stays on this one (L-496)', async () => {
    opened.value = { ...shared, ask: 'comment', kind: 'review', current_version_number: 3 };
    render(<ReviewPage token={'t'.repeat(43)} />);
    expect(await screen.findByText('A newer version, v3, has been saved since this link was sent. You are reviewing v2, and your answer stays on v2.')).toBeInTheDocument();
  });

  it('says nothing of a newer version when the link is still the current one', async () => {
    opened.value = { ...shared, current_version_number: 2 };
    render(<ReviewPage token={'t'.repeat(43)} />);
    await screen.findByText('The Willow Room opens at 11:45 a.m. on Saturday.');
    expect(document.querySelector('[data-review-newer]')).toBeNull();
  });

  it('an invited link opened by another account shows whose it is and no title, stage or text', async () => {
    opened.value = { ...shared, project_title: null, stage_label: null, saved_at: null, content: null, reviewer_name: null, open_to: 'invited', restricted: true, invited_email: 'm***@example.com' };
    render(<ReviewPage token={'t'.repeat(43)} />);
    expect(await screen.findByText(/This link opens only for m\*\*\*@example.com, signed in/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Willow|Draft notice|11:45/);
    // No header of empty parts (" ·  · version 2").
    expect(document.body.textContent).not.toMatch(/·/);
  });
});
