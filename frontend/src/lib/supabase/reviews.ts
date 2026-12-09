import { createClient } from './client';
import { dbError } from './errors';

/**
 * One version sent to one reviewer, and their answer (28 Nov, Sean's emails 4 and 5; L-348).
 *
 * The owner makes and withdraws requests under RLS. The reviewer is someone else: they read the
 * request and answer it only through `review_open` and `review_respond`, which check the link's
 * token and write the answer onto the version they saw (migration `20261227000100`).
 */

export type ReviewAsk = 'decide' | 'comment' | 'view';
/** A review asks something of the reader; a share link only shows one exact version (L-484). */
export type ReviewKind = 'review' | 'share';
/** Who may open the link: anyone with it, or only the signed-in account the invite names (L-484). */
export type ReviewOpenTo = 'link' | 'invited';
export type ReviewResponse = 'approved' | 'declined' | 'commented';

export interface ReviewRequest {
  id: string;
  project_id: string;
  user_id: string;
  stage_id: string;
  version_id: string;
  version_number: number;
  criterion_id: string | null;
  ask: ReviewAsk;
  kind: ReviewKind;
  open_to: ReviewOpenTo;
  reviewer_name: string;
  reviewer_email: string | null;
  message: string;
  token: string;
  created_at: string;
  revoked_at: string | null;
  response: ReviewResponse | null;
  response_note: string | null;
  responder_name: string | null;
  responder_email: string | null;
  responded_at: string | null;
}

const COLUMNS =
  'id, project_id, user_id, stage_id, version_id, version_number, criterion_id, ask, kind, open_to, reviewer_name, reviewer_email, message, token, created_at, revoked_at, response, response_note, responder_name, responder_email, responded_at';

export async function listReviewRequests(projectId: string): Promise<ReviewRequest[]> {
  const supabase = createClient();
  const { data, error, status } = await supabase.from('review_requests').select(COLUMNS).eq('project_id', projectId).order('created_at', { ascending: true });
  if (error) throw dbError(error, status);
  return (data ?? []) as unknown as ReviewRequest[];
}

/** A long random token for the link: 32 bytes, base64url. */
export function newReviewToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createReviewRequest(
  project: { id: string; user_id: string },
  input: {
    stageId: string;
    versionId: string;
    criterionId: string | null;
    ask: ReviewAsk;
    reviewerName: string;
    reviewerEmail: string | null;
    message: string;
    /** 'share' only ever shows the version; it is asked nothing (L-484). */
    kind?: ReviewKind;
    /** 'invited' needs an email: only that signed-in account opens it. */
    openTo?: ReviewOpenTo;
    /** What the reviewer is shown beside the version: the database adds the version's text itself. */
    snapshot: { project_title: string; stage_label: string; approval: string };
  }
): Promise<ReviewRequest> {
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('review_requests')
    .insert({
      project_id: project.id,
      user_id: project.user_id,
      stage_id: input.stageId,
      version_id: input.versionId,
      criterion_id: input.ask === 'decide' ? input.criterionId : null,
      ask: input.kind === 'share' ? 'view' : input.ask,
      kind: input.kind ?? 'review',
      open_to: input.openTo === 'invited' && input.reviewerEmail?.trim() ? 'invited' : 'link',
      reviewer_name: input.reviewerName.trim().slice(0, 120),
      reviewer_email: input.reviewerEmail?.trim().toLowerCase() || null,
      message: input.message.trim().slice(0, 2000),
      snapshot: input.snapshot,
      token: newReviewToken(),
    })
    .select(COLUMNS)
    .single();
  if (error) throw dbError(error, status);
  return data as unknown as ReviewRequest;
}

export async function revokeReviewRequest(id: string): Promise<void> {
  const supabase = createClient();
  const { error, status } = await supabase.from('review_requests').update({ revoked_at: new Date().toISOString() }).eq('id', id);
  if (error) throw dbError(error, status);
}

/** What the link shows: the snapshot, the note and the ask; null when the link does not exist. */
export interface OpenedReview {
  project_title: string | null;
  stage_label: string | null;
  approval: string | null;
  version_number: number;
  /** The stage's current version as the link is opened (L-496): newer than `version_number` when one was saved since. */
  current_version_number?: number | null;
  saved_at: string | null;
  content: string | null;
  ask: ReviewAsk;
  kind?: ReviewKind;
  open_to?: ReviewOpenTo;
  /** Open only to the invited account, and this is not it: no text is shown. */
  restricted?: boolean;
  message: string;
  reviewer_name: string | null;
  invited_email: string | null;
  sent_at: string;
  revoked: boolean;
  response: ReviewResponse | null;
  response_note: string | null;
  responder_name: string | null;
  responded_at: string | null;
}

export async function openReview(token: string): Promise<OpenedReview | null> {
  const supabase = createClient();
  const { data, error, status } = await supabase.rpc('review_open', { p_token: token });
  if (error) throw dbError(error, status);
  return (data ?? null) as OpenedReview | null;
}

export async function respondToReview(token: string, decision: ReviewResponse, note: string, name: string): Promise<{ response: ReviewResponse; responder_name: string; version_number: number }> {
  const supabase = createClient();
  const { data, error, status } = await supabase.rpc('review_respond', { p_token: token, p_decision: decision, p_note: note, p_name: name });
  if (error) throw dbError(error, status);
  return data as { response: ReviewResponse; responder_name: string; version_number: number };
}
