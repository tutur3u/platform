import type { Locale } from '../../../l10n';

/** A day has the same date everywhere, whatever zone the phone is in. */
const format = (
  day: string,
  locale: Locale,
  options: Intl.DateTimeFormatOptions
): string =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(
    new Date(`${day}T12:00:00Z`)
  );

export const longDay = (day: string, locale: Locale): string =>
  format(day, locale, { weekday: 'long', day: 'numeric', month: 'long' });

export const shortWeekday = (day: string, locale: Locale): string =>
  format(day, locale, { weekday: 'short' });
