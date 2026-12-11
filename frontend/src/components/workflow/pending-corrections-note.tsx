'use client';

/**
 * Corrections a check accepted that this stage's text does not have yet, with a button that makes them exactly as
 * accepted (L-505; the client's Cedar Span, 9 Dec: "The target should show the correction as pending wherever
 * readiness is displayed", after Step dates v1 finished with the wording Check dates had accepted a change to).
 */

import { useState } from 'react';
import { useT } from '@/lib/i18n/i18n-provider';
import type { PendingCorrection } from '@/lib/workflow/pending-corrections';

export function PendingCorrectionsNote({
  corrections,
  onApply,
  onOpenCheck,
  disabled,
}: {
  corrections: readonly PendingCorrection[];
  /** Saves the stage's next version with the corrections made in code; false when the wording could not be found once. */
  onApply?: () => Promise<boolean>;
  onOpenCheck?: (stageId: string) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!corrections.length) return null;
  const from = corrections[0];
  return (
    <div role="note" data-pending-corrections className="rounded-lg bg-[var(--caution-container)] px-3 py-2 text-body text-[var(--on-caution-container)]">
      <p className="font-semibold">{t('pcr.title', { count: corrections.length, from: `${from.fromLabel} v${from.fromVersion}` })}</p>
      <ul className="mt-1 space-y-1 text-label">
        {corrections.slice(0, 6).map((c) => (
          <li key={c.key} data-correction={c.key}>
            {c.replacement !== null ? t('pcr.replace', { old: c.old, now: c.replacement }) : t('pcr.remove', { old: c.old })}
            {' '}<span className="opacity-80">({c.rowId}{c.byUser ? '' : `, ${t('pcr.byGo')}`})</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {onApply && (
          <button
            type="button"
            data-apply-corrections
            disabled={busy || disabled}
            onClick={async () => {
              setBusy(true);
              setFailed(false);
              try {
                if (!(await onApply())) setFailed(true);
              } finally {
                setBusy(false);
              }
            }}
            className="rounded-full bg-[var(--pm-primary)] px-3 py-1 text-label font-semibold text-[var(--on-primary)] disabled:opacity-50"
          >
            {busy ? t('pcr.applying') : t('pcr.apply', { count: corrections.length })}
          </button>
        )}
        {onOpenCheck && (
          <button type="button" onClick={() => onOpenCheck(from.fromStageId)} className="text-label underline">
            {t('pcr.openCheck', { stage: from.fromLabel })}
          </button>
        )}
      </div>
      {failed && <p className="mt-1 text-label">{t('pcr.notFound')}</p>}
    </div>
  );
}
