'use client';

/**
 * What a reviewer sees (28 Nov, Sean's emails 4 and 5; L-348): "The link opens the exact version
 * they were invited to see, with a short explanation and the action we're asking for. A client
 * should only see the material and comments we deliberately shared with them." The version's text
 * as it was sent, the sender's note, and the answer asked for; nothing else of the project.
 */

import { useCallback, useEffect, useState } from 'react';

import { MarkdownOutput } from '@/components/shared/markdown-output';
import { useAuth } from '@/hooks/use-auth';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { openReview, respondToReview, type OpenedReview, type ReviewResponse } from '@/lib/supabase/reviews';

export function ReviewPage({ token }: { token: string }) {
  const t = useT();
  const locale = useLocale();
  const { user, loading: authLoading } = useAuth();
  const [review, setReview] = useState<OpenedReview | null | undefined>(undefined);
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await openReview(token);
      setReview(r);
      if (r && !name) setName(r.reviewer_name ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setReview(null);
    }
  }, [token, name]);

  useEffect(() => {
    void load();
    // Read once per link; `load` changes as the name is typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const day = (iso: string | null | undefined) => {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
    } catch {
      return iso.slice(0, 10);
    }
  };

  const answer = async (decision: ReviewResponse) => {
    setBusy(true);
    setError(null);
    try {
      await respondToReview(token, decision, note.trim(), name.trim());
      await load();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (review === undefined) {
    return <main className="mx-auto w-full max-w-[720px] px-4 py-10 text-body text-[var(--on-surface-variant)]">{t('rvp.loading')}</main>;
  }
  if (review === null) {
    return (
      <main className="mx-auto w-full max-w-[720px] px-4 py-10">
        <p className="text-body text-[var(--on-surface)]">{t('rvp.missing')}</p>
        {error && <p role="alert" className="mt-2 text-label text-[var(--pm-tertiary)]">{error}</p>}
      </main>
    );
  }

  const heading = t('rvp.from', { project: review.project_title || '', stage: review.stage_label || '', version: review.version_number });
  const asked =
    review.kind === 'share'
      ? t('rvp.shared')
      : review.ask === 'decide' ? t('rvp.askDecide', { approval: review.approval || '' }) : review.ask === 'comment' ? t('rvp.askComment') : t('rvp.askView');
  const responseWord = review.response ? t(`rv.state.${review.response}` as const) : '';
  const signInHref = `/auth/login?next=${encodeURIComponent(`/review/${encodeURIComponent(token)}`)}`;

  return (
    <main data-review-page className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6 sm:py-12">
      {/* An invited link tells another account nothing of the project, not even its title (8 Dec, L-484). */}
      {review.project_title && <p className="text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{heading}</p>}
      {review.revoked ? (
        <p data-review-withdrawn className="mt-4 text-title text-[var(--on-surface)]">{t('rvp.withdrawn')}</p>
      ) : review.restricted ? (
        // Open only to the invited account (L-484): nothing of the document until that account signs in.
        <section data-review-restricted className="mt-4">
          <p className="text-title text-[var(--on-surface)]">{t('rvp.restricted', { email: review.invited_email || '' })}</p>
          {authLoading ? null : user && !user.is_anonymous ? (
            <p className="mt-2 text-body text-[var(--on-surface-variant)]">{t('rvp.restrictedOther', { email: review.invited_email || '' })}</p>
          ) : (
            <a href={signInHref} data-review-sign-in className="mt-3 inline-block rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)]">
              {t('rvp.signIn')}
            </a>
          )}
        </section>
      ) : (
        <>
          <h1 className="mt-2 text-headline text-[var(--on-surface)]">{asked}</h1>
          {review.saved_at && <p className="mt-1 text-label text-[var(--on-surface-variant)]">{t('rvp.saved', { date: day(review.saved_at) })}</p>}
          <p data-review-always className="mt-1 text-label text-[var(--on-surface-variant)]">{t('rvp.alwaysThis', { n: review.version_number })}</p>
          {/* A newer version was saved after the link was sent (L-496, a client's Lakeside: nothing said so). */}
          {(review.current_version_number ?? review.version_number) > review.version_number && (
            <p data-review-newer role="note" className="mt-2 rounded-lg bg-[var(--surface-container)] px-3 py-2 text-label text-[var(--on-surface)]">
              {t('rvp.newer', { n: review.version_number, current: review.current_version_number ?? review.version_number })}
            </p>
          )}
          {review.message && (
            <section className="mt-4 rounded-xl bg-[var(--surface-container-low)] px-4 py-3">
              <p className="text-label font-semibold text-[var(--on-surface)]">{t('rvp.note')}</p>
              <p className="mt-1 whitespace-pre-wrap text-body text-[var(--on-surface)]">{review.message}</p>
            </section>
          )}
          <article data-review-content className="mt-6 rounded-xl bg-[var(--surface-container-lowest)] px-5 py-4 shadow-sm">
            <MarkdownOutput content={review.content ?? ''} />
          </article>
          <p className="mt-2 text-label text-[var(--on-surface-variant)]">{review.message ? t('rvp.onlyThis') : t('rvp.onlyThisNoNote')}</p>

          {review.response ? (
            <p data-review-answered className="mt-6 text-title text-[var(--on-surface)]">
              {t('rvp.answered', { response: responseWord, who: review.responder_name || '', date: day(review.responded_at) })}
              {review.response_note ? <span className="mt-1 block text-body text-[var(--on-surface-variant)]">{`“${review.response_note}”`}</span> : null}
            </p>
          ) : review.ask === 'view' ? null : authLoading ? null : !user ? (
            <section className="mt-6">
              {review.invited_email && <p className="text-label text-[var(--on-surface-variant)]">{t('rvp.forEmail', { email: review.invited_email })}</p>}
              <a href={signInHref} data-review-sign-in className="mt-2 inline-block rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)]">
                {t('rvp.signIn')}
              </a>
              <p className="mt-2 text-label text-[var(--on-surface-variant)]">{t('rvp.signInWhy')}</p>
            </section>
          ) : (
            <section data-review-answer className="mt-6 space-y-3">
              {review.invited_email && <p className="text-label text-[var(--on-surface-variant)]">{t('rvp.forEmail', { email: review.invited_email })}</p>}
              <label className="block text-label text-[var(--on-surface-variant)]">
                {t('rvp.yourName')}
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} disabled={busy}
                  className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-body text-[var(--on-surface)]" />
              </label>
              <label className="block text-label text-[var(--on-surface-variant)]">
                {t('rvp.yourNote')}
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} disabled={busy}
                  className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)]" />
              </label>
              <div className="flex flex-wrap items-center gap-3">
                {review.ask === 'decide' ? (
                  <>
                    <button type="button" data-review-approve onClick={() => void answer('approved')} disabled={busy}
                      className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)] disabled:opacity-50">{t('rvp.approve')}</button>
                    <button type="button" data-review-decline onClick={() => void answer('declined')} disabled={busy}
                      className="rounded-lg bg-[var(--surface-container)] px-4 py-2 text-title text-[var(--on-surface)] disabled:opacity-50">{t('rvp.decline')}</button>
                  </>
                ) : (
                  <button type="button" data-review-comment onClick={() => void answer('commented')} disabled={busy || !note.trim()}
                    className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)] disabled:opacity-50">{t('rvp.comment')}</button>
                )}
              </div>
            </section>
          )}
        </>
      )}
      {error && <p role="alert" className="mt-3 text-label text-[var(--pm-tertiary)]">{error}</p>}
    </main>
  );
}
