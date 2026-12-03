'use client';

import { useCallback, useState, type ReactNode } from 'react';

import { useT } from '@/lib/i18n/i18n-provider';
import { storeChoice, useStoredChoice } from '@/components/workflow/stage-rail-aside';

const OPEN_KEY = 'pm.foldersOpen';
const WIDTH_KEY = 'pm.foldersWidth';
export const FOLDERS_WIDTH = { min: 220, max: 520, initial: 260, step: 20, collapsed: 52 } as const;

/** The folders column's width, from what was stored or dragged. Anything unreadable is the default. */
export function clampFoldersWidth(value: unknown): number {
  const n = typeof value === 'string' ? Number.parseInt(value, 10) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n)) return FOLDERS_WIDTH.initial;
  return Math.round(Math.min(FOLDERS_WIDTH.max, Math.max(FOLDERS_WIDTH.min, n)));
}

/**
 * The folders and workspaces beside the projects, wider or narrower by dragging its edge and pulled in to
 * a strip and back (L-419, a client, 2 Dec: "make the folders/workspace sidebar on homepage expandable?
 * It's hard to see the names"). Kept per viewer, as the stages beside the work are.
 */
export function FoldersAside({ children }: { children: ReactNode }) {
  const t = useT();
  const open = useStoredChoice(OPEN_KEY) !== '0';
  const stored = clampFoldersWidth(useStoredChoice(WIDTH_KEY));
  const [drag, setDrag] = useState<number | null>(null);
  const width = drag ?? stored;
  const shown = open ? width : FOLDERS_WIDTH.collapsed;
  const keep = useCallback((next: number) => storeChoice(WIDTH_KEY, String(clampFoldersWidth(next))), []);

  const startResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const rtl = document.documentElement.dir === 'rtl';
      let last = width;
      setDrag(width);
      const move = (ev: PointerEvent) => {
        last = width + (rtl ? startX - ev.clientX : ev.clientX - startX);
        setDrag(clampFoldersWidth(last));
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        keep(last);
        setDrag(null);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [width, keep]
  );

  const toggle = 'shrink-0 rounded-lg p-1.5 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-high)] hover:text-[var(--on-surface)]';

  return (
    <aside data-folders-aside={open ? 'open' : 'collapsed'} style={{ width: shown }} className={`relative hidden shrink-0 md:block ${drag === null ? 'transition-[width] duration-200' : ''}`}>
      <div id="folders-column" className="sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto rounded-2xl bg-[var(--surface-container-low)] p-3">
        {open ? (
          <>
            <div className="mb-1 flex justify-end">
              <button type="button" onClick={() => storeChoice(OPEN_KEY, '0')} aria-expanded aria-controls="folders-column" aria-label={t('list.hideFolders')} title={t('list.hideFolders')} className={toggle}>
                <span aria-hidden className="material-symbols-outlined rtl:-scale-x-100 text-[20px]">{'left_panel_close'}</span>
              </button>
            </div>
            {children}
          </>
        ) : (
          <div className="flex justify-center">
            <button type="button" onClick={() => storeChoice(OPEN_KEY, '1')} aria-expanded={false} aria-controls="folders-column" aria-label={t('list.showFolders')} title={t('list.showFolders')} className={toggle}>
              <span aria-hidden className="material-symbols-outlined rtl:-scale-x-100 text-[20px]">{'left_panel_open'}</span>
            </button>
          </div>
        )}
      </div>
      {open && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('list.resizeFolders')}
          aria-valuemin={FOLDERS_WIDTH.min}
          aria-valuemax={FOLDERS_WIDTH.max}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={startResize}
          onKeyDown={(e) => {
            const rtl = document.documentElement.dir === 'rtl';
            if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) keep(width + FOLDERS_WIDTH.step);
            else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) keep(width - FOLDERS_WIDTH.step);
            else return;
            e.preventDefault();
          }}
          className="group absolute inset-y-6 end-0 z-10 flex w-3 translate-x-[calc(50%+1.25rem)] cursor-col-resize items-center justify-center rtl:-translate-x-[calc(50%+1.25rem)]"
        >
          <span className="h-10 w-1 rounded-full bg-[var(--surface-container-highest)] group-hover:bg-[var(--pm-primary)] group-focus-visible:bg-[var(--pm-primary)]" />
        </div>
      )}
    </aside>
  );
}
