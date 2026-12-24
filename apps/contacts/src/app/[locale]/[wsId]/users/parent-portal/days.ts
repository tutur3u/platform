/** Days, months and periods as the parent app writes them. */

/** A calendar day has no zone; reading and writing it in UTC keeps it. */
const formatDay = (
  value: string,
  locale: string,
  options: Intl.DateTimeFormatOptions
) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(
    new Date(`${value}T00:00:00Z`)
  );

export const formatShortDay = (value: string, locale: string) =>
  formatDay(value, locale, { day: 'numeric', month: 'short' });

export const formatMonth = (value: string, locale: string) =>
  formatDay(value, locale, {
    month: locale === 'vi' ? 'numeric' : 'short',
    year: 'numeric',
  });

/** The center's calendar day, whatever the viewer's zone. */
export const formatCenterDay = (value: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
  }).format(new Date(value));

function isWholeMonth(start: string, end: string) {
  const [year = 0, month = 0] = start.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return start.endsWith('-01') && end === `${start.slice(0, 7)}-${last}`;
}

/** The month a report covers, or its dates when it is not a whole month. */
export function formatPeriod(
  { periodStart, periodEnd }: { periodStart: string; periodEnd: string },
  locale: string,
  /** `inline` is the short month as written inside a sentence. */
  length: 'long' | 'short' | 'inline' = 'long'
) {
  if (!isWholeMonth(periodStart, periodEnd)) {
    const end = formatDay(periodEnd, locale, { dateStyle: 'medium' });
    return `${formatShortDay(periodStart, locale)} – ${end}`;
  }
  const month = formatDay(
    periodStart,
    locale,
    length === 'long' ? { month: 'long', year: 'numeric' } : { month: 'short' }
  );
  // Browsers disagree on capitals here: Vietnamese writes months in lower case
  // inside a sentence, English never does.
  if (length === 'inline') {
    return locale === 'vi' ? month.toLocaleLowerCase('vi') : month;
  }
  return month.charAt(0).toLocaleUpperCase(locale) + month.slice(1);
}
