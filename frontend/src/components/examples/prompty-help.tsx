'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

import { useBetaNoticeDismissed } from '@/components/shared/beta-notice';
import { useAuth } from '@/hooks/use-auth';
import { useT } from '@/lib/i18n/i18n-provider';
import type { MessageKey } from '@/lib/i18n/messages/en';
import { EXAMPLE_CARDS, exampleHref } from '@/lib/projects/examples/cards';
import { rankExamples } from '@/lib/projects/examples/rank';
import { loadAnswers } from '@/lib/supabase/preferences';
import { ExamplesPanel } from './examples-panel';

/** How many examples the bubble names; the rest are one link away. */
const SHOWN_EXAMPLES = 3;

/** A convenience in this browser: seen once, it stays closed until asked for. */
export const PROMPTY_STORAGE_KEY = 'pm.prompty.v1';

function alreadySeen(): boolean {
  try {
    return localStorage.getItem(PROMPTY_STORAGE_KEY) === 'seen';
  } catch {
    // Storage blocked: better closed than opening on every page.
    return true;
  }
}

function rememberSeen() {
  try {
    localStorage.setItem(PROMPTY_STORAGE_KEY, 'seen');
  } catch {
    // Not remembered; it still closes.
  }
}

/**
 * Prompty, the robot on the landing page, offering a way in (the client's call and
 * email, 4 Nov). Its words are the client's. On a first visit it opens once, after
 * the beta notice has been dealt with so the two never sit on each other; after that
 * it is a small Help button in the corner. It names no button that might not be on
 * the page, and it only links: nothing here creates or runs anything.
 *
 * Off the start screen it names a few examples ("have a few examples pop up"), first
 * the ones that suit this person's saved answers to the short questions.
 *
 * The guided tour and the video are separate work, estimated and not built.
 */
export function PromptyHelp({ place, autoOpen = true }: { place: 'landing' | 'list' | 'start'; autoOpen?: boolean }) {
  const t = useT();
  const noticeDealtWith = useBetaNoticeDismissed();
  const [firstVisit] = useState(() => !alreadySeen());
  // Once pressed, the press decides; until then, whether this is a first visit.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? (autoOpen && firstVisit);
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [answers, setAnswers] = useState<{ work?: string; need?: string } | null>(null);
  // The examples by industry and by task (L-482), a side panel of their own.
  const [examples, setExamples] = useState(false);

  // Only once it is open: a closed bubble has no reason to ask for anything.
  useEffect(() => {
    if (!open || !userId) return;
    let live = true;
    loadAnswers(userId)
      .then((saved) => {
        if (live && saved) setAnswers(saved);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, userId]);

  function close() {
    rememberSeen();
    setChosen(false);
  }

  if (!noticeDealtWith) return null;

  const choice = 'block rounded-lg bg-[var(--surface-container-high)] px-3 py-2 text-start text-label font-medium text-[var(--on-surface)] transition-colors hover:bg-[var(--surface-container-highest)]';

  return (
    <div className="pointer-events-none fixed bottom-2 end-2 z-40 flex flex-col items-end gap-2 sm:bottom-4 sm:end-4">
      {open && (
        <div
          role="dialog"
          aria-label={t('prompty.name')}
          className="pointer-events-auto w-[min(320px,calc(100vw-1rem))] rounded-2xl bg-[var(--surface-container-lowest)] p-4 shadow-[0_8px_32px_rgba(25,28,30,0.18)]"
        >
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 text-body font-medium text-[var(--on-surface)]">
              {place === 'start' ? t('prompty.start') : t('prompty.hello')}
            </p>
            <button
              type="button"
              onClick={close}
              aria-label={t('prompty.close')}
              className="shrink-0 rounded-lg p-1 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)]"
            >
              <span aria-hidden className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
          {place === 'start' && <p className="mt-1 text-label text-[var(--on-surface-variant)]">{t('prompty.startHint')}</p>}
          <div className="mt-3 flex flex-col gap-2">
            {place !== 'start' &&
              rankExamples(answers?.work, answers?.need)
                .slice(0, SHOWN_EXAMPLES)
                .map((key) => {
                  const card = EXAMPLE_CARDS.find((c) => c.key === key)!;
                  return (
                    <Link key={key} href={exampleHref(card.slug)} onClick={close} className={`${choice} flex items-center gap-2`}>
                      <span aria-hidden className="material-symbols-outlined text-[18px] text-[var(--pm-primary)]">{card.icon}</span>
                      {t(`ex.${key}.title` as MessageKey)}
                    </Link>
                  );
                })}
            <button
              type="button"
              data-open-examples
              onClick={() => {
                close();
                setExamples(true);
              }}
              className={`${choice} flex items-center gap-2`}
            >
              <span aria-hidden className="material-symbols-outlined text-[18px] text-[var(--pm-primary)]">category</span>
              {t('sp.examples')}: {t('sp.byIndustry')} · {t('sp.byTask')}
            </button>
            {place === 'landing' ? (
              <a href="#examples" onClick={close} className={choice}>{t('prompty.allExamples')}</a>
            ) : (
              <Link href="/examples" onClick={close} className={choice}>{t(place === 'start' ? 'prompty.example' : 'prompty.allExamples')}</Link>
            )}
            {place !== 'start' && (
              <Link href="/projects/new" onClick={close} className={choice}>{t('prompty.mine')}</Link>
            )}
            {place !== 'landing' && (
              <Link href="/projects/from-accounts" onClick={close} className={choice}>{t('conn.entry')}</Link>
            )}
            <button type="button" onClick={close} className={choice}>{t('prompty.explore')}</button>
          </div>
        </div>
      )}
      {/* The robot says what it is (L-482, the client: "nobody knows the robot is help"). */}
      <button
        type="button"
        data-prompty
        onClick={() => (open ? close() : setChosen(true))}
        aria-expanded={open}
        title={t('prompty.help')}
        className="pointer-events-auto flex items-center gap-2 rounded-full bg-[var(--surface-container-lowest)] py-1 ps-1 pe-3 shadow-[0_4px_16px_rgba(25,28,30,0.25)] transition-transform hover:scale-105"
      >
        <span className="block h-9 w-9 overflow-hidden rounded-full bg-[#0a0a1a]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/prompty.png" alt="" aria-hidden className="h-full w-full object-cover" />
        </span>
        <span className="text-label font-semibold text-[var(--on-surface)]">{t('sp.help')}</span>
      </button>
      {examples && <ExamplesPanel onClose={() => setExamples(false)} />}
    </div>
  );
}
