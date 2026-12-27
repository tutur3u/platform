const DAY = 86_400_000;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** English dates are written "22 Dec 2026", also on a computer set to American English. */
export const dateLocale = (language: string) => language === 'en' ? 'en-GB' : language;

/** The time of a day written as YYYY-MM-DD, or null for anything else, such as 2026-02-31. */
export function dayOf(value: unknown): number | null {
  const text = typeof value === 'string' ? value.trim() : '';
  const parts = ISO_DAY.exec(text);
  if (!parts) return null;
  const time = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return new Date(time).toISOString().startsWith(text) ? time : null;
}

/** The moment a text names with its time zone, or null when it is anything else. */
export function momentOf(value: unknown): number | null {
  if (typeof value !== 'string' || !ISO_MOMENT.test(value.trim())) return null;
  const time = Date.parse(value.trim().replace(' ', 'T'));
  return Number.isFinite(time) ? time : null;
}

export type Clock = 'minutes' | 'seconds';
/** A day written as YYYY-MM-DD, which is the same day everywhere, or a moment in milliseconds, shown in local time. */
export type DateValue = string | number;

/** "22 Dec 2026", with the time of day for a moment when asked. Text that is no date stays as it is. */
export function showDate(value: DateValue, language: string, clock?: Clock) {
  const day = typeof value === 'string' ? dayOf(value) : null;
  const time = typeof value === 'string' ? day ?? momentOf(value) : value;
  if (time === null || !Number.isFinite(time)) return String(value);
  const locale = dateLocale(language);
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', ...(day !== null && { timeZone: 'UTC' }) }).format(time);
  if (day !== null || !clock) return date;
  // Browsers join a date and a time differently, so the two are joined here.
  return `${date}, ${new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', ...(clock === 'seconds' && { second: '2-digit' }) }).format(time)}`;
}

/** Two days as one text, such as "21–27 Dec 2026", or "December 2026" for a whole month. */
export function showPeriod(from: string, to: string, language: string) {
  const [first, last] = [dayOf(from), dayOf(to)];
  if (first === null || last === null) return `${from} – ${to}`;
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(dateLocale(language), { ...options, timeZone: 'UTC' });
  if (from.endsWith('-01') && to.slice(0, 7) === from.slice(0, 7) && new Date(last + DAY).getUTCDate() === 1) return format({ month: 'long', year: 'numeric' }).format(first);
  return format({ day: 'numeric', month: 'short', year: 'numeric' }).formatRange(first, last);
}

/** How far a day is from today, such as "yesterday", "3 weeks ago" or "in 2 days". */
function dayAge(day: number, language: string, now: Date) {
  const days = Math.round((day - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY);
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  const size = Math.abs(days);
  if (size < 14) return format.format(days, 'day');
  if (size < 61) return format.format(Math.round(days / 7), 'week');
  if (size < 730) return format.format(Math.round(days / 30.44), 'month');
  return format.format(Math.round(days / 365.25), 'year');
}

function age(value: DateValue, language: string, clock: Clock | undefined, now: number) {
  const day = typeof value === 'string' ? dayOf(value) : null;
  const today = new Date(now);
  if (day !== null) return dayAge(day, language, today);
  const time = typeof value === 'string' ? momentOf(value) : value;
  if (time === null || !Number.isFinite(time)) return null;
  const local = new Date(time);
  if (!clock || local.toDateString() !== today.toDateString())
    return dayAge(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()), language, today);
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  const minutes = Math.round((time - now) / 60_000);
  if (Math.abs(minutes) < 1) return format.format(0, 'second');
  return Math.abs(minutes) < 60 ? format.format(minutes, 'minute') : format.format(Math.round(minutes / 60), 'hour');
}

/** How long ago a date is, in days for a day and more finely for a moment of today. Null when it is no date. */
export function dateAge(value: DateValue, language: string, clock?: Clock, now = Date.now()) {
  // It follows the exact date, so it never starts with a capital: "hôm nay", not "Hôm nay".
  return age(value, language, clock, now)?.toLocaleLowerCase(language) ?? null;
}

/** The exact date, then how long ago it is unless that is turned off. */
export function dateText(value: DateValue, language: string, { clock, relative = true, now }: { clock?: Clock; relative?: boolean; now?: number } = {}) {
  const ago = relative ? dateAge(value, language, clock, now) : null;
  return ago ? `${showDate(value, language, clock)} · ${ago}` : showDate(value, language, clock);
}
