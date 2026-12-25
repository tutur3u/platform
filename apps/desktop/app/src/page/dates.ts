/** Dates and times as this Mac shows them. Nothing here needs a browser. */
export type Language = 'en' | 'vi';

export const DAY_MS = 86_400_000;
const two = (value: number) => String(value).padStart(2, '0');

const EN_DAYS =
  'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const EN_MONTHS =
  'January February March April May June July August September October November December'.split(
    ' '
  );
const VI_DAYS = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];
const VI_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

const pick = (list: readonly string[], at: number) => list[at] ?? '';

/** Midnight at the start of the day, some days later. */
export function dayOf(at: Date, add = 0): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + add);
}
/** The Monday of the week. */
export const weekOf = (at: Date): Date => dayOf(at, -((at.getDay() + 6) % 7));
/** The first of the month, some months later. */
export const monthOf = (at: Date, add = 0): Date =>
  new Date(at.getFullYear(), at.getMonth() + add, 1);

/** "2026-12-23", as date fields and the store write it. */
export const isoDate = (at: Date): string =>
  `${String(at.getFullYear()).padStart(4, '0')}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
export const clock = (at: Date): string =>
  `${two(at.getHours())}:${two(at.getMinutes())}`;

/** What a date field and a time field say together. Null if a date is missing. */
export function fromFields(date: string, time: string): Date | null {
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date);
  if (!day) return null;
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  const at = new Date(2000, 0, 1, hours || 0, minutes || 0);
  // Not in the constructor, which takes the years 0 to 99 for 1900 to 1999.
  at.setFullYear(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  return Number.isNaN(at.getTime()) ? null : at;
}
/** Local midnight of a date from the store. */
export const fromIso = (date: string): Date =>
  fromFields(date, '00:00') ?? new Date(Number.NaN);

/**
 * A due date without a time is the last millisecond of its day, and a start
 * without a time the first. No field can name these otherwise.
 */
export function dueAt(date: string, time: string): number | null {
  const at = fromFields(date, time);
  if (!at) return null;
  return time ? at.getTime() : dayOf(at, 1).getTime() - 1;
}
export const hasDueTime = (at: number): boolean =>
  new Date(at + 1).getTime() !== dayOf(new Date(at + 1)).getTime();
export const hasStartTime = (at: number): boolean =>
  at !== dayOf(new Date(at)).getTime();

/**
 * When an event ends or starts that was all day: on its days, with the times
 * it had before, or from nine to ten.
 */
export function timesOn(
  first: string,
  last: string,
  before: { start: number; end: number } | null
): { start: number; end: number } {
  const on = (date: string, time: Date, add = 0): number =>
    dayOf(fromIso(date), add).setHours(
      time.getHours(),
      time.getMinutes(),
      time.getSeconds(),
      time.getMilliseconds()
    );
  const from = new Date(before?.start ?? new Date(2000, 0, 1, 9));
  const to = new Date(before?.end ?? new Date(2000, 0, 1, 10));
  const start = on(first, from);
  // Its last day is the one before if it ended at midnight.
  const isMidnight = to.getTime() === dayOf(to).getTime();
  const end = on(last, to, isMidnight ? 1 : 0);
  return { start, end: end > start ? end : on(last, to, 1) };
}

/** Whole days between two dates, also across a change of the clocks. */
export const daysBetween = (from: Date, to: Date): number =>
  Math.round((dayOf(to).getTime() - dayOf(from).getTime()) / DAY_MS);

/** "Wednesday 23 December", with the year if it is not this year. */
export function longDate(at: Date, language: Language, now: Date): string {
  const other = at.getFullYear() !== now.getFullYear();
  const [day, month, year] = [at.getDate(), at.getMonth(), at.getFullYear()];
  if (language === 'vi')
    return `${pick(VI_DAYS, at.getDay())}, ${day} tháng ${month + 1}${other ? `, ${year}` : ''}`;
  return `${pick(EN_DAYS, at.getDay())} ${day} ${pick(EN_MONTHS, month)}${other ? ` ${year}` : ''}`;
}

/** "Mon 21 Dec" or "T2 21/12". */
export function shortDate(at: Date, language: Language, now: Date): string {
  const other = at.getFullYear() !== now.getFullYear();
  const [day, month, year] = [at.getDate(), at.getMonth(), at.getFullYear()];
  if (language === 'vi')
    return `${pick(VI_SHORT, at.getDay())} ${day}/${month + 1}${other ? `/${year}` : ''}`;
  return `${pick(EN_DAYS, at.getDay()).slice(0, 3)} ${day} ${pick(EN_MONTHS, month).slice(0, 3)}${other ? ` ${year}` : ''}`;
}

export const dayNames = (language: Language): string[] =>
  [1, 2, 3, 4, 5, 6, 0].map((at) =>
    language === 'vi' ? pick(VI_SHORT, at) : pick(EN_DAYS, at).slice(0, 3)
  );

export const monthTitle = (at: Date, language: Language): string =>
  language === 'vi'
    ? `Tháng ${at.getMonth() + 1}, ${at.getFullYear()}`
    : `${pick(EN_MONTHS, at.getMonth())} ${at.getFullYear()}`;

/** "21–27 December 2026", also over the end of a month or a year. */
export function weekTitle(monday: Date, language: Language): string {
  const sunday = dayOf(monday, 6);
  const [from, to] = [monday, sunday].map((at) => ({
    day: at.getDate(),
    month: at.getMonth(),
    year: at.getFullYear(),
  })) as [Parts, Parts];
  const sameYear = from.year === to.year;
  const sameMonth = sameYear && from.month === to.month;
  if (language === 'vi') {
    const start = sameMonth
      ? `${from.day}`
      : `${from.day}/${from.month + 1}${sameYear ? '' : `/${from.year}`}`;
    return sameMonth
      ? `${start}–${to.day} tháng ${to.month + 1}, ${to.year}`
      : `${start} – ${to.day}/${to.month + 1}/${to.year}`;
  }
  const end = `${to.day} ${pick(EN_MONTHS, to.month)} ${to.year}`;
  if (sameMonth) return `${from.day}–${end}`;
  const start = `${from.day} ${pick(EN_MONTHS, from.month)}`;
  return `${start}${sameYear ? '' : ` ${from.year}`} – ${end}`;
}
type Parts = { day: number; month: number; year: number };
