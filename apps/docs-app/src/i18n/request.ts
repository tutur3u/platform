import { resolveRequestLocale } from '@tuturuuu/utils/i18n-root-locale';
import { getRequestConfig } from 'next-intl/server';
import { routing } from './routing';

const messageLoaders = {
  en: async () => ({
    ...(await import('../../messages/en.json')).default,
    common: {
      ...(await import('./shell-messages/en.common-1.json')).default,
      ...(await import('./shell-messages/en.common-2.json')).default,
      ...(await import('./shell-messages/en.common-3.json')).default,
    },
  }),
  vi: async () => ({
    ...(await import('../../messages/vi.json')).default,
    common: {
      ...(await import('./shell-messages/vi.common-1.json')).default,
      ...(await import('./shell-messages/vi.common-2.json')).default,
      ...(await import('./shell-messages/vi.common-3.json')).default,
    },
  }),
};

export default getRequestConfig(async ({ locale: explicit, requestLocale }) => {
  const locale = resolveRequestLocale(
    routing.locales,
    explicit ?? (await requestLocale),
    routing.defaultLocale
  );
  return { locale, messages: await messageLoaders[locale]() };
});
