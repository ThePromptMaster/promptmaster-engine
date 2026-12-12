'use client';

import { nounText } from '@/lib/i18n/templates';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { useEffect, useMemo, useState } from 'react';

import { MarkdownOutput } from '@/components/shared/markdown-output';
import { chosenStageDocument, toManuscriptMarkdown, type ExportBundle } from '@/lib/export/project-export';
import { deliverableNouns } from '@/lib/workflow/labels';
import { readerLag } from '@/lib/workflow/reader-lag';

/**
 * The whole thing being made, readable at any point — not only after Finish.
 *
 * The finished screen was the first place the full text could be read in one
 * piece, so a book three chapters in could only be seen a section at a time,
 * and the question "does the final artifact have a cleaner document view that
 * I am just not finding?" was a fair one (1 Oct, item 26 and question 12).
 * This shows what is written so far, as one document, and changes nothing.
 */
export function FullDocumentReader({
  bundle,
  selected = null,
}: {
  bundle: ExportBundle;
  /**
   * An earlier version chosen on the page: the bundle holds the stage up to it, and the reader says so
   * (L-382, 29 Nov, Sean's Copper Fern and Pine Bell: "With v4 selected, the full reader, Word, and
   * Markdown used current v6"; "Read the full shift handoff opens current v4 and labels it approved").
   */
  selected?: { stageLabel: string; version: number; current: number; stageId?: string } | null;
}) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // A chosen stage the document does not hold is read itself, as print shows it (L-415).
  const chosenStageId = selected?.stageId;
  const markdown = useMemo(() => (chosenStageId && chosenStageDocument(bundle, chosenStageId)) || toManuscriptMarkdown(bundle), [bundle, chosenStageId]);
  const noun = nounText(locale, deliverableNouns(bundle.template, bundle.project).deliverable);
  const lag = useMemo(() => readerLag(bundle.template, bundle.stages, bundle.events), [bundle]);
  const words = useMemo(() => markdown.replace(/^# .*\n+/, '').split(/\s+/).filter(Boolean).length, [markdown]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!markdown) return null;

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-low)] px-3 py-1.5 text-label text-[var(--on-surface-variant)] transition-colors hover:bg-[var(--surface-container-high)] hover:text-[var(--on-surface)]"
      >
        <span aria-hidden className="material-symbols-outlined text-[16px]">menu_book</span>
        {t('fullwork.full', { noun })}
        {selected ? <span data-reader-version className="text-[var(--pm-tertiary)]">{` (${t('fullwork.selectedShort', { version: selected.version })})`}</span> : null}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('fullwork.fullLabel', { noun })}
          className="fixed inset-0 z-40 flex justify-center overflow-y-auto bg-[rgba(25,28,30,0.45)] px-4 py-8"
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div className="h-fit w-full max-w-[780px] rounded-2xl bg-[var(--surface-container-lowest)] px-8 py-6">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <p className="me-auto text-label text-[var(--on-surface-variant)]">
                {selected
                  ? t('fullwork.selected', { stage: selected.stageLabel, version: selected.version, current: selected.current })
                  : t('fullwork.asItStands', { noun, words: words.toLocaleString(locale) })}
              </p>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(markdown).then(() => setCopied(true), () => setCopied(false));
                }}
                className="rounded-lg bg-[var(--surface-container-high)] px-3 py-1.5 text-label text-[var(--on-surface)]"
              >
                {copied ? t('fullwork.copied') : t('fullwork.copy')}
              </button>
              <button
                onClick={() => setOpen(false)}
                className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label text-[var(--on-primary)]"
              >
                {t('fullwork.closeFull')}
              </button>
            </div>
            {lag && (
              <p role="note" className="mb-4 rounded-lg bg-[var(--surface-container-low)] px-3 py-2 text-label text-[var(--on-surface)]">
                {t(lag.feedsIt ? 'fullwork.lagFeeds' : 'fullwork.lagOwn', { shows: lag.shows, changed: lag.changed })}
              </p>
            )}
            <MarkdownOutput content={markdown} />
          </div>
        </div>
      )}
    </>
  );
}
