'use client';

/**
 * Versions a record names that the saved stages contradict, shown when the project opens (L-341;
 * Sean, 28 Nov: "show the conflict as soon as someone opens the project", and "someone opening the
 * project should see v3 pending approval in both places").
 */

import { useT } from '@/lib/i18n/i18n-provider';
import type { VersionConflict } from '@/lib/workflow/version-refs';

export function VersionConflictsNote({
  conflicts,
  stageName,
  onOpenStage,
}: {
  conflicts: readonly VersionConflict[];
  stageName: (id: string) => string;
  onOpenStage?: (id: string) => void;
}) {
  const t = useT();
  if (!conflicts.length) return null;
  const line = (c: VersionConflict) => {
    const where = stageName(c.stageId);
    const quoted = c.line.length > 140 ? `${c.line.slice(0, 139)}…` : c.line;
    if (c.kind === 'self') return t('vrc.self', { where, named: c.names.named, current: c.current });
    if (c.kind === 'item') return t('vrc.item', { where, line: quoted, label: c.names.label, named: c.names.named, current: c.current });
    if (c.kind === 'missing') return t('vrc.missing', { where, label: c.names.label, named: c.names.named, current: c.current });
    return t('vrc.older', { where, line: quoted, label: c.names.label, named: c.names.named, current: c.current, approval: c.approval ? ` (${c.approval})` : '' });
  };
  return (
    <div role="note" data-version-conflicts className="rounded-lg bg-[var(--caution-container)] px-3 py-2 text-body text-[var(--on-caution-container)]">
      <p className="font-semibold">{t('vrc.title')}</p>
      <ul className="mt-1 space-y-1 text-label">
        {conflicts.slice(0, 4).map((c, i) => (
          <li key={`${c.stageId}-${i}`}>
            {line(c)}
            {onOpenStage && (
              <>
                {' '}
                <button type="button" onClick={() => onOpenStage(c.stageId)} className="underline">{t('vrc.open', { stage: stageName(c.stageId) })}</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
