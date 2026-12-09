'use client';

/**
 * Send one version of a stage to one reviewer, and see their answer on it (28 Nov, Sean's emails 4
 * and 5; L-348). "From a stage, a team member could send a specific version to a colleague or an
 * outside client for review … Inside the project, I'd want to see who has the review, whether they
 * responded, and which version their decision applies to … The team should also be able to revoke
 * access."
 */

import { useRef, useState } from 'react';

import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import type { ReviewAsk, ReviewRequest } from '@/lib/supabase/reviews';
import { reviewerLabel, reviewLink, reviewState } from '@/lib/workflow/reviews';

export interface NewReview {
  ask: ReviewAsk;
  criterionId: string | null;
  reviewerName: string;
  reviewerEmail: string | null;
  message: string;
  /** Who may open the link (L-484): anyone with it, or only the invited email, signed in. */
  openTo?: 'link' | 'invited';
}

export function ReviewRequests({
  head,
  approvals,
  rows,
  canSend,
  onCreate,
  onRevoke,
  viewingOlder = null,
  decideNeedsCheck = null,
  onCopied,
  answeredWhile = {},
}: {
  /** The stage's current version: what a new request sends. */
  head: { id: string; version_number: number } | null;
  /** The stage's reserved approvals, which a reviewer may be asked to decide. */
  approvals: readonly { id: string; label: string }[];
  /** This stage's requests, newest first. */
  rows: readonly ReviewRequest[];
  canSend: boolean;
  onCreate: (input: NewReview) => Promise<ReviewRequest>;
  onRevoke: (id: string) => Promise<void>;
  /** An earlier version is on screen (L-410): a review is sent of the current version, once it is open. */
  viewingOlder?: { shown: number; open: () => void } | null;
  /**
   * The current version has no passing check, or one is running (L-460): a reviewer's decision is an approval, so
   * asking for one waits for the check. A comment or a read is asked for as before.
   */
  decideNeedsCheck?: { checking: boolean; run: () => void } | null;
  /** The link was copied, so it may go out: the page records it as given to them then, never at creation (L-496). */
  onCopied?: (r: ReviewRequest) => void;
  /** The stage's current version when each review was answered, by review id, from its `review_answered` event. */
  answeredWhile?: Readonly<Record<string, number>>;
}) {
  const t = useT();
  const locale = useLocale();
  const [form, setForm] = useState<NewReview | null>(null);
  // More reviewers in the same press, one link each (L-501, the client, 8 Dec: "record multiple people … for other
  // functions similar").
  const [others, setOthers] = useState<{ name: string; email: string }[]>([]);
  // Read at the press, not from the render it was drawn in.
  const creating = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  if (!head || (!rows.length && !canSend)) return null;

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const day = (iso: string | null) => {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso));
    } catch {
      return iso.slice(0, 10);
    }
  };
  const copy = async (r: ReviewRequest) => {
    try {
      await navigator.clipboard.writeText(reviewLink(origin, r.token));
      setCopied(r.id);
      onCopied?.(r);
      setTimeout(() => setCopied((c) => (c === r.id ? null : c)), 2000);
    } catch {
      /* the link is shown beside the button to copy by hand */
    }
  };
  const create = async () => {
    // Read at the press: two presses before the page redraws would make every link twice.
    if (!form || creating.current) return;
    creating.current = true;
    setBusy(true);
    setError(null);
    const made: ReviewRequest[] = [];
    try {
      made.push(await onCreate(form));
      for (const o of others.filter((x) => x.name.trim() || x.email.trim())) {
        const email = o.email.trim() || null;
        made.push(await onCreate({ ...form, reviewerName: o.name.trim(), reviewerEmail: email, openTo: email ? form.openTo ?? 'link' : 'link' }));
      }
      setForm(null);
      setOthers([]);
      if (made.length === 1) await copy(made[0]);
      else await copyAll(made);
    } catch (e) {
      const what = e instanceof Error && e.message ? e.message : String(e);
      setError(made.length ? t('rv.madeSome', { done: made.length, what }) : what);
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };
  // Several links at once: each on its own line with whose it is, each recorded as given (L-496).
  const copyAll = async (list: readonly ReviewRequest[]) => {
    try {
      await navigator.clipboard.writeText(list.map((r) => `${reviewerLabel(r) || '—'}: ${reviewLink(origin, r.token)}`).join('\n'));
      for (const r of list) onCopied?.(r);
      setCopied(list[0]?.id ?? null);
    } catch {
      /* each link is shown on its row to copy by hand */
    }
  };
  const label = (id: string | null) => approvals.find((a) => a.id === id)?.label ?? '';

  return (
    <section data-review-requests className="mt-3 rounded-xl bg-[var(--surface-container-low)] px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="material-symbols-outlined text-[18px] text-[var(--on-surface-variant)]">{'rate_review'}</span>
        <span className="text-label font-semibold text-[var(--on-surface)]">{t('rv.title')}</span>
        {canSend && viewingOlder && (
          <button
            type="button"
            data-review-open-current
            onClick={viewingOlder.open}
            className="ms-auto rounded-lg bg-[var(--surface-container)] px-3 py-1.5 text-label text-[var(--on-surface)]"
          >
            {t('rv.openToSend', { shown: viewingOlder.shown, version: head.version_number })}
          </button>
        )}
        {canSend && !form && !viewingOlder && (
          <button
            type="button"
            data-review-send
            // Not "v2" in the accessible name: the version pill is found by that name (E2E, 29 Nov).
            aria-label={t('rv.sendAria', { version: head.version_number })}
            onClick={() => setForm({ ask: approvals.length && !decideNeedsCheck ? 'decide' : 'comment', criterionId: approvals.length && !decideNeedsCheck ? approvals[0].id : null, reviewerName: '', reviewerEmail: null, message: '' })}
            className="ms-auto rounded-lg bg-[var(--surface-container)] px-3 py-1.5 text-label text-[var(--on-surface)]"
          >
            {t('rv.send', { version: head.version_number })}
          </button>
        )}
      </div>

      {rows.length > 0 && (
        <ul className="mt-2 space-y-2">
          {rows.map((r) => {
            const state = reviewState(r);
            const link = reviewLink(origin, r.token);
            return (
              <li key={r.id} data-review-row={state} className="text-label text-[var(--on-surface)]">
                <span className="font-semibold">{reviewerLabel(r) || '—'}</span>
                {' · v'}{r.version_number}{' · '}
                <span className={state === 'declined' ? 'text-[var(--pm-tertiary)]' : state === 'approved' ? 'text-[var(--pm-secondary)]' : 'text-[var(--on-surface-variant)]'}>
                  {t(`rv.state.${state}` as const)}
                </span>
                {r.responded_at ? ` · ${day(r.responded_at)}` : ` · ${day(r.created_at)}`}
                {r.response && r.responder_name && r.responder_name !== r.reviewer_name ? ` · ${r.responder_name}` : ''}
                {r.ask === 'decide' && label(r.criterion_id) ? <span className="block text-[var(--on-surface-variant)]">{`“${label(r.criterion_id)}”`}</span> : null}
                {r.response_note && <span className="block text-[var(--on-surface-variant)]">{`“${r.response_note}”`}</span>}
                {r.response && (answeredWhile[r.id] ?? 0) > r.version_number ? (
                  <span data-review-answered-older className="block text-[var(--on-surface-variant)]">{t('rv.answeredOlder', { current: answeredWhile[r.id], version: r.version_number })}</span>
                ) : r.response && r.version_number !== head.version_number ? (
                  <span className="block text-[var(--on-surface-variant)]">{t('rv.newer', { current: head.version_number, version: r.version_number })}</span>
                ) : null}
                {!r.revoked_at && !r.response && (
                  <span className="mt-1 flex flex-wrap items-center gap-3">
                    <button type="button" onClick={() => void copy(r)} className="underline underline-offset-2">
                      {copied === r.id ? t('rv.copied') : t('rv.copy')}
                    </button>
                    <button
                      type="button"
                      data-review-revoke
                      onClick={() => void onRevoke(r.id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))}
                      className="underline underline-offset-2 text-[var(--on-surface-variant)]"
                    >
                      {t('rv.revoke')}
                    </button>
                    <span data-review-link className="break-all text-[var(--on-surface-variant)]">{link}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* A form opened on the current version closes while an earlier one is read (L-437): it would send the current one. */}
      {form && !viewingOlder && (
        <div data-review-form className="mt-3 space-y-2">
          <label className="block text-label text-[var(--on-surface-variant)]">
            {t('rv.reviewer')}
            <input value={form.reviewerName} onChange={(e) => setForm({ ...form, reviewerName: e.target.value })} maxLength={120} disabled={busy}
              className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-body text-[var(--on-surface)]" />
          </label>
          <label className="block text-label text-[var(--on-surface-variant)]">
            {t('rv.email')}
            <input type="email" value={form.reviewerEmail ?? ''} onChange={(e) => setForm({ ...form, reviewerEmail: e.target.value || null, ...(e.target.value.trim() ? {} : { openTo: 'link' }) })} maxLength={254} disabled={busy}
              className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-body text-[var(--on-surface)]" />
          </label>
          {/* Who can open and who can respond are two answers, each said (L-484). */}
          {others.map((o, i) => (
            <div key={i} data-review-other className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <label className="block text-label text-[var(--on-surface-variant)]">
                {t('rv.reviewer')}
                <input value={o.name} onChange={(e) => setOthers(others.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} maxLength={120} disabled={busy}
                  className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-body text-[var(--on-surface)]" />
              </label>
              <label className="block text-label text-[var(--on-surface-variant)]">
                {t('rv.email')}
                <input type="email" value={o.email} onChange={(e) => setOthers(others.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} maxLength={254} disabled={busy}
                  className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-body text-[var(--on-surface)]" />
              </label>
              <button type="button" onClick={() => setOthers(others.filter((_, j) => j !== i))} disabled={busy} aria-label={t('rv.removeOther')} className="self-end rounded-lg px-2 py-1.5 text-label text-[var(--on-surface-variant)] hover:bg-[var(--surface-container)]">
                <span aria-hidden className="material-symbols-outlined text-[18px]">{'close'}</span>
              </button>
            </div>
          ))}
          {others.length < 9 && (
            <button type="button" data-review-add-other onClick={() => setOthers([...others, { name: '', email: '' }])} disabled={busy} className="flex items-center gap-1 text-label font-semibold text-[var(--pm-primary)]">
              <span aria-hidden className="material-symbols-outlined text-[18px]">{'person_add'}</span>
              {t('rv.addOther')}
            </button>
          )}
          {others.length > 0 && <p className="text-label text-[var(--on-surface-variant)]">{t('rv.oneLinkEach')}</p>}
          <fieldset data-review-open-to className="text-label text-[var(--on-surface-variant)]">
            <legend>{t('rv.openTo')}</legend>
            <label className="mt-1 flex items-center gap-2 text-[var(--on-surface)]">
              <input type="radio" name="review-open" checked={(form.openTo ?? 'link') === 'link'} onChange={() => setForm({ ...form, openTo: 'link' })} disabled={busy} />
              {t('rv.openLink')}
            </label>
            <label className="mt-1 flex items-center gap-2 text-[var(--on-surface)]">
              <input type="radio" name="review-open" data-review-open-invited checked={form.openTo === 'invited'} onChange={() => setForm({ ...form, openTo: 'invited' })} disabled={busy || !form.reviewerEmail?.trim()} />
              {form.reviewerEmail?.trim() ? t('rv.openInvited', { email: form.reviewerEmail.trim() }) : t('rv.openNeedsEmail')}
            </label>
            <p className="mt-1">{t('rv.respondWho', { who: form.reviewerEmail?.trim() ? t('rv.respondInvited', { email: form.reviewerEmail.trim() }) : t('rv.respondAnyone') })}</p>
          </fieldset>
          <fieldset className="text-label text-[var(--on-surface-variant)]">
            <legend>{t('rv.ask')}</legend>
            {approvals.map((a) => (
              <label key={a.id} className="mt-1 flex items-start gap-2 text-[var(--on-surface)]">
                <input type="radio" name="review-ask" checked={form.ask === 'decide' && form.criterionId === a.id} onChange={() => setForm({ ...form, ask: 'decide', criterionId: a.id })} disabled={busy || Boolean(decideNeedsCheck)} className="mt-0.5" />
                {t('rv.askDecide', { approval: a.label })}
              </label>
            ))}
            {approvals.length > 0 && decideNeedsCheck && (
              <p data-review-needs-check className="mt-1 text-label text-[var(--on-surface-variant)]">
                {t('rv.decideNeedsCheck', { version: head.version_number })}
                {decideNeedsCheck.checking ? (
                  <span className="ms-2">{t('ap.checkingNow', { n: head.version_number })}</span>
                ) : (
                  <button type="button" onClick={decideNeedsCheck.run} className="ms-2 rounded-lg bg-[var(--surface-container-high)] px-2.5 py-1 text-[var(--pm-primary)]">
                    {t('rv.checkNow', { version: head.version_number })}
                  </button>
                )}
              </p>
            )}
            <label className="mt-1 flex items-center gap-2 text-[var(--on-surface)]">
              <input type="radio" name="review-ask" checked={form.ask === 'comment'} onChange={() => setForm({ ...form, ask: 'comment', criterionId: null })} disabled={busy} />
              {t('rv.askComment')}
            </label>
            <label className="mt-1 flex items-center gap-2 text-[var(--on-surface)]">
              <input type="radio" name="review-ask" checked={form.ask === 'view'} onChange={() => setForm({ ...form, ask: 'view', criterionId: null })} disabled={busy} />
              {t('rv.askView')}
            </label>
          </fieldset>
          <label className="block text-label text-[var(--on-surface-variant)]">
            {t('rv.message')}
            <textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} rows={2} maxLength={2000} disabled={busy}
              className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)]" />
          </label>
          <p data-review-link-note className="text-label text-[var(--on-surface-variant)]">
            {form.openTo === 'invited' && form.reviewerEmail?.trim() ? t('rv.linkNoteInvited', { email: form.reviewerEmail.trim() }) : t('rv.linkNote')}
          </p>
          <div className="flex items-center gap-3">
            <button type="button" data-review-create onClick={() => void create()} disabled={busy || !(form.reviewerName.trim() || form.reviewerEmail?.trim()) || (form.openTo === 'invited' && others.some((o) => (o.name.trim() || o.email.trim()) && !o.email.trim()))}
              className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label font-semibold text-[var(--on-primary)] disabled:opacity-50">
              {/* Each reviewer gets a link of their own: the button says how many (production pass, 9 Dec). */}
              {(() => {
                const n = 1 + others.filter((x) => x.name.trim() || x.email.trim()).length;
                return n > 1 ? t('rv.createMany', { n }) : t('rv.create');
              })()}
            </button>
            <button type="button" onClick={() => { setForm(null); setOthers([]); }} disabled={busy} className="text-label text-[var(--on-surface-variant)]">{t('rv.cancel')}</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-label text-[var(--pm-tertiary)]">{error}</p>}
    </section>
  );
}
