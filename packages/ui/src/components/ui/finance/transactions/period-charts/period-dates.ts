import type { TransactionViewMode } from '@tuturuuu/types/primitives/TransactionPeriod';
import dayjs from 'dayjs';
import timezonePlugin from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_FORMAT = 'YYYY-MM-DD';
const PERIOD_UNITS = {
  monthly: 'month',
  weekly: 'week',
  yearly: 'year',
} as const;

/** The calendar date of a period boundary in the given time zone. */
function toLocalDate(value: string, timezone: string) {
  return DATE_ONLY.test(value)
    ? value
    : dayjs(value).tz(timezone).format(DATE_FORMAT);
}

/**
 * First and last calendar day of a period. The server sends the start as an
 * instant: midnight in Vietnam reads as the previous day in UTC.
 */
export function getPeriodDates({
  periodEnd,
  periodStart,
  timezone,
  viewMode,
}: {
  periodEnd?: string;
  periodStart: string;
  timezone: string;
  viewMode: TransactionViewMode;
}) {
  const start = toLocalDate(periodStart, timezone);
  if (periodEnd) return { end: toLocalDate(periodEnd, timezone), start };
  if (viewMode === 'daily') return { end: start, start };

  // Counted in UTC so the reader's own time zone cannot shift a day.
  const end = dayjs
    .utc(start)
    .add(1, PERIOD_UNITS[viewMode])
    .subtract(1, 'day')
    .format(DATE_FORMAT);
  return { end, start };
}
