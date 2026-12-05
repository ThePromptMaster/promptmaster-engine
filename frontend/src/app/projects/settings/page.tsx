'use client';

import Link from 'next/link';

import { ConnectedAccounts } from '@/components/personalize/connected-accounts';
import { GoAutostartSetting } from '@/components/projects/go-autostart-setting';
import { OutreachSettings } from '@/components/outreach/outreach-settings';
import { useT } from '@/lib/i18n/i18n-provider';

/** Connected accounts (the client's call, 7 Nov): what each reads, and connecting or disconnecting it. */
export default function SettingsPage() {
  const t = useT();
  return (
    <main className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-display text-[var(--on-surface)]">{t('conn.settingsTitle')}</h1>
      {/* Settings, not only accounts (4 Dec, L-436: the Go switch below could not be found under "Connected accounts"). */}
      <h2 className="mt-6 text-title font-semibold text-[var(--on-surface)]">{t('conn.accountsHeading')}</h2>
      <p className="mt-3 text-body text-[var(--on-surface-variant)]">{t('conn.settingsLead')}</p>
      <p className="mt-3 text-label text-[var(--on-surface-variant)]">{t('conn.composioNote')}</p>
      <div className="mt-6">
        <ConnectedAccounts returnTo="/projects/settings" />
      </div>
      <Link
        href="/projects/from-accounts"
        className="mt-6 inline-flex items-center gap-1 text-body font-medium text-[var(--pm-primary)] hover:underline"
      >
        {t('conn.useThem')}
        <span aria-hidden className="material-symbols-outlined text-[18px] rtl:-scale-x-100">arrow_forward</span>
      </Link>
      <GoAutostartSetting />
      {/* Who outreach email goes out as (Sean, 26 Nov): sender, signatures with logo, limits. */}
      <OutreachSettings />
    </main>
  );
}
