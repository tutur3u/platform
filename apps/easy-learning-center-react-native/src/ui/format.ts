import type { Day } from '../data/reports';
import type { Language } from '../l10n/strings';

const locales: Record<Language, string> = { en: 'en-US', vi: 'vi-VN' };

export const formatDate = (value: Date, language: Language): string =>
  new Intl.DateTimeFormat(locales[language], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(value);

/** The center's calendar day, whatever the phone's zone, as on its paperwork. */
export const formatCenterDay = (value: Date, language: Language): string =>
  new Intl.DateTimeFormat(locales[language], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(value);

export const formatMoment = (value: Date, language: Language): string =>
  new Intl.DateTimeFormat(locales[language], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(value);

/** When homework is due, with its weekday. */
export const formatDeadline = (value: Date, language: Language): string =>
  new Intl.DateTimeFormat(locales[language], {
    weekday: 'long',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(value);

/** `1:05` for 65 seconds. */
export const formatLength = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export const formatMonth = (value: Day, language: Language): string =>
  formatDay(value, language, {
    month: language === 'vi' ? 'numeric' : 'short',
    year: 'numeric',
  });

const formatDay = (
  value: Day,
  language: Language,
  options: Intl.DateTimeFormatOptions
) =>
  new Intl.DateTimeFormat(locales[language], {
    ...options,
    // A calendar day has no zone; reading and writing it in UTC keeps it.
    timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));

export const formatShortDay = (value: Day, language: Language): string =>
  formatDay(value, language, { day: 'numeric', month: 'short' });

/** A day with its short weekday, for a line in a list. */
export const formatListDay = (value: Day, language: Language): string =>
  formatDay(value, language, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

/** A day with its weekday, as on a class page. */
export const formatWeekday = (value: Day, language: Language): string =>
  formatDay(value, language, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

/** Monday to Sunday in one or two letters. 1 January 2024 is a Monday. */
export const weekdayLetters = (language: Language): string[] =>
  [1, 2, 3, 4, 5, 6, 7].map((date) =>
    formatDay(`2024-01-0${date}`, language, { weekday: 'narrow' })
  );

const lastDay = (value: Day) => {
  const [year = 0, month = 0] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};

/** True when the period is exactly one calendar month. */
export const isWholeMonth = (start: Day, end: Day): boolean =>
  start.endsWith('-01') &&
  end === `${start.slice(0, 7)}-${String(lastDay(start)).padStart(2, '0')}`;

/** The month a report covers, or its dates when it is not a whole month. */
export function formatPeriod(
  start: Day,
  end: Day,
  language: Language,
  /** `inline` is the short month as written inside a sentence. */
  length: 'long' | 'short' | 'inline' = 'long'
): string {
  if (!isWholeMonth(start, end)) {
    return `${formatShortDay(start, language)} – ${formatDate(new Date(`${end}T12:00:00`), language)}`;
  }
  const month = formatDay(
    start,
    language,
    length === 'long' ? { month: 'long', year: 'numeric' } : { month: 'short' }
  );
  // Devices disagree on capitals here: Vietnamese writes months in lower case
  // inside a sentence, English never does.
  if (length === 'inline') {
    return language === 'vi' ? month.toLocaleLowerCase('vi-VN') : month;
  }
  return month.charAt(0).toLocaleUpperCase(locales[language]) + month.slice(1);
}

/** Keeps the supplied decimal if currency rounding would hide precision. */
export function formatMoney(
  amount: string,
  currency: string,
  language: Language
): string {
  const exact = `${amount} ${currency}`;
  if (amount.length > 15) return exact;
  try {
    const format = new Intl.NumberFormat(locales[language], {
      style: 'currency',
      currency,
    });
    const fraction = amount.split('.')[1]?.length ?? 0;
    const shown = format.resolvedOptions().maximumFractionDigits ?? 0;
    return fraction > shown ? exact : format.format(Number(amount));
  } catch {
    return exact;
  }
}
