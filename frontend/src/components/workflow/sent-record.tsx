'use client';

/**
 * Which version people already received, on the stage (26 Nov, L-289).
 *
 * Sean, 25 Nov: "The user should be able to see what changed, why it changed,
 * and which version people already received." The user records it — who has
 * which version, since when, how — and after a change the stage says what has
 * moved on since: "v1 went to Bayview Grocers on 26 Nov. Current is v2, changed
 * since: …", with "Record v2 as sent" and "Keep v1 with them".
 */

import { useEffect, useRef, useState } from 'react';

import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { inBatches, lastSent, newRecordId, recipientsOf, SHARED_LIMITS, type SentBehind, type SharedRecord } from '@/lib/workflow/shared-versions';
import type { ReviewState } from '@/lib/workflow/reviews';

export interface RecordInput {
  versionId: string;
  versionNumber: number;
  to: string;
  on: string;
  how?: string;
  note?: string;
  notSending?: boolean;
  /** Several people recorded in one press: one record each, one batch (L-501). */
  batchId?: string;
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function SentRecord({
  head,
  records,
  behind,
  canRecord,
  onRecord,
  onUndo,
  askOpen = false,
  onAsked,
  onShare,
  reviewStateOf,
}: {
  /** The stage's current version. */
  head: { id: string; version_number: number } | null;
  /** Records still standing for this stage, oldest first. */
  records: readonly SharedRecord[];
  /** The readers have an older version than the current one. */
  behind: SentBehind | null;
  canRecord: boolean;
  onRecord: (input: RecordInput) => Promise<void>;
  onUndo: (record: SharedRecord) => Promise<void>;
  /** Open the form at once (after an export: "Sent this? Record it"). */
  askOpen?: boolean;
  onAsked?: () => void;
  /** Share or hand off (L-484): open the dialog, for a correction when the readers have an older version. */
  onShare?: (purpose: 'deliver' | 'correct') => void;
  /** A review link's own state (awaiting response, approved…), read from the review it is (8 Dec). */
  reviewStateOf?: (record: SharedRecord) => ReviewState | null;
}) {
  const t = useT();
  const locale = useLocale();
  const [form, setForm] = useState<{ to: string; on: string; how: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // `busy` is state, read from the render a press was drawn in: presses that land before the page redraws all saw
  // it false and undid J. Ortiz three times (production pass, 9 Dec, seq 6, 7, 9). The ref is read at the press.
  const working = useRef(false);
  // Records already taken back from this page, so a press on a line not yet redrawn writes nothing.
  const undoneHere = useRef<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const sent = lastSent(records);

  useEffect(() => {
    if (askOpen && head && canRecord) {
      setForm({ to: sent?.to ?? '', on: today(), how: sent?.how ?? '', note: '' });
      onAsked?.();
    }
  }, [askOpen, head, canRecord, sent?.to, sent?.how, onAsked]);

  if (!head) return null;
  const day = (on: string) => {
    const d = new Date(`${on}T12:00:00`);
    if (!on || Number.isNaN(d.getTime())) return on;
    try {
      return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    } catch {
      return on;
    }
  };
  const save = async (input: RecordInput) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await onRecord(input);
      setForm(null);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('sent.error'));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  // Several people in one press (L-501, the client, 8 Dec): one record each, with a shared batch id.
  const saveAll = async (input: Omit<RecordInput, 'to' | 'batchId'>, names: readonly string[]) => {
    if (working.current || !names.length) return;
    working.current = true;
    setBusy(true);
    setError(null);
    const batchId = names.length > 1 ? newRecordId() : undefined;
    let done = 0;
    try {
      for (const to of names) {
        await onRecord({ ...input, to, ...(batchId ? { batchId } : {}) });
        done += 1;
      }
      setForm(null);
    } catch (e) {
      const what = e instanceof Error && e.message ? e.message : t('sent.error');
      setError(done ? t('sent.savedSome', { done, total: names.length, what }) : what);
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  // One undo at a time, each record once: three presses wrote three undo events (L-501, a client's Riverside).
  const undo = async (list: readonly SharedRecord[]) => {
    const todo = list.filter((r) => !undoneHere.current.has(r.recordId));
    if (working.current || !todo.length) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      for (const r of todo) {
        await onUndo(r);
        undoneHere.current.add(r.recordId);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('sent.error'));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const names = (list: readonly SharedRecord[]) => {
    const each = list.map((r) => r.to);
    try {
      return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(each);
    } catch {
      return each.join(', ');
    }
  };
  const statusWord = (r: SharedRecord) => {
    if (r.status !== 'review') return t(`sent.status.${r.status}` as const);
    const state = reviewStateOf?.(r);
    return state ? t(`sent.review.${state}` as const) : t('sent.status.review');
  };
  // A review link nobody has answered was copied, not sent: it never reads "went to" (L-496, a client's Lakeside).
  const linkOnly = (r: SharedRecord) => r.status === 'review' && !['approved', 'declined', 'commented'].includes(reviewStateOf?.(r) ?? '');
  const who = (r: SharedRecord, to: string = r.to) =>
    `${linkOnly(r) ? t('sent.linkFor', { n: r.versionNumber, to, on: day(r.on) }) : r.status === 'drafted' ? t('sent.draftedFor', { n: r.versionNumber, to, on: day(r.on), how: r.how || '—' }) : r.how ? t('sent.wentHow', { n: r.versionNumber, to, on: day(r.on), how: r.how }) : t('sent.went', { n: r.versionNumber, to, on: day(r.on) })} · ${statusWord(r)}`;
  const undoButton = 'rounded-md px-1.5 py-0.5 font-semibold text-[var(--pm-primary)] hover:bg-[var(--surface-container)] disabled:opacity-50';
  const recordLine = (all: readonly SharedRecord[], current: boolean) => {
    // A batch reads in the order it was typed (production pass, 9 Dec: Harbor, Ortiz, Pia read Pia, Ortiz, Harbor),
    // less any record taken back here and not yet gone from the page.
    const group = all.filter((x) => !undoneHere.current.has(x.recordId)).sort((a, b) => a.at.localeCompare(b.at));
    if (!group.length) return null;
    const r = group[0];
    return (
      <li key={r.recordId} {...(current ? { 'data-sent-current': '' } : {})} {...(group.length > 1 ? { 'data-sent-batch': group.length } : {})} className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span aria-hidden className="material-symbols-outlined text-[18px]">{'outgoing_mail'}</span>
        <span className="text-[var(--on-surface)]">{who(r, group.length > 1 ? names(group) : r.to)}</span>
        {r.note && <span>· {r.note}</span>}
        {canRecord && group.length === 1 && (
          <button type="button" disabled={busy} onClick={() => void undo(group)} className={undoButton}>
            {t('sent.undo')}
          </button>
        )}
        {canRecord && group.length > 1 && (
          <>
            {group.map((one) => (
              <button key={one.recordId} type="button" data-sent-undo-one disabled={busy} onClick={() => void undo([one])} aria-label={t('sent.undoOne', { to: one.to })} className={undoButton}>
                <span aria-hidden className="material-symbols-outlined align-middle text-[16px]">{'close'}</span>
                {one.to}
              </button>
            ))}
            <button type="button" data-sent-undo-all disabled={busy} onClick={() => void undo(group)} className={undoButton}>
              {t('sent.undoAll')}
            </button>
          </>
        )}
        {current && shareButton('deliver')}
      </li>
    );
  };
  const batchOf = (r: SharedRecord) => (r.batchId ? standingRecords().filter((x) => x.batchId === r.batchId && x.versionNumber === r.versionNumber) : [r]);
  function standingRecords() {
    return [...records].filter((x) => !x.notSending);
  }
  // Everyone who has this stage, newest first: who got what, which version, when and how (8 Dec, production pass:
  // a review link to one person hid the copy drafted for another, and a newer version hid everyone but the last send).
  const standing = inBatches([...records].filter((r) => !r.notSending).sort((a, b) => b.versionNumber - a.versionNumber || b.at.localeCompare(a.at)));
  const shareButton = (purpose: 'deliver' | 'correct') =>
    onShare && canRecord ? (
      <button
        type="button"
        data-share-open={purpose}
        onClick={() => onShare(purpose)}
        className={purpose === 'correct' ? 'rounded-lg bg-[var(--surface-container-high)] px-3 py-1.5 font-semibold text-[var(--on-surface)] hover:bg-[var(--surface-container-highest)]' : 'flex items-center gap-1.5 font-semibold text-[var(--pm-primary)] hover:underline'}
      >
        {purpose === 'deliver' && <span aria-hidden className="material-symbols-outlined text-[18px]">{'forward_to_inbox'}</span>}
        {purpose === 'correct' ? t('sh.correctButton', { n: behind?.current ?? head.version_number }) : t('sh.button')}
      </button>
    ) : null;

  const field =
    'w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/40';

  return (
    // With nothing recorded yet it is one quiet line, not a panel on every stage.
    <section
      data-sent-record
      aria-label={t('sent.label')}
      className={
        !behind && !sent && !form
          ? 'mb-3 text-label text-[var(--on-surface-variant)]'
          : 'mb-4 rounded-xl bg-[var(--surface-container-low)] px-4 py-3 text-label text-[var(--on-surface-variant)]'
      }
    >
      {behind ? (
        <div data-sent-behind className="space-y-1.5">
          <p className="flex items-start gap-1.5 text-[var(--on-surface)]">
            <span aria-hidden className="material-symbols-outlined text-[18px] text-[var(--pm-tertiary)]">{'outgoing_mail'}</span>
            <span>
              {who(behind.sent, names(batchOf(behind.sent)))} {t('sent.currentIs', { n: behind.current })}
            </span>
          </p>
          {behind.changes.length > 0 && (
            <ul className="list-disc ps-10">
              {/* The latest few; the timeline has every one. */}
              {behind.changes.slice(-3).map((c) => (
                <li key={c.version}>{t('sent.changedIn', { n: c.version, what: c.summary })}</li>
              ))}
            </ul>
          )}
          {canRecord && !form && (
            <div className="flex flex-wrap gap-2 ps-6">
              <button
                type="button"
                data-sent-again
                onClick={() => setForm({ to: batchOf(behind.sent).map((x) => x.to).join('\n'), on: today(), how: behind.sent.how ?? '', note: '' })}
                className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 font-semibold text-[var(--on-primary)] hover:opacity-90"
              >
                {t('sent.recordCurrent', { n: behind.current })}
              </button>
              <button
                type="button"
                data-sent-keep
                disabled={busy}
                onClick={() =>
                  void save({ versionId: head.id, versionNumber: head.version_number, to: names(batchOf(behind.sent)), on: today(), notSending: true, note: t('sent.keepNote', { n: behind.sent.versionNumber }) })
                }
                className="rounded-lg bg-[var(--surface-container-high)] px-3 py-1.5 font-semibold text-[var(--on-surface)] hover:bg-[var(--surface-container-highest)] disabled:opacity-50"
              >
                {t('sent.keepOld', { n: behind.sent.versionNumber })}
              </button>
              {shareButton('correct')}
            </div>
          )}
          {standing.some((g) => !g.some((r) => r.recordId === behind.sent.recordId)) && (
            <ul data-sent-list data-sent-others className="space-y-1 pt-1">
              {standing.filter((g) => !g.some((r) => r.recordId === behind.sent.recordId)).map((g) => recordLine(g, false))}
            </ul>
          )}
        </div>
      ) : sent ? (
        <>
          <ul data-sent-list className="space-y-1">{standing.map((g) => recordLine(g, g.some((r) => r.recordId === sent.recordId)))}</ul>
          {/* Someone else has it too (L-501): recording another is always there, not only before the first. */}
          {canRecord && !form && (
            <button
              type="button"
              data-sent-another
              onClick={() => setForm({ to: '', on: today(), how: '', note: '' })}
              className="mt-1 flex items-center gap-1.5 font-semibold text-[var(--pm-primary)] hover:underline"
            >
              <span aria-hidden className="material-symbols-outlined text-[18px]">{'person_add'}</span>
              {t('sent.another')}
            </button>
          )}
        </>
      ) : (
        canRecord &&
        !form && (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {shareButton('deliver')}
            <button
              type="button"
              data-sent-open
              onClick={() => setForm({ to: '', on: today(), how: '', note: '' })}
              className="flex items-center gap-1.5 font-semibold text-[var(--pm-primary)] hover:underline"
            >
              <span aria-hidden className="material-symbols-outlined text-[18px]">{'outgoing_mail'}</span>
              {t('sent.record')}
            </button>
          </span>
        )
      )}

      {form && (
        <form
          data-sent-form
          className="mt-2 grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const people = recipientsOf(form.to);
            if (!people.length || !form.on) return;
            void saveAll({ versionId: head.id, versionNumber: head.version_number, on: form.on, how: form.how, note: form.note }, people);
          }}
        >
          <p className="font-semibold text-[var(--on-surface)] sm:col-span-2">{t('sent.formTitle', { n: head.version_number })}</p>
          <label className="block">
            <span className="mb-0.5 block">{t('sent.toMany')}</span>
            <textarea
              value={form.to}
              required
              rows={Math.min(5, Math.max(2, form.to.split('\n').length))}
              maxLength={SHARED_LIMITS.to * 20}
              placeholder={t('sent.toManyHint')}
              onChange={(e) => setForm({ ...form, to: e.target.value })}
              className={field}
            />
            {recipientsOf(form.to).length > 1 && <span data-sent-count className="mt-0.5 block">{t('sent.peopleCount', { n: recipientsOf(form.to).length })}</span>}
          </label>
          <label className="block">
            <span className="mb-0.5 block">{t('sent.on')}</span>
            <input type="date" value={form.on} required onChange={(e) => setForm({ ...form, on: e.target.value })} className={field} />
          </label>
          <label className="block">
            <span className="mb-0.5 block">{t('sent.how')}</span>
            <input value={form.how} maxLength={SHARED_LIMITS.how} placeholder={t('sent.howHint')} onChange={(e) => setForm({ ...form, how: e.target.value })} className={field} />
          </label>
          <label className="block">
            <span className="mb-0.5 block">{t('sent.note')}</span>
            <input value={form.note} maxLength={SHARED_LIMITS.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={field} />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" disabled={busy || !form.to.trim()} className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 font-semibold text-[var(--on-primary)] hover:opacity-90 disabled:opacity-50">
              {t('sent.save')}
            </button>
            <button type="button" onClick={() => setForm(null)} className="rounded-lg px-3 py-1.5 font-semibold text-[var(--on-surface-variant)] hover:bg-[var(--surface-container)]">
              {t('sent.cancel')}
            </button>
          </div>
          <p className="sm:col-span-2">{t('sent.yourWord')}</p>
        </form>
      )}
      {error && <p role="alert" className="mt-1 text-[var(--pm-error)]">{error}</p>}
    </section>
  );
}
