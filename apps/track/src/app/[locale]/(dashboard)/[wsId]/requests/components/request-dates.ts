type DateInput = Date | string;

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

function formatWith(
  value: DateInput,
  locale: string,
  options: Intl.DateTimeFormatOptions
) {
  // Without a timeZone option, Intl uses the time zone of the device.
  return new Intl.DateTimeFormat(locale, options).format(new Date(value));
}

/** Day and year, such as "Mar 5, 2026". */
export function formatRequestDate(value: DateInput, locale: string) {
  return formatWith(value, locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** Day, year and time, such as "Mar 5, 2026, 2:07 PM". */
export function formatRequestDateTime(value: DateInput, locale: string) {
  return formatWith(value, locale, {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/** Day and time without the year, such as "Mar 5, 2:07 PM". */
export function formatRequestDayTime(value: DateInput, locale: string) {
  return formatWith(value, locale, {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
  });
}

/** "5 minutes ago"; `justNow` is used for anything under a minute. */
export function formatRequestTimeAgo(
  value: DateInput,
  locale: string,
  justNow: string,
  now: Date = new Date()
) {
  const elapsed = now.getTime() - new Date(value).getTime();
  if (elapsed < MINUTE_MS) return justNow;

  const [amount, unit] = getElapsedUnit(Math.round(elapsed / MINUTE_MS));
  return new Intl.RelativeTimeFormat(locale).format(-amount, unit);
}

function getElapsedUnit(
  minutes: number
): [amount: number, unit: Intl.RelativeTimeFormatUnit] {
  if (minutes < 45) return [minutes, 'minute'];
  if (minutes < MINUTES_PER_DAY) {
    return [Math.max(1, Math.round(minutes / MINUTES_PER_HOUR)), 'hour'];
  }

  const days = minutes / MINUTES_PER_DAY;
  if (days < 1.75) return [1, 'day'];
  if (days < 30) return [Math.round(days), 'day'];

  const months = Math.round(days / 30);
  if (months < 12) return [months, 'month'];

  // Nine months into a year already reads as the next one.
  return [Math.floor((months + 3) / 12), 'year'];
}
