import 'server-only';

import dayjs from 'dayjs';
import { completeSessionRead } from './session-complete-read';
import { ROLLING_MONTHS } from './session-schedule-data';
import {
  addDate,
  buildMissingOccurrence,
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

/**
 * Sessions of a class that staff changed on their own, for lessons from a day on. They
 * have left their weekly series and still know the day of their lesson.
 */
export async function listSessionsChangedAlone(
  privateDb: UntypedSchemaClient,
  { group_id, ws_id }: Pick<SeriesRow, 'group_id' | 'ws_id'>,
  from: string
) {
  const { data, error } = await sessionsTable(privateDb)
    .select('*')
    .eq('ws_id', ws_id)
    .eq('group_id', group_id)
    .eq('status', 'scheduled')
    .is('series_id', null)
    // Imported with only a day, not changed by staff.
    .is('source_legacy_date', null)
    .gte('recurrence_instance_date', from)
    .order('recurrence_instance_date');
  if (error) throw error;
  return (data ?? []) as (SessionRow & { recurrence_instance_date: string })[];
}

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
 * Brings sessions back into their weekly series when staff changed them on their own
 * but not their time, for example to write a note. So a change of all later sessions
 * reaches them too. Opening the calendar does the same.
 */
export async function attachUnmovedSessions(
  privateDb: UntypedSchemaClient,
  series: SeriesRow,
  from: string
) {
  const [alone, { days: ownDays }] = await Promise.all([
    listSessionsChangedAlone(privateDb, series, from),
    listOwn(privateDb, series),
  ]);
  for (const row of alone) {
    const day = row.recurrence_instance_date;
    if (ownDays.has(day) || !isExpectedSeriesDate(series, day)) continue;
    const planned = buildMissingOccurrence(series, null, day);
    if (
      !dayjs(row.starts_at).isSame(planned.startsAt) ||
      !dayjs(row.ends_at).isSame(planned.endsAt)
    ) {
      continue;
    }
    ownDays.add(day);
    const { error } = await sessionsTable(privateDb)
      .update({ series_id: series.id })
      .eq('ws_id', series.ws_id)
      .eq('id', row.id);
    if (error) throw error;
  }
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
 * cancelled gets none, and neither does a lesson that staff moved on its own: that
 * session stays where they put it.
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
  const alone = await listSessionsChangedAlone(
    privateDb,
    series,
    series.start_date
  );
  const movedDays = new Set(alone.map((row) => row.recurrence_instance_date));
  const plannedDays = listPlannedDays(series).filter(
    (day) => !movedDays.has(day)
  );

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
