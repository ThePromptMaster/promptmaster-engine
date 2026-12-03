'use client';

/**
 * FR-20's export, where a user looks for it: at the top of the project.
 *
 * Two entries rather than one, because they are two different requests. Most
 * of the time the answer to "I want this out" is the document — Markdown, the
 * artifact, ready to paste. The full record is the other request, made less
 * often and by someone with a reason: an auditor, a migration, or a user who
 * wants to satisfy themselves that the version history and the evaluations are
 * really stored rather than rendered.
 *
 * `downloadFile` has existed in lib/utils.ts since the legacy flow and has had
 * no callers since /session was retired. This is what it was for.
 */

import { nounText, unitsText } from '@/lib/i18n/templates';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { deliverableNouns } from '@/lib/workflow/labels';
import { useEffect, useMemo, useRef, useState } from 'react';

import { downloadBlob, downloadFile } from '@/lib/utils';
import { deckFromMarkdown, deckToPptx, isDeck } from '@/lib/export/pptx-export';
import { workbookFrom } from '@/lib/export/xlsx-export';
import { listEvaluations } from '@/lib/supabase/versions';
import {
  exportFilename,
  toJson,
  toManuscriptMarkdown,
  toMarkdown,
  type ExportBundle,
} from '@/lib/export/project-export';

/**
 * The bundle with every saved check of every version (L-415, a client's Cedar Span and Cypress: the full
 * record lost v2's check, and the v3 check whose findings made v4, because the page holds only the
 * current versions' checks). The latest check of each version; the page's own when nothing could be read.
 */
async function withEveryCheck(b: ExportBundle): Promise<ExportBundle> {
  try {
    const all = await listEvaluations(b.project.id);
    const latest: Record<string, (typeof all)[number]> = {};
    for (const e of all) if (e.version_id && !latest[e.version_id]) latest[e.version_id] = e;
    return { ...b, evaluations: { ...latest, ...b.evaluations } };
  } catch {
    return b;
  }
}

