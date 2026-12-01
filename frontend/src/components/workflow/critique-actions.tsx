'use client';

/**
 * After a critique, the easy actions (PM-22). Sean, Sep 10: "After critique,
 * I want easy actions such as: Apply recommended fixes; Apply selected fixes;
 * Review individually; Show revised version first." And "buttonize it": every
 * point is its own button.
 *
 * One component for both places critique appears — the stage check's findings
 * and a Challenge / Reframe / Self-audit — so they behave identically. It
 * never applies anything itself: it says which points, and whether to show the
 * revision first; use-apply-findings does the rest.
 */

import { useState } from 'react';
import { useT } from '@/lib/i18n/i18n-provider';
import type { FindingGroup } from '@/lib/workflow/finding-groups';

export interface ActionablePoint {
  id: string;
  text: string;
  /** What to do about it, when the critique said. */
  change?: string;
  /** The critique's explanation of the point. */
  detail?: string;
  /** The section of the critique it came from. */
  group?: string;
}

interface Props {
  title: string;
  points: ActionablePoint[];
  busy: boolean;
  onApply: (ids: string[], showFirst: boolean) => void;
  /**
   * The points by the change of fact they come from and the passage they are about (`groupFindings`,
   * L-395, 29 Nov, Sean's Birch Room: sixteen overlapping recommendations, each with its own "Apply").
   * One button per passage, and one for every fix a change asks for.
   */
  groups?: readonly FindingGroup[];
}

/** A passage or a fix, short enough for a button. */
const short = (text: string, n: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= n ? flat : `${flat.slice(0, n - 1).trimEnd()}…`;
};

