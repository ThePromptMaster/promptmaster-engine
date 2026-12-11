'use client';

/**
 * Why an approval press recorded nothing, beside the control that was pressed (L-506): Go's card, its pinned copy and
 * the queue of what waits on the user. With what can still be done: open the version, or approve it anyway on purpose.
 */
import { useState } from 'react';
import { useT } from '@/lib/i18n/i18n-provider';
import type { RefusedApproval } from '@/lib/workflow/refused-approval';

export function RefusedApprovalNote({
  refused,
  stageName,
  onOpen,
  onAnyway,
}: {
  refused: RefusedApproval;
  stageName: string;
  onOpen?: () => void;
  /** Given over what held it, recorded with its words; absent where it cannot be given from here. */
  onAnyway?: () => Promise<unknown>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const shown = refused.version ? `${stageName} v${refused.version}` : stageName;
  return (
    <div role="alert" data-refused-approval className="mt-3 rounded-lg bg-[var(--caution-container)] px-3 py-2 text-body text-[var(--on-caution-container)]">
      <p><span className="font-semibold">{t('ap.refusedTitle', { what: shown })}</span> {refused.why}.</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {onOpen && (
          <button type="button" onClick={onOpen} className="rounded-full bg-[var(--pm-primary)] px-3 py-1 text-label font-semibold text-[var(--on-primary)]">
            {t('ap.refusedOpen', { what: shown })}
          </button>
        )}
        {refused.anyway && onAnyway && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onAnyway().finally(() => setBusy(false));
            }}
            className="text-label underline disabled:opacity-50"
          >
            {refused.anyway === 'check' ? t('ap.refusedAnywayCheck') : t('ap.refusedAnywayUpstream')}
          </button>
        )}
      </div>
    </div>
  );
}
