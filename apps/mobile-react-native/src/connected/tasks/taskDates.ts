import type { Locale } from '../../l10n';

const label = (date: Date, wholeDayAt: number, locale: Locale): string =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    ...(date.getHours() * 60 + date.getMinutes() !== wholeDayAt && {
      timeStyle: 'short',
    }),
  }).format(date);

/** A start with the first minute of its day is a day without a time. */
export const startLabel = (date: Date, locale: Locale): string =>
  label(date, 0, locale);

/** A due date with the last minute of its day is a day without a time. */
export const dueLabel = (date: Date, locale: Locale): string =>
  label(date, 24 * 60 - 1, locale);
