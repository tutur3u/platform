import type { WorkspaceUserGroupMissingSessionOccurrence } from '@tuturuuu/internal-api';
import dayjs from 'dayjs';
import '../dayjs-setup';
import type { SeriesRow } from './session-schedule-types';

export function normalizeDbTime(value: string) {
  return value.length === 5 ? `${value}:00` : value;
}

export function compareIsoDate(a: string, b: string) {
  return a.localeCompare(b);
}

export function addDate(date: string, days: number) {
  return dayjs(date).add(days, 'day').format('YYYY-MM-DD');
}

export function buildSeriesTimestamp(
  date: string,
  time: string,
  timezone: string
) {
  return dayjs
    .tz(`${date} ${normalizeDbTime(time)}`, 'YYYY-MM-DD HH:mm:ss', timezone)
    .toISOString();
}

export function isSeriesDateInActiveInterval(series: SeriesRow, date: string) {
  if (compareIsoDate(date, series.start_date) < 0) return false;
  if (series.until_date && compareIsoDate(date, series.until_date) > 0) {
    return false;
  }

  const daysSinceStart = dayjs(date).diff(dayjs(series.start_date), 'day');
  if (daysSinceStart < 0) return false;

  const weeksSinceStart = Math.floor(daysSinceStart / 7);
  return weeksSinceStart % Math.max(series.interval_weeks, 1) === 0;
}

export function isExpectedSeriesDate(series: SeriesRow, date: string) {
  if (!isSeriesDateInActiveInterval(series, date)) return false;

  const day = dayjs(date).day();
  return series.days_of_week.includes(day);
}

/** The lesson a weekly series has on a day by its plan. */
export function buildMissingOccurrence(
  series: SeriesRow,
  groupName: string | null,
  date: string
): WorkspaceUserGroupMissingSessionOccurrence {
  const startsAt = buildSeriesTimestamp(
    date,
    series.start_time,
    series.start_timezone
  );
  const endDate =
    normalizeDbTime(series.end_time) <= normalizeDbTime(series.start_time)
      ? addDate(date, 1)
      : date;

  return {
    date,
    description: series.description,
    descriptionJson: series.description_json,
    endTimezone: series.end_timezone,
    endsAt: buildSeriesTimestamp(endDate, series.end_time, series.end_timezone),
    groupId: series.group_id,
    groupName,
    seriesId: series.id,
    startTimezone: series.start_timezone,
    startsAt,
    title: series.title,
  };
}

/** What the session of a weekly series on a day takes from the plan, without its note. */
export function buildPlannedSession(series: SeriesRow, date: string) {
  const { endsAt, startsAt } = buildMissingOccurrence(series, null, date);
  return {
    end_timezone: series.end_timezone,
    ends_at: endsAt,
    group_id: series.group_id,
    source: series.source ?? 'series',
    start_timezone: series.start_timezone,
    starts_at: startsAt,
    title: series.title,
  };
}
