import 'server-only';

import dayjs from 'dayjs';
import { completeSessionRead } from './session-complete-read';
import { ROLLING_MONTHS } from './session-schedule-data';
import {
  addDate,
  buildPlannedSession,
  compareIsoDate,
  isExpectedSeriesDate,
} from './session-schedule-date';
import type {
  SeriesRow,
  SessionRow,
  UntypedSchemaClient,
} from './session-schedule-types';
import { takeOverCancelledSessions } from './session-series-split';

const sessionsTable = (privateDb: UntypedSchemaClient) =>
  privateDb.from('workspace_user_group_sessions');

async function listOwn(privateDb: UntypedSchemaClient, series: SeriesRow) {
  const { data: rows } = await completeSessionRead<SessionRow>(() =>
    sessionsTable(privateDb)
      .select('*', { count: 'exact' })
      .eq('ws_id', series.ws_id)
      .eq('series_id', series.id)
  );
  return {
    rows,
    days: new Set(rows.map((row) => row.recurrence_instance_date)),
    ids: new Set(rows.map((row) => row.id)),
  };
}

/**
 * The days a series has sessions for. A series without a last day has them for a year
 * from its start, like in the database function that fills a new series.
 */
function listPlannedDays(series: SeriesRow) {
  const lastDay =
    series.until_date ??
    [dayjs(series.start_date), dayjs()]
      .map((from) => from.add(ROLLING_MONTHS, 'month').format('YYYY-MM-DD'))
      .sort()[0] ??
    series.start_date;
  const days: string[] = [];
  for (
    let day = series.start_date;
    compareIsoDate(day, lastDay) <= 0;
    day = addDate(day, 1)
  ) {
    if (isExpectedSeriesDate(series, day)) days.push(day);
  }
  return days;
}

/**
 * Gives stored sessions on days of the series its times and title. A cancelled one can
 * have older times when its day comes back into the plan. It stays cancelled, but with
 * other times the calendar and invoices would plan its day again.
 */
async function alignSessions(
  privateDb: UntypedSchemaClient,
  series: SeriesRow,
  rows: SessionRow[]
) {
  await Promise.all(
    rows.map(async (row) => {
      const day = row.recurrence_instance_date;
      if (!day || !isExpectedSeriesDate(series, day)) return;
      const planned = buildPlannedSession(series, day);
      if (
        dayjs(row.starts_at).isSame(planned.starts_at) &&
        dayjs(row.ends_at).isSame(planned.ends_at) &&
        row.start_timezone === planned.start_timezone &&
        row.end_timezone === planned.end_timezone &&
        row.title === planned.title
      ) {
        return;
      }
      const { error } = await sessionsTable(privateDb)
        .update(planned)
        .eq('ws_id', series.ws_id)
        .eq('id', row.id);
      if (error) throw error;
    })
  );
}

/**
 * Creates the missing sessions of an existing weekly series. A day whose session is
 * cancelled gets none.
 *
 * The database function is only for new series. It also replaces the notes of sessions
 * that are already there.
 *
 * Returns the ids of the sessions that were there before.
 */
export async function fillSeries(
  privateDb: UntypedSchemaClient,
  series: SeriesRow
) {
  await takeOverCancelledSessions(privateDb, series);
  const plannedDays = listPlannedDays(series);

  for (let attempt = 1; ; attempt++) {
    const own = await listOwn(privateDb, series);
    if (attempt === 1) await alignSessions(privateDb, series, own.rows);
    const missingDays = plannedDays.filter((day) => !own.days.has(day));
    if (missingDays.length === 0) return own.ids;
    const { error } = await sessionsTable(privateDb).insert(
      missingDays.map((day) => ({
        ...buildPlannedSession(series, day),
        description: series.description,
        description_json: series.description_json,
        recurrence_instance_date: day,
        series_id: series.id,
        ws_id: series.ws_id,
      }))
    );
    if (!error) return own.ids;
    // Someone may have created one of them in the calendar at the same moment.
    if ((error as { code?: string }).code !== '23505' || attempt === 3) {
      throw error;
    }
  }
}
