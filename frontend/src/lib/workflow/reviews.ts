/**
 * Review requests as the project reads them (28 Nov, Sean's emails 4 and 5; L-348). Pure.
 *
 * "Inside the project, I'd want to see who has the review, whether they responded, and which
 * version their decision applies to. If we revise the draft, the old link should still identify
 * the version it was sent for."
 */

import type { ReviewRequest } from '@/lib/supabase/reviews';

export type ReviewState = 'waiting' | 'approved' | 'declined' | 'commented' | 'withdrawn' | 'viewing';

export function reviewState(r: Pick<ReviewRequest, 'revoked_at' | 'response' | 'ask'>): ReviewState {
  if (r.response) return r.response;
  if (r.revoked_at) return 'withdrawn';
  return r.ask === 'view' ? 'viewing' : 'waiting';
}

/** The link the reviewer opens. */
export function reviewLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}/review/${encodeURIComponent(token)}`;
}

/** The requests for one stage, newest first. */
export function reviewsForStage(rows: readonly ReviewRequest[], stageId: string): ReviewRequest[] {
  // A share link asks nothing: it is listed with who has which version, not with the reviews (L-484).
  return rows.filter((r) => r.stage_id === stageId && (r.kind ?? 'review') === 'review').sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/**
 * A decide request still waiting on this approval: Go's approval stop says who has it and on which
 * version, instead of asking as if nobody had been asked (Sean: "Go should stop asking for approval
 * on that version").
 */
export function waitingReview(rows: readonly ReviewRequest[], criterionId: string): ReviewRequest | null {
  return rows.filter((r) => r.ask === 'decide' && r.criterion_id === criterionId && !r.response && !r.revoked_at).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

/** "Dana Lee <dana@…>" or the name alone; the email when no name was given. */
export function reviewerLabel(r: Pick<ReviewRequest, 'reviewer_name' | 'reviewer_email'>): string {
  const name = r.reviewer_name.trim();
  if (name && r.reviewer_email) return `${name} (${r.reviewer_email})`;
  return name || r.reviewer_email || '';
}
