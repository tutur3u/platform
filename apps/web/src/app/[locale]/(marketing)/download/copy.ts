import { createTranslator } from 'next-intl';
import type { Locale } from '@/components/landing/flagship/copy';
import en from '../../../../../messages/en.json';
import vi from '../../../../../messages/vi.json';

type Messages = Pick<
  typeof en,
  'common' | 'desktop_download' | 'flagship' | 'marketing-nav'
>;

/** Raw messages for the shared header and footer, by language. */
export const messages: Record<Locale, Messages> = { en, vi };

export function downloadCopy(locale: Locale) {
  const { desktop_download } = messages[locale];
  return createTranslator({
    locale,
    messages: { desktop_download },
    namespace: 'desktop_download',
  });
}

export type DownloadCopy = ReturnType<typeof downloadCopy>;
