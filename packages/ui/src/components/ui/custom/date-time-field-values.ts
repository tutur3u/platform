/** Pure helpers for DateTimeField. Times are local wall-clock "HH:mm". */

export type TimeOption = { label: string; value: string };

const pad = (value: number) => value.toString().padStart(2, '0');

export function timeOfDay(value: Date) {
  return `${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** The given day at "HH:mm", keeping the day's calendar date. */
export function withTime(day: Date, time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  const next = new Date(day);
  next.setHours(hours ?? 0, minutes ?? 0, 0, 0);
  return next;
}

/**
 * A newly picked day keeps the current time of day. Without one, or when that
 * time is before `minDate` on the same day, it takes the first step at or
 * after `minDate` (or 09:00 when there is no minimum).
 */
export function withDay(
  day: Date,
  current: Date | undefined,
  minDate: Date | undefined,
  stepMinutes: number
) {
  const kept = withTime(day, current ? timeOfDay(current) : '09:00');
  if (!minDate || kept >= minDate) return kept;
  return roundUpToStep(minDate, stepMinutes);
}

/** The first local wall-clock step at or after `value`. */
export function roundUpToStep(value: Date, stepMinutes: number) {
  const next = new Date(value);
  const hadSeconds = next.getSeconds() > 0 || next.getMilliseconds() > 0;
  next.setSeconds(0, 0);
  const over = (next.getHours() * 60 + next.getMinutes()) % stepMinutes;
  if (over === 0 && !hadSeconds) return next;
  next.setMinutes(next.getMinutes() + (stepMinutes - over));
  return next;
}

/**
 * Evenly spaced times for one day, labeled for the locale. Times before
 * `minDate` on its own day are left out. A chosen time between steps stays
 * listed so the select can show it.
 */
export function timeOptionsForDay({
  day,
  locale,
  minDate,
  stepMinutes,
}: {
  day?: Date;
  locale?: string;
  minDate?: Date;
  stepMinutes: number;
}): TimeOption[] {
  const base = day ?? new Date();
  const formatter = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
  const values = new Set<string>();
  for (let minute = 0; minute < 24 * 60; minute += stepMinutes) {
    values.add(`${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`);
  }
  if (day) values.add(timeOfDay(day));
  return [...values]
    .sort()
    .map((value) => ({ date: withTime(base, value), value }))
    .filter(
      ({ date, value }) =>
        !minDate ||
        !sameDay(date, minDate) ||
        date >= minDate ||
        (day !== undefined && value === timeOfDay(day))
    )
    .map(({ date, value }) => ({ label: formatter.format(date), value }));
}
