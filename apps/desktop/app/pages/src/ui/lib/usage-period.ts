import { dayOf, dateLocale, showDate, showPeriod } from './dates';

const DAY = 86_400_000;
export const PERIODS = ['today', 'last7', 'last30', 'month', 'own'] as const;
export type PeriodId = (typeof PERIODS)[number];
/** The most days of usage that are read at once. */
export const MOST_DAYS = 366;

/** Whole days on the person's own calendar, and the moments they start and end. */
export interface Period { id: PeriodId; start: string; end: string; first: number; last: number; valid: boolean; tooLong: boolean }

/** The day of a moment on this computer's calendar, as YYYY-MM-DD. */
export const localDay = (time: number) => new Date(time).toLocaleDateString('sv-SE');
export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export function periodOf(id: PeriodId, own: { start: string; end: string }, now = Date.now(), most = MOST_DAYS): Period {
  const today = localDay(now);
  const start = id === 'own' ? own.start : id === 'today' ? today : id === 'last7' ? addDays(today, -6) : id === 'last30' ? addDays(today, -29) : `${today.slice(0, 7)}-01`;
  const end = id === 'own' ? own.end : today;
  const [first, last] = [Date.parse(`${start}T00:00:00`), Date.parse(`${end}T23:59:59.999`)];
  const tooLong = ((dayOf(end) ?? 0) - (dayOf(start) ?? 0)) / DAY >= most;
  return { id, start, end, first, last, tooLong, valid: Number.isFinite(first) && Number.isFinite(last) && first <= last && !tooLong };
}

/** Days somebody chose, as words: "3–9 Dec 2026", or one date. */
export const daysText = (start: string, end: string, language: string) => start === end ? showDate(start, language) : showPeriod(start, end, language);

export const STEPS = ['day', 'week', 'month'] as const;
export type Step = (typeof STEPS)[number];

/** The first day of the day, week or month that a day is in. A week starts on Monday. */
export function stepStart(day: string, step: Step) {
  if (step === 'day') return day;
  if (step === 'month') return `${day.slice(0, 7)}-01`;
  return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

export function stepEnd(first: string, step: Step) {
  return step === 'day' ? first : step === 'week' ? addDays(first, 6) : addDays(stepStart(addDays(first, 31), 'month'), -1);
}

/** A day, week or month in words: "Tue, 22 Dec 2026", "21–27 Dec 2026" or "December 2026". */
export function stepText(first: string, step: Step, language: string) {
  if (step !== 'day') return showPeriod(first, stepEnd(first, step), language);
  const time = dayOf(first);
  if (time === null) return first;
  return `${new Intl.DateTimeFormat(dateLocale(language), { weekday: 'short', timeZone: 'UTC' }).format(time)}, ${showDate(first, language)}`;
}
