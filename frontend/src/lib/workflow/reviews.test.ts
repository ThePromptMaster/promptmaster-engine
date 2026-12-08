import { describe, expect, it } from 'vitest';

import { newReviewToken, type ReviewRequest } from '@/lib/supabase/reviews';
import { reviewerLabel, reviewLink, reviewsForStage, reviewState, waitingReview } from './reviews';

/**
 * 28 Nov, Sean's emails 4 and 5 (L-348): one sender, one reviewer, one version. "If a newer draft is
 * saved while the review is open, the response should still land on the version the reviewer
 * actually saw." The row carries its version; these readers say who has it and what came back.
 */

const row = (over: Partial<ReviewRequest> = {}): ReviewRequest => ({
  id: 'r1', project_id: 'p', user_id: 'u', stage_id: 'committee', version_id: 'v3', version_number: 3,
  criterion_id: 'committee.approved', ask: 'decide', kind: 'review', open_to: 'link', reviewer_name: 'Dana Lee', reviewer_email: 'dana@example.com',
  message: '', token: 'x'.repeat(43), created_at: '2026-11-28T15:00:00Z', revoked_at: null, response: null,
  response_note: null, responder_name: null, responder_email: null, responded_at: null, ...over,
});

describe('review requests as the project reads them', () => {
  it('says where each one stands', () => {
    expect(reviewState(row())).toBe('waiting');
    expect(reviewState(row({ response: 'declined' }))).toBe('declined');
    expect(reviewState(row({ revoked_at: '2026-11-28T16:00:00Z' }))).toBe('withdrawn');
    expect(reviewState(row({ ask: 'view' }))).toBe('viewing');
  });
  it('a decide request still out is what Go’s approval stop names; an answered or withdrawn one is not', () => {
    expect(waitingReview([row()], 'committee.approved')?.id).toBe('r1');
    expect(waitingReview([row({ response: 'declined' })], 'committee.approved')).toBeNull();
    expect(waitingReview([row({ revoked_at: '2026-11-28T16:00:00Z' })], 'committee.approved')).toBeNull();
    expect(waitingReview([row({ ask: 'comment', criterion_id: null })], 'committee.approved')).toBeNull();
  });
  it('the link, the reviewer, and the stage’s requests newest first', () => {
    expect(reviewLink('https://www.promptmasterv1.com/', 'abc')).toBe('https://www.promptmasterv1.com/review/abc');
    expect(reviewerLabel(row())).toBe('Dana Lee (dana@example.com)');
    expect(reviewerLabel(row({ reviewer_name: '' }))).toBe('dana@example.com');
    const older = row({ id: 'r0', created_at: '2026-11-27T15:00:00Z' });
    expect(reviewsForStage([older, row(), row({ id: 'x', stage_id: 'memo' })], 'committee').map((r) => r.id)).toEqual(['r1', 'r0']);
  });
  it('a share link (L-484) is a version sent to read, never a review request on the stage', () => {
    const share = row({ id: 's1', kind: 'share', ask: 'view', criterion_id: null });
    expect(reviewsForStage([share, row()], 'committee').map((r) => r.id)).toEqual(['r1']);
    expect(waitingReview([share], 'committee.approved')).toBeNull();
  });
  it('a link token is long and random', () => {
    const a = newReviewToken();
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(newReviewToken()).not.toBe(a);
  });
});
