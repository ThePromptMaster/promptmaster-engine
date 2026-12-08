'use client';

/**
 * Examples in the helper (L-482; the client, 6 Dec: "by industry and by task … hover or tap to preview … Use this
 * example opens it filled in and editable"). A side panel: the starting points and the prepared samples grouped
 * by industry or by task; pointing at one (hover on a desktop, a tap on a phone) shows what you'll get, what to
 * bring, its stages and the change it shows. "Use this example" puts its words in the start box and nothing
 * more: the person changes anything and starts it themselves. Nothing here creates or runs anything.
 */

import { useState } from 'react';
import Link from 'next/link';

import { useT } from '@/lib/i18n/i18n-provider';
import type { MessageKey } from '@/lib/i18n/messages/en';
import { rememberStartGoal } from '@/lib/projects/example-goals';
import { EXAMPLE_CARDS, exampleHref, type ExampleKey } from '@/lib/projects/examples/cards';
import {
  INDUSTRIES, TASKS, pointsUnder, stageNames, startText, STARTING_POINTS,
  type Grouping, type StartingPoint,
} from '@/lib/projects/examples/starting-points';

const k = (key: string) => key as MessageKey;

export function ExamplesPanel({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [by, setBy] = useState<Grouping>('industry');
  const [shown, setShown] = useState<StartingPoint | null>(null);
  // On a phone the preview takes the panel; a tap chose it, so a tap on Back leaves it.
  const [pinned, setPinned] = useState(false);

  const use = (p: StartingPoint) => {
    rememberStartGoal(startText(t(k(`sp.${p.key}.goal`)), t(k(`sp.${p.key}.stages`))));
    onClose();
    // A full load: the start screen reads the box's words when it mounts, including when it is already open.
    window.location.assign('/projects/new');
  };

  const groups = (by === 'industry' ? INDUSTRIES : TASKS).map((value) => ({ value, ...pointsUnder(by, value) }));
  const tab = (value: Grouping, label: MessageKey) => (
    <button
      type="button"
      role="tab"
      aria-selected={by === value}
      onClick={() => setBy(value)}
      className={`rounded-lg px-3 py-1.5 text-label font-medium ${by === value ? 'bg-[var(--pm-primary)] text-[var(--on-primary)]' : 'text-[var(--on-surface)] hover:bg-[var(--surface-container-high)]'}`}
    >
      {t(label)}
    </button>
  );

  const preview = (p: StartingPoint) => (
    <div data-example-preview={p.key} className="flex flex-col gap-3">
      <p className="text-label font-medium uppercase tracking-wide text-[var(--on-surface-variant)]">
        {t('sp.startingPoint')} · {t(k(`sp.ind.${p.industry}`))} · {t(k(`sp.task.${p.task}`))}
      </p>
      <h3 className="text-title font-semibold text-[var(--on-surface)]">{t(k(`sp.${p.key}.title`))}</h3>
      <div>
        <p className="text-label font-semibold text-[var(--on-surface)]">{t('sp.get')}</p>
        <p className="text-body text-[var(--on-surface-variant)]">{t(k(`sp.${p.key}.get`))}</p>
      </div>
      <div>
        <p className="text-label font-semibold text-[var(--on-surface)]">{t('sp.bring')}</p>
        <p className="text-body text-[var(--on-surface-variant)]">{t(k(`sp.${p.key}.bring`))}</p>
      </div>
      <div>
        <p className="text-label font-semibold text-[var(--on-surface)]">{t('sp.stages')}</p>
        <ol className="ms-5 list-decimal text-body text-[var(--on-surface-variant)]">
          {stageNames(t(k(`sp.${p.key}.stages`))).map((s) => <li key={s}>{s}</li>)}
        </ol>
      </div>
      <div>
        <p className="text-label font-semibold text-[var(--on-surface)]">{t('sp.shows')}</p>
        <p className="text-body text-[var(--on-surface-variant)]">{t(k(`sp.${p.key}.shows`))}</p>
      </div>
      <div>
        <button
          type="button"
          data-use-example={p.key}
          onClick={() => use(p)}
          className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-label font-semibold text-[var(--on-primary)]"
        >
          {t('sp.use')}
        </button>
        <p className="mt-1 text-label text-[var(--on-surface-variant)]">{t('sp.useHint')}</p>
      </div>
    </div>
  );

  const sampleRow = (key: ExampleKey) => {
    const card = EXAMPLE_CARDS.find((c) => c.key === key);
    if (!card) return null;
    return (
      <li key={`sample-${key}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5" data-sample={key}>
        <span aria-hidden className="material-symbols-outlined text-[18px] text-[var(--on-surface-variant)]">{card.icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-body text-[var(--on-surface)]">{t(k(`ex.${key}.title`))}</span>
          <span className="block text-label text-[var(--on-surface-variant)]">{t('sp.sample')}</span>
        </span>
        <Link href={exampleHref(card.slug)} onClick={onClose} title={t('sp.sampleHint')} className="shrink-0 rounded-lg px-2 py-1 text-label font-medium text-[var(--pm-primary)] hover:bg-[var(--surface-container-high)]">
          {t('sp.openSample')}
        </Link>
      </li>
    );
  };

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex justify-end bg-black/20" onClick={onClose}>
      <aside
        role="dialog"
        aria-label={t('sp.examples')}
        data-examples-panel
        className="flex h-full w-[min(760px,100vw)] flex-col bg-[var(--surface-container-lowest)] shadow-[0_8px_32px_rgba(25,28,30,0.18)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 pt-4">
          <h2 className="min-w-0 flex-1 text-title font-semibold text-[var(--on-surface)]">{t('sp.examples')}</h2>
          <button type="button" onClick={onClose} aria-label={t('sp.close')} className="rounded-lg p-1 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)]">
            <span aria-hidden className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
        <div role="tablist" className="flex gap-1 px-4 pt-2">
          {tab('industry', 'sp.byIndustry')}
          {tab('task', 'sp.byTask')}
        </div>
        <div className="flex min-h-0 flex-1 gap-4 p-4">
          <div className={`min-h-0 flex-1 overflow-y-auto ${pinned && shown ? 'hidden sm:block' : ''}`}>
            {groups.map((g) => (
              (g.points.length > 0 || g.samples.length > 0) && (
                <section key={g.value} data-example-group={g.value} className="mb-4">
                  <h3 className="mb-1 text-label font-semibold uppercase tracking-wide text-[var(--on-surface-variant)]">
                    {t(k(by === 'industry' ? `sp.ind.${g.value}` : `sp.task.${g.value}`))}
                  </h3>
                  <ul className="flex flex-col">
                    {g.points.map((p) => (
                      <li key={p.key}>
                        <button
                          type="button"
                          data-starting-point={p.key}
                          aria-pressed={shown?.key === p.key}
                          onMouseEnter={() => setShown(p)}
                          onFocus={() => setShown(p)}
                          onClick={() => {
                            setShown(p);
                            setPinned(true);
                          }}
                          className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start ${shown?.key === p.key ? 'bg-[var(--surface-container-high)]' : 'hover:bg-[var(--surface-container-low)]'}`}
                        >
                          <span aria-hidden className="material-symbols-outlined text-[18px] text-[var(--pm-primary)]">{p.icon}</span>
                          <span className="text-body text-[var(--on-surface)]">{t(k(`sp.${p.key}.title`))}</span>
                        </button>
                      </li>
                    ))}
                    {g.samples.map(sampleRow)}
                  </ul>
                </section>
              )
            ))}
          </div>
          <div className={`min-h-0 overflow-y-auto sm:w-[320px] sm:shrink-0 ${pinned && shown ? 'w-full' : 'hidden sm:block'}`}>
            {pinned && shown && (
              <button type="button" onClick={() => setPinned(false)} className="mb-2 rounded-lg px-2 py-1 text-label font-medium text-[var(--pm-primary)] hover:bg-[var(--surface-container-high)] sm:hidden">
                <span aria-hidden className="material-symbols-outlined me-1 align-middle text-[16px]">arrow_back</span>
                {t('sp.back')}
              </button>
            )}
            {preview(shown ?? STARTING_POINTS.find((p) => p.industry === groups[0]?.value || p.task === groups[0]?.value) ?? STARTING_POINTS[0])}
          </div>
        </div>
      </aside>
    </div>
  );
}
