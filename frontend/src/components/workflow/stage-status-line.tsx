'use client';

/**
 * Written, checked, approved, and still open in the world, on one line, when they differ
 * (L-321; Sean, 27 Nov: "I'd like the UI to make that easy to see whenever those statuses differ").
 */

import { useT } from '@/lib/i18n/i18n-provider';
import type { StageStatusSummary as Line } from '@/lib/workflow/stage-status';

export function StageStatusLine({ line }: { line: Line | null }) {
  const t = useT();
  if (!line) return null;
  const parts = [
    t('sst.written', { n: line.written }),
    line.checked === null ? t('sst.notChecked') : t('sst.checked', { n: line.checked }),
    line.approved === null
      ? null
      : t(line.approvedNote === 'unchecked' ? 'sst.approvedUnchecked' : line.approvedNote === 'over_check' ? 'sst.approvedOverCheck' : 'sst.approved', { n: line.approved }),
    line.goApproved ? t('sst.goApproved', { n: line.goApproved }) : null,
    line.declined ? `${t('cl.declined', { version: line.declined.version })}${line.declined.by ? ` ${t('cl.declinedBy', { by: line.declined.by })}` : ''}` : null,
    line.approvedBefore ? t('sst.approved', { n: line.approvedBefore }) : null,
    line.approvedThrough ? t('sst.approvedThrough', { n: line.approvedThrough.version, through: line.approvedThrough.through }) : null,
    line.upstream?.length ? t('sst.upstream', { records: line.upstream.join(', ') }) : null,
    ...(line.holds ?? []).map((what) => t('sst.holds', { what })),
  ].filter((p): p is string => Boolean(p));
  return (
    <p data-stage-status className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-[var(--on-surface-variant)]">
      <span aria-hidden className="material-symbols-outlined text-[16px]">fact_check</span>
      {parts.map((p, i) => (
        <span key={p} data-status-hold={line.holds?.some((h) => p.includes(h)) || undefined} className={i === 0 ? 'text-[var(--on-surface)]' : undefined}>{i > 0 ? '· ' : ''}{p}</span>
      ))}
      {line.sections && (
        <span className="text-[var(--on-surface)]" data-status-sections>
          · {t('sst.sections', { changed: line.sections.changed.join(', '), count: line.sections.unchanged.length })}
        </span>
      )}
      {line.openInWorld.length > 0 && (
        <span className="text-[var(--on-surface)]">
          · {t('sst.openInWorld', { what: line.openInWorld.join('; ') })}{line.openMore > 0 ? ` ${t('sst.andMore', { count: line.openMore })}` : ''}
        </span>
      )}
    </p>
  );
}
