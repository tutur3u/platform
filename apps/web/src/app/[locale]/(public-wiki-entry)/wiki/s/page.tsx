import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { WikiShareEntry } from './wiki-share-entry';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page() {
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations('wiki.public_share'),
  ]);
  return (
    <main className="mx-auto max-w-lg space-y-3 px-4 py-16">
      <h1 className="font-semibold text-2xl">{t('title')}</h1>
      <noscript>
        <p className="text-muted-foreground">{t('javascript_required')}</p>
      </noscript>
      <WikiShareEntry
        locale={locale}
        opening={t('opening')}
        unavailable={t('unavailable')}
      />
    </main>
  );
}
