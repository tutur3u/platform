export const defaultLocale = 'en' as const;
export const supportedLocales = ['en', 'vi'] as const;
export type Locale = (typeof supportedLocales)[number];

/**
 * Satellite URLs never carry a locale: the locale cookie selects it, and
 * prefixed paths redirect to their unprefixed form.
 */
export const satelliteLocalePrefix = 'never' as const;
