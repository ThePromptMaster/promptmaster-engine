'use client';

/**
 * "Outdated": a record that later decisions have passed by, on the record itself, with the
 * newest decision in the user's own words and where to read what governs now (L-340; Sean,
 * 28 Nov: "show that the brief is stale and point the user to the current decision, so they
 * can see it before asking side chat").
 */

import { useT } from '@/lib/i18n/i18n-provider';
import type { OutdatedRecord } from '@/lib/workflow/outdated';

/** Scroll to a fact's row in the Facts panel and mark it for a moment. */
export function showFact(factId: string) {
  const row = document.querySelector<HTMLElement>(`[data-fact-id="${CSS.escape(factId)}"]`) ?? document.querySelector<HTMLElement>('[data-facts-panel]');
  if (!row) return;
  row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  row.classList.add('ring-2', 'ring-[var(--pm-primary)]', 'rounded');
  window.setTimeout(() => row.classList.remove('ring-2', 'ring-[var(--pm-primary)]', 'rounded'), 2_400);
}

export function OutdatedNote({
  record,
  stageName,
  onOpenStage,
}: {
  record: OutdatedRecord | null;
  stageName: (id: string) => string;
  onOpenStage?: (id: string) => void;
}) {
  const t = useT();
  if (!record || !record.later.length) return null;
  const newest = record.later[0];
  // Each fact by the decision it records first ("D5", not the packet "P4" it also names).
  const ids = record.later.map((l) => l.ids[0]).filter(Boolean);
  // Two facts can record one decision (a chat apply restates it): each id once (28 Nov, production pass: "Q3, Q3").
  const what = ids.length === record.later.length ? [...new Set(ids)].join(', ') : t('odt.decisions', { count: record.later.length + record.more });
  const quote = newest.statement.length > 280 ? `${newest.statement.slice(0, 279)}…` : newest.statement;
  return (
    <div role="note" data-outdated={record.stageId} className="rounded-lg bg-[var(--caution-container)] px-3 py-2 text-body text-[var(--on-caution-container)]">
      <p className="font-semibold">
        {t('odt.title', { what, stage: stageName(record.stageId), n: record.version })}
        {record.more > 0 && ids.length === record.later.length ? ` ${t('odt.more', { count: record.more })}` : ''}
      </p>
      <p className="mt-0.5 text-label">{t('odt.newest', { text: quote })}</p>
      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-label">
        <button type="button" onClick={() => showFact(newest.factId)} className="underline">{t('odt.openFact')}</button>
        {record.carriedBy && onOpenStage && (
          <button type="button" onClick={() => onOpenStage(record.carriedBy!.stageId)} className="underline" data-outdated-current={record.carriedBy.stageId}>
            {t('odt.carried', { stage: stageName(record.carriedBy.stageId), n: record.carriedBy.version })}
          </button>
        )}
      </p>
    </div>
  );
}
