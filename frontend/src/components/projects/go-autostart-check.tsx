'use client';

import { saveGoAutostart } from '@/lib/supabase/preferences';
import { useT } from '@/lib/i18n/i18n-provider';

/**
 * Whether Go starts as soon as this project opens, where the project is made (4 Dec, L-436: a client
 * looked for it at "Make it a project" and at Start, and it lived only in Settings). It is the same
 * saved default as the switch in Settings, changed here for this project and every later one.
 */
export function GoAutostartCheck({ userId, on, onChange }: { userId: string; on: boolean; onChange: (on: boolean) => void }) {
  const t = useT();
  return (
    <label className="mt-2 flex items-start gap-2 text-label text-[var(--on-surface-variant)]">
      <input
        type="checkbox"
        data-go-autostart-here
        className="mt-0.5"
        checked={on}
        onChange={(e) => {
          const next = e.target.checked;
          onChange(next);
          void saveGoAutostart(userId, next).catch(() => onChange(!next));
        }}
      />
      <span>{t('auto.startOnOpen')}</span>
    </label>
  );
}
