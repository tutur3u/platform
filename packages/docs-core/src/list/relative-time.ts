const DAY = 86_400_000;
const LONG_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * DAY],
  ['month', 30 * DAY],
  ['week', 7 * DAY],
];

function startOfDay(time: number) {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * "3 hours ago" / "3 giờ trước" in the viewer's locale. Within the last day
 * it counts hours and minutes; from the previous calendar day to a week it
 * counts calendar days, so "yesterday" matches the list's Yesterday group.
 */
export function relativeTime(iso: string, now: number, locale: string) {
  // The phrase always sits inside a sentence ("Edited …"), so it is lowercase.
  return relativePhrase(iso, now, locale).toLocaleLowerCase(locale);
}

function relativePhrase(iso: string, now: number, locale: string) {
  const at = Date.parse(iso);
  const diff = at - now;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY);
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
export function meetingTime(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}
