import { cookies } from 'next/headers';

import { I18nProvider } from '@/lib/i18n/i18n-provider';
import { LOCALE_KEY, localeFromCookie } from '@/lib/i18n/locales';

// The Supabase client needs runtime env vars, and the language is per request.
export const dynamic = 'force-dynamic';

/**
 * A review link, public (28 Nov, L-348): `proxy.ts` matches only `/projects` and `/auth`, so a
 * reviewer opens the version they were sent without an account; answering asks them to sign in.
 */
export default async function ReviewLayout({ children }: { children: React.ReactNode }) {
  const locale = localeFromCookie((await cookies()).get(LOCALE_KEY)?.value);
  return (
    <I18nProvider initialLocale={locale}>
      <div className="min-h-screen bg-[var(--surface)]">{children}</div>
    </I18nProvider>
  );
}