export function CritiqueActions({ title, points, busy, onApply, groups }: Props) {
  const t = useT();
  const [selected, setSelected] = useState<string[]>([]);
  const [showFirst, setShowFirst] = useState(true);
  const [reviewing, setReviewing] = useState(false);

  if (points.length === 0) return null;
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => (on ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  const byId = new Map(points.map((p) => [p.id, p]));
  // Grouped only when it says something: a change several findings come from, or a passage several are about.
  const covered = new Set((groups ?? []).flatMap((g) => g.ids));
  const grouped =
    groups && points.every((p) => covered.has(p.id)) && groups.some((g) => g.change || g.places.some((pl) => pl.passage && pl.ids.length > 1))
      ? groups
      : null;
  const checkbox = (p: ActionablePoint) => (
    <input
      type="checkbox"
      checked={selected.includes(p.id)}
      onChange={(e) => toggle(p.id, e.target.checked)}
      aria-label={t('pnl.select', { text: p.text })}
      className="mt-1 h-4 w-4 shrink-0 accent-[var(--pm-primary)]"
    />
  );
  const body = (p: ActionablePoint, showGroup: boolean) => (
    <div className="min-w-0 flex-1">
      {showGroup && <p className="text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{p.group}</p>}
      <p className="text-body text-[var(--on-surface)]">{p.text}</p>
      {p.detail && <p className="text-label text-[var(--on-surface-variant)]">{p.detail}</p>}
      {p.change && <p className="text-label text-[var(--on-surface-variant)]">{t('pnl.fix', { change: p.change })}</p>}
    </div>
  );
  const applyButton = (ids: string[], label: string, marker?: string, fullLabel?: string) => (
    <button
      {...(marker ? { [marker]: true } : {})}
      aria-label={fullLabel}
      title={fullLabel}
      onClick={() => onApply(ids, showFirst)}
      disabled={busy}
      className="inline-flex max-w-full shrink-0 items-center gap-1 rounded-full bg-[var(--pm-primary)]/10 px-3 py-1 text-start text-label font-medium text-[var(--pm-primary)] hover:bg-[var(--pm-primary)]/20 disabled:opacity-40"
    >
      <span aria-hidden className="material-symbols-outlined text-[16px]">{'auto_fix_high'}</span>
      <span className="min-w-0">{label}</span>
    </button>
  );

  return (
    <section aria-label={title} className="rounded-xl bg-[var(--surface-container-low)] px-5 py-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-title text-[var(--on-surface)]">{title}</h3>
        <label className="flex items-center gap-2 text-label text-[var(--on-surface-variant)]">
          <input
            type="checkbox"
            checked={showFirst}
            onChange={(e) => setShowFirst(e.target.checked)}
            className="h-4 w-4 accent-[var(--pm-primary)]"
          />
          {t('pnl.showFirst')}
        </label>
      </header>

      {grouped ? (
        <div className="mt-3 space-y-3">
          {grouped.map((g, gi) => (
            <div key={g.change?.statement ?? `rest-${gi}`} data-finding-group={g.change ? 'change' : 'other'} className={g.change ? 'rounded-lg bg-[var(--surface-container)] px-4 py-3' : ''}>
              {g.change ? (
                <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{t('pnl.fromChange', { count: g.ids.length })}</p>
                    <p className="mt-0.5 text-body text-[var(--on-surface)]">{g.change.statement.replace(/^[-*]\s+/, '')}</p>
                  </div>
                  <button
                    data-apply-change
                    onClick={() => onApply(g.ids, showFirst)}
                    disabled={busy}
                    className="shrink-0 rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label font-medium text-[var(--on-primary)] disabled:opacity-40"
                  >
                    {t('pnl.applyChange', { count: g.ids.length, change: g.change.now ? `${g.change.was} → ${g.change.now}` : g.change.was })}
                  </button>
                </div>
              ) : (
                <p className="text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{t('pnl.otherFindings')}</p>
              )}
              <ul className="mt-2 space-y-2">
                {g.places.map((pl) => (
                  <li key={pl.ids.join(',')} data-finding-place className="rounded-lg bg-[var(--surface-container-lowest)] px-4 py-2.5">
                    {pl.passage && (
                      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                        <p className="min-w-0 flex-1 text-label text-[var(--on-surface-variant)]">{t('pnl.inPassage', { passage: short(pl.passage, 110) })}</p>
                        {applyButton(pl.ids, t('pnl.applyHere', { count: pl.ids.length, passage: short(pl.passage, 34) }), 'data-apply-place', t('pnl.applyHere', { count: pl.ids.length, passage: pl.passage }))}
                      </div>
                    )}
                    <ul className={pl.passage ? 'mt-1.5 space-y-1.5' : 'space-y-2'}>
                      {pl.ids.map((id) => byId.get(id)).filter((p): p is ActionablePoint => Boolean(p)).map((p) => (
                        <li key={p.id} className="flex items-start gap-3">
                          {checkbox(p)}
                          {body(p, false)}
                          {!pl.passage && applyButton([p.id], t('pnl.applyOne', { text: short(p.change ?? p.text, 40) }), undefined, t('pnl.applyOne', { text: p.change ?? p.text }))}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {points.map((p, i) => (
            <li key={p.id} className="flex items-start gap-3 rounded-lg bg-[var(--surface-container-lowest)] px-4 py-2.5">
              {checkbox(p)}
              {body(p, Boolean(p.group && p.group !== points[i - 1]?.group))}
              {/* Each button says what it fixes (L-395): sixteen buttons all reading "Apply" were not told apart. */}
              {applyButton([p.id], t('pnl.applyOne', { text: short(p.change ?? p.text, 40) }), undefined, t('pnl.applyOne', { text: p.change ?? p.text }))}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          onClick={() => onApply(points.map((p) => p.id), showFirst)}
          disabled={busy}
          className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-label font-medium text-[var(--on-primary)] disabled:opacity-40"
        >
          {points.length === 1 ? t('pnl.applyRecommended') : t('pnl.applyAllRecommended', { n: points.length })}
        </button>
        <button
          onClick={() => onApply(selected, showFirst)}
          disabled={busy || selected.length === 0}
          className="rounded-lg bg-[var(--surface-container-highest)] px-4 py-2 text-label font-medium text-[var(--on-surface)] disabled:opacity-40"
        >
          {t('pnl.applySelected')}{selected.length ? ` (${selected.length})` : ''}
        </button>
        <button
          onClick={() => setReviewing(true)}
          disabled={busy}
          className="rounded-lg bg-[var(--surface-container-highest)] px-4 py-2 text-label font-medium text-[var(--on-surface)] disabled:opacity-40"
        >
          {t('pnl.reviewOne')}
        </button>
      </div>
      <p className="mt-2 text-label text-[var(--on-surface-variant)]">
        {t('pnl.everyFix')}
      </p>

      {reviewing && (
        <ReviewOneByOne
          points={points}
          onDone={(ids) => {
            setReviewing(false);
            if (ids.length) onApply(ids, showFirst);
          }}
          onCancel={() => setReviewing(false)}
        />
      )}
    </section>
  );
}

/** "Review individually": one point at a time — keep it or skip it — then apply the kept ones together. */
function ReviewOneByOne({
  points,
  onDone,
  onCancel,
}: {
  points: ActionablePoint[];
  onDone: (ids: string[]) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [index, setIndex] = useState(0);
  const [kept, setKept] = useState<string[]>([]);
  const finished = index >= points.length;
  const point = points[Math.min(index, points.length - 1)];

  const decide = (keep: boolean) => {
    setKept((prev) => (keep ? [...prev.filter((x) => x !== point.id), point.id] : prev.filter((x) => x !== point.id)));
    setIndex((i) => i + 1);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={t('pnl.reviewOne')} className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 py-16">
      <div className="w-full max-w-[620px] rounded-2xl bg-[var(--surface-container)] px-7 py-6 shadow-2xl">
        {!finished ? (
          <>
            <p className="text-label uppercase tracking-wide text-[var(--on-surface-variant)]">
              {t('pnl.pointOf', { n: index + 1, total: points.length })}
            </p>
            {point.group && <p className="mt-2 text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{point.group}</p>}
            <p className="mt-2 text-body text-[var(--on-surface)]">{point.text}</p>
            {point.detail && <p className="mt-1 text-label text-[var(--on-surface-variant)]">{point.detail}</p>}
            {point.change && <p className="mt-1 text-label text-[var(--on-surface-variant)]">{t('pnl.fix', { change: point.change })}</p>}
            <div className="mt-5 flex flex-wrap gap-2">
              <button onClick={() => decide(true)} className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)]">
                {t('pnl.applyThis')}
              </button>
              <button onClick={() => decide(false)} className="rounded-lg bg-[var(--surface-container-highest)] px-4 py-2 text-title text-[var(--on-surface)]">
                {t('pnl.skip')}
              </button>
              {index > 0 && (
                <button onClick={() => setIndex((i) => i - 1)} className="rounded-lg px-3 py-2 text-title text-[var(--on-surface-variant)]">
                  {t('pnl.back')}
                </button>
              )}
              <button onClick={onCancel} className="ms-auto rounded-lg px-3 py-2 text-title text-[var(--on-surface-variant)]">
                {t('pnl.cancel')}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-title text-[var(--on-surface)]">
              {kept.length === 0 ? t('pnl.nothingKept') : t('pnl.nOfToApply', { n: kept.length, total: points.length })}
            </p>
            <ul className="mt-2 list-disc space-y-1 ps-5 text-body text-[var(--on-surface)]">
              {points.filter((p) => kept.includes(p.id)).map((p) => (
                <li key={p.id}>{p.text}</li>
              ))}
            </ul>
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => onDone(kept)}
                disabled={kept.length === 0}
                className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)] disabled:opacity-40"
              >
                {kept.length ? t('pnl.applyFixes', { count: kept.length }) : t('pnl.apply')}
              </button>
              <button onClick={() => setIndex(0)} className="rounded-lg px-3 py-2 text-title text-[var(--on-surface-variant)]">
                {t('pnl.startOver')}
              </button>
              <button onClick={onCancel} className="ms-auto rounded-lg px-3 py-2 text-title text-[var(--on-surface-variant)]">
                {t('pnl.cancel')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