export function ExportMenu({
  bundle,
  full,
  onExported,
  selected = null,
}: {
  bundle: ExportBundle;
  /**
   * The whole project, every version of every stage (L-415): the full record is the same whichever version
   * is open, while the documents follow the one chosen.
   */
  full?: ExportBundle;
  onExported?: () => void;
  /** The earlier version chosen on the page, exported in its place and said so (L-382). */
  selected?: { stageLabel: string; version: number; current: number; stageId?: string } | null;
}) {
  const selectedStageId = selected?.stageId;
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  async function exportMarkdown() {
    const { markdownWithImageLinks } = await import('@/lib/export/images-export');
    downloadFile(
      await markdownWithImageLinks(toMarkdown(await withEveryCheck(bundle)), bundle.project.data_files),
      exportFilename(bundle.project, 'md'),
      'text/markdown;charset=utf-8'
    );
    setOpen(false);
  }

  // The document as its reader gets it: no version stamp (28 Oct, Sean: the
  // final documents carried internal version terms). The Markdown record keeps
  // the stamps, for a revision made elsewhere and pasted back.
  const manuscript = toManuscriptMarkdown(bundle);
  const nouns = deliverableNouns(bundle.template, bundle.project);
  const noun = nounText(locale, nouns.deliverable);
  const units = unitsText(locale, nouns.unit);
  async function exportWord() {
    const { manuscriptToDocx } = await import('@/lib/export/docx-export');
    const { imagesForDocx } = await import('@/lib/export/images-export');
    const blob = await manuscriptToDocx(manuscript, bundle.project.title || 'Untitled project', await imagesForDocx(manuscript, bundle.project.data_files));
    downloadBlob(blob, exportFilename(bundle.project, 'md').replace(/\.md$/, '.docx'));
    onExported?.();
    setOpen(false);
  }

  // A deliverable laid out as slides, whichever workflow wrote it (4 Nov).
  const deck = isDeck(manuscript);
  async function exportDeck() {
    const blob = await deckToPptx(deckFromMarkdown(manuscript), bundle.project.title || 'Untitled project');
    downloadBlob(blob, exportFilename(bundle.project, 'md').replace(/\.md$/, '.pptx'));
    onExported?.();
    setOpen(false);
  }

  // The work's tables as a workbook, one sheet a table (13 Nov). The deliverable's
  // tables where it has any; otherwise the tables its stages hold. No table, no button.
  const sheets = useMemo(() => {
    const inWork = workbookFrom(manuscript);
    return inWork.length ? inWork : workbookFrom(toMarkdown(bundle));
  }, [manuscript, bundle]);
  async function exportExcel() {
    const { workbookToXlsx } = await import('@/lib/export/xlsx-export');
    // Which version and approval each table is, on a sheet of its own (L-415, Cedar Span: the milestone
    // table had neither). The status lines the document itself carries.
    const status = [...manuscript.matchAll(/^(?:## (.+)\n\n)?_(v\d+[^_\n]*)_$/gm)].map((m) => [m[1] ?? (bundle.project.title || ''), m[2]]);
    const about = { name: 'About', rows: [['Project', bundle.project.title || ''], ['Exported', new Date().toISOString().slice(0, 10)], ...(status.length ? [['Record', 'Version and approval'], ...status] : [])] };
    downloadBlob(await workbookToXlsx([about, ...sheets]), exportFilename(bundle.project, 'md').replace(/\.md$/, '.xlsx'));
    setOpen(false);
  }

  // M2 (8 Oct): the work as LaTeX, its mathematics as written and its code verbatim.
  async function exportLatex() {
    const { markdownToLatex } = await import('@/lib/export/latex-export');
    const title = bundle.project.title || 'Untitled project';
    downloadFile(markdownToLatex(manuscript || toMarkdown(bundle), title), exportFilename(bundle.project, 'md').replace(/\.md$/, '.tex'), 'application/x-tex;charset=utf-8');
    setOpen(false);
  }

  // L-62 (9 Oct): the work as a notebook — Python blocks as cells that run.
  async function exportNotebook() {
    const { markdownToNotebook } = await import('@/lib/export/notebook-export');
    const title = bundle.project.title || 'Untitled project';
    downloadFile(markdownToNotebook(manuscript || toMarkdown(bundle), title), exportFilename(bundle.project, 'md').replace(/\.md$/, '.ipynb'), 'application/x-ipynb+json;charset=utf-8');
    setOpen(false);
  }

  async function exportJson() {
    downloadFile(
      toJson(await withEveryCheck(full ?? bundle)),
      exportFilename(bundle.project, 'json'),
      'application/json;charset=utf-8'
    );
    setOpen(false);
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-low)] px-3 py-1.5 text-label text-[var(--on-surface-variant)] transition-colors hover:bg-[var(--surface-container-high)] hover:text-[var(--on-surface)]"
      >
        <span aria-hidden className="material-symbols-outlined text-[16px]">
          download
        </span>
        {t('export.button')}
        {selected ? ` (${t('fullwork.selectedShort', { version: selected.version })})` : ''}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute end-0 z-20 mt-2 w-[300px] overflow-hidden rounded-xl bg-[var(--surface-container-lowest)] py-1 shadow-[0_2px_4px_rgba(25,28,30,0.06),0_12px_28px_-12px_rgba(25,28,30,0.28)]"
        >
          {selected && (
            // What each format exports with an earlier version chosen (L-415, Cedar Span: "Export (v2, chosen)"
            // and each format did something different without saying so).
            <p data-export-targets className="px-4 pb-1 pt-2 text-label text-[var(--on-surface-variant)]">
              {t('export.targetsChosen', { stage: selected.stageLabel, version: selected.version, current: selected.current })}
            </p>
          )}
          <button
            role="menuitem"
            onClick={() => void exportMarkdown()}
            className="block w-full px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)]"
          >
            <span className="block text-body text-[var(--on-surface)]">{t('export.markdown')}</span>
            <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">
              {t('export.markdownHint')}
            </span>
          </button>
          <button
            role="menuitem"
            onClick={() => void exportLatex()}
            className="block w-full px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)]"
          >
            <span className="block text-body text-[var(--on-surface)]">{t('export.latex')}</span>
            <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">
              {manuscript ? t('export.latexWork', { noun }) : t('export.latexStages')}
            </span>
          </button>
          <button
            role="menuitem"
            onClick={() => void exportNotebook()}
            className="block w-full px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)]"
          >
            <span className="block text-body text-[var(--on-surface)]">{t('export.notebook')}</span>
            <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">
              {t('export.notebookHint')}
            </span>
          </button>
          {sheets.length > 0 && (
            <button
              role="menuitem"
              onClick={() => void exportExcel()}
              className="block w-full px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)]"
            >
              <span className="block text-body text-[var(--on-surface)]">{t('export.xlsx')}</span>
              <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">{t('export.xlsxHint')}</span>
            </button>
          )}
          {manuscript && (
            <>
              <button
                role="menuitem"
                onClick={() => void exportWord()}
                className="block w-full px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)]"
              >
                <span className="block text-body text-[var(--on-surface)]">{t('export.word')}</span>
                <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">
                  {t('export.wordHint', { noun, units })}
                </span>
              </button>
              {deck && (
                <button
                  role="menuitem"
                  onClick={() => void exportDeck()}
                  className="block w-full px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)]"
                >
                  <span className="block text-body text-[var(--on-surface)]">{t('export.pptx')}</span>
                  <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">{t('export.pptxHint')}</span>
                </button>
              )}
              <a
                role="menuitem"
                href={`/projects/${bundle.project.id}/print${selected ? `?stage=${encodeURIComponent(selectedStageId ?? '')}&v=${selected.version}` : ''}`}
                target="_blank"
                rel="noreferrer"
                onClick={() => setOpen(false)}
                className="block w-full px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)]"
              >
                <span className="block text-body text-[var(--on-surface)]">{t('export.pdf')}</span>
                <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">
                  {t('export.pdfHint', { noun })}
                </span>
              </a>
            </>
          )}
          <button
            role="menuitem"
            onClick={() => void exportJson()}
            className="block w-full px-4 py-3 text-start transition-colors hover:bg-[var(--surface-container-low)]"
          >
            <span className="block text-body text-[var(--on-surface)]">{t('export.json')}</span>
            <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">
              {t('export.jsonHint')}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
