'use client';

/**
 * What a change may affect, before anything is reopened (L-483; the client, 6 Dec: "show me what this affects,
 * and let me choose"). Each stage it may affect, with the sentence that states the old value and how it would read,
 * or the reason a model gave (marked inferred); the approvals updating it would reopen; who already received it.
 * Then the finished work it leaves usable. The user ticks what to update; the rest is recorded as left as it is.
 * A stage with a newer version than the one judged says so, and the press must be made again with that in view.
 */

import { useMemo, useState } from 'react';

import { useT } from '@/lib/i18n/i18n-provider';
import { shownQuote, type ChangeImpact, type ImpactStage } from '@/lib/workflow/change-impact';

export function ChangeImpactPanel({
  impact,
  was,
  now,
  onUpdate,
  onKeep,
  updating,
  stageName,
}: {
  impact: ChangeImpact;
  /** A stage's name as the page shows it. */
  stageName: (stageId: string) => string;
  /** The facts as they were, and as they are now, for the heading. */
  was: readonly string[];
  now: readonly string[];
  onUpdate: (selected: readonly ImpactStage[], notUpdated: readonly ImpactStage[]) => void;
  onKeep: () => void;
  updating: boolean;
}) {
  const t = useT();
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(impact.affected.map((a) => a.stage_id)));
  // The stages that moved since the change was judged, seen by the user: a second press counts.
  const [seenMoves, setSeenMoves] = useState<string | null>(null);
  const selected = impact.affected.filter((a) => ticked.has(a.stage_id));
  const moved = selected.filter((a) => a.movedTo !== null);
  const movesKey = moved.map((a) => `${a.stage_id}:${a.movedTo}`).join(',');
  const needsSecondPress = moved.length > 0 && seenMoves !== movesKey;
  const reopening = useMemo(() => selected.flatMap((a) => a.approvals), [selected]);

  const press = () => {
    if (needsSecondPress) {
      setSeenMoves(movesKey);
      return;
    }
    onUpdate(selected, impact.affected.filter((a) => !ticked.has(a.stage_id)));
  };

  return (
    <section role="region" aria-label={t('imp.title')} data-change-impact className="mb-6 rounded-xl bg-[var(--surface-container-low)] px-5 py-4">
      <h2 className="text-title font-semibold text-[var(--on-surface)]">{t('imp.title')}</h2>
      {(was.length > 0 || now.length > 0) && (
        <p className="mt-1 text-label text-[var(--on-surface-variant)]" data-impact-change>
          {was.map((w) => t('imp.was', { text: w })).join(' · ')}
          {was.length > 0 && now.length > 0 ? ' → ' : ''}
          {now.map((n) => t('imp.now', { text: n })).join(' · ')}
        </p>
      )}
      <p className="mt-2 text-label text-[var(--on-surface-variant)]">{t('imp.nothingYet')}</p>

      {impact.affected.length > 0 && (
        <ul className="mt-3 space-y-3">
          {impact.affected.map((a) => (
            <li key={a.stage_id} data-impact-stage={a.stage_id} data-impact-how={a.how ?? 'judged'} className="rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2">
              <label className="flex items-start gap-2 text-body text-[var(--on-surface)]">
                <input
                  type="checkbox"
                  checked={ticked.has(a.stage_id)}
                  disabled={updating}
                  onChange={(e) => setTicked((prior) => {
                    const next = new Set(prior);
                    if (e.target.checked) next.add(a.stage_id);
                    else next.delete(a.stage_id);
                    return next;
                  })}
                  className="mt-1"
                />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{stageName(a.stage_id)}{a.version_number ? ` v${a.version_number}` : ''}</span>
                  <span className="ms-2 text-label text-[var(--on-surface-variant)]">{a.how === 'inferred' ? t('imp.inferred') : a.how === 'quotes' ? t('imp.quotes') : ''}</span>
                  {a.quote && !a.decision ? (
                    <span className="mt-1 block text-label text-[var(--on-surface)]" data-impact-quote>“{shownQuote(a.quote)}”</span>
                  ) : (
                    <span className="mt-1 block text-label text-[var(--on-surface-variant)]">{a.reason}</span>
                  )}
                  {a.decision && <span className="mt-0.5 block text-label text-[var(--pm-tertiary)]" data-impact-decision>{t('imp.decisionSetAside', { choice: a.decision })}</span>}
                  {a.wouldRead && <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]" data-impact-would-read>{t('imp.wouldRead', { text: shownQuote(a.wouldRead) })}</span>}
                  {a.approvals.map((ap) => (
                    <span key={ap.label} className="mt-0.5 block text-label text-[var(--pm-tertiary)]" data-impact-approval>{t('imp.approvalReopens', { label: ap.label, n: ap.version_number })}</span>
                  ))}
                  {a.shared.length > 0 && (
                    <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]" data-impact-shared>
                      {t('imp.shared', { list: a.shared.map((s) => `${s.to} (v${s.versionNumber}, ${s.on})`).join(', ') })}
                    </span>
                  )}
                  {a.movedTo !== null && (
                    <span className="mt-0.5 block text-label font-semibold text-[var(--pm-error)]" data-impact-moved>{t('imp.moved', { from: a.version_number ?? 0, to: a.movedTo })}</span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}

      {impact.usable.length > 0 && (
        <div className="mt-3" data-impact-usable>
          <p className="text-label font-semibold text-[var(--on-surface)]">{t('imp.usable')}</p>
          <p className="text-label text-[var(--on-surface-variant)]">{impact.usable.map((u) => `${stageName(u.stage_id)} v${u.version_number}`).join(', ')}</p>
        </div>
      )}

      {reopening.length > 0 && <p className="mt-3 text-label text-[var(--on-surface)]" data-impact-reopens>{t('imp.reopensCount', { count: reopening.length })}</p>}
      {needsSecondPress === false && moved.length > 0 && <p className="mt-2 text-label text-[var(--pm-error)]">{t('imp.movedSeen')}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          data-impact-update
          onClick={press}
          disabled={updating || selected.length === 0}
          className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)] hover:opacity-90 disabled:opacity-50"
        >
          {updating ? t('fns.updating') : needsSecondPress ? t('imp.reviewMoved') : t('imp.update', { count: selected.length })}
        </button>
        <button type="button" data-impact-keep onClick={onKeep} disabled={updating} className="rounded-lg bg-[var(--surface-container-high)] px-4 py-2 text-title text-[var(--on-surface)] hover:opacity-90 disabled:opacity-50">
          {t('fns.keepOnRecord')}
        </button>
      </div>
      {selected.length < impact.affected.length && selected.length > 0 && (
        <p className="mt-2 text-label text-[var(--on-surface-variant)]" data-impact-left>{t('imp.leftNote', { list: impact.affected.filter((a) => !ticked.has(a.stage_id)).map((a) => stageName(a.stage_id)).join(', ') })}</p>
      )}
    </section>
  );
}
