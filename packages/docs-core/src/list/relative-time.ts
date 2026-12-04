const DAY = 86_400_000;
const LONG_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * DAY],
  ['month', 30 * DAY],
  ['week', 7 * DAY],
];

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * Days since the epoch of the calendar date `time` falls on in `timeZone`.
 * Server and client agree on it only when both pass the same zone; omitting
 * the zone uses the runtime's own.
 */
export function calendarDay(time: number, timeZone?: string) {
  const key = timeZone ?? '';
  const format =
    dayFormats.get(key) ??
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
  dayFormats.set(key, format);
  const parts = format.formatToParts(time);
  const part = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) / DAY;
}

/**
 * "3 hours ago" / "3 giờ trước" in the viewer's locale. Within the last day
 * it counts hours and minutes; from the previous calendar day to a week it
 * counts calendar days, so "yesterday" matches the list's Yesterday group.
 */
export function relativeTime(
  iso: string,
  now: number,
  locale: string,
  timeZone?: string
) {
  // The phrase always sits inside a sentence ("Edited …"), so it is lowercase.
  return relativePhrase(iso, now, locale, timeZone).toLocaleLowerCase(locale);
}

function relativePhrase(
  iso: string,
  now: number,
  locale: string,
  timeZone?: string
) {
  const at = Date.parse(iso);
  const diff = at - now;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const days = calendarDay(at, timeZone) - calendarDay(now, timeZone);
  if (Math.abs(diff) < 7 * DAY && days !== 0) return format.format(days, 'day');
  for (const [unit, ms] of LONG_UNITS) {
    if (Math.abs(diff) >= ms) return format.format(Math.round(diff / ms), unit);
  }
  if (Math.abs(diff) >= 3_600_000)
    return format.format(Math.round(diff / 3_600_000), 'hour');
  if (Math.abs(diff) >= 60_000)
    return format.format(Math.round(diff / 60_000), 'minute');
  return format.format(0, 'second');
}

/** Date and time of a meeting doc, used when it has no title of its own. */
export function meetingTime(iso: string, locale: string, timeZone?: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}
