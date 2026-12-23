import 'server-only';

import { addDays } from './session-schedule-data';
import { compareIsoDate, isExpectedSeriesDate } from './session-schedule-date';
import type {
  SeriesRow,
  SessionRow,
  UntypedSchemaClient,
} from './session-schedule-types';

const seriesTable = (privateDb: UntypedSchemaClient) =>
  privateDb.from('workspace_user_group_session_series');

/**
 * Ends a weekly series before a day whose sessions are being cancelled. A series
 * always covers at least its first day, so when that day is cancelled too, the
 * series ends there and keeps only that cancelled session.
 */
export async function endSeriesBefore({
  day,
  privateDb,
  seriesId,
  wsId,
}: {
  day: string;
  privateDb: UntypedSchemaClient;
  seriesId: string;
  wsId: string;
}) {
  const { data, error } = await seriesTable(privateDb)
    .select('start_date')
    .eq('ws_id', wsId)
    .eq('id', seriesId)
    .maybeSingle();
  if (error) throw error;
  const series = data as Pick<SeriesRow, 'start_date'> | null;
  if (!series) return;

  const dayBefore = addDays(day, -1);
  const { error: updateError } = await seriesTable(privateDb)
    .update({
      until_date:
        compareIsoDate(dayBefore, series.start_date) < 0
          ? series.start_date
          : dayBefore,
    })
    .eq('ws_id', wsId)
    .eq('id', seriesId);
  if (updateError) throw updateError;
}

/**
 * Lets a weekly series take over the cancelled sessions on its days. They may be left
 * from a plan of the class that has ended, or from a session that was changed on its
 * own. They stay cancelled and keep their notes. Without this, filling the series would
 * create a second, scheduled session on a day that staff cancelled.
 */
export async function takeOverCancelledSessions(
  privateDb: UntypedSchemaClient,
  series: SeriesRow
) {
  const sessionsFromStart = () =>
    privateDb
      .from('workspace_user_group_sessions')
      .select('*')
      .eq('ws_id', series.ws_id)
      .gte('recurrence_instance_date', series.start_date);
  const [cancelled, own, all] = await Promise.all([
    sessionsFromStart()
      .eq('group_id', series.group_id)
      .eq('status', 'cancelled'),
    sessionsFromStart().eq('series_id', series.id),
    seriesTable(privateDb)
      .select('*')
      .eq('ws_id', series.ws_id)
      .eq('group_id', series.group_id),
  ]);
  const readError = cancelled.error ?? own.error ?? all.error;
  if (readError) throw readError;

  const seriesById = new Map(
    ((all.data ?? []) as SeriesRow[]).map((one) => [one.id, one])
  );
  const takenDays = new Set(
    ((own.data ?? []) as SessionRow[]).map(
      (row) => row.recurrence_instance_date
    )
  );
  const ownerOf = (row: SessionRow) =>
    row.series_id ? seriesById.get(row.series_id) : undefined;
  // What `endSeriesBefore` leaves of a series that was cancelled from its first day.
  const hasOneDay = (one: SeriesRow) => one.start_date === one.until_date;
  const rows = ((cancelled.data ?? []) as SessionRow[]).filter((row) => {
    const day = row.recurrence_instance_date;
    if (!day || takenDays.has(day) || !isExpectedSeriesDate(series, day)) {
      return false;
    }
    const owner = ownerOf(row);
    // A day that another series still has belongs to that series.
    if (owner && !hasOneDay(owner) && isExpectedSeriesDate(owner, day)) {
      return false;
    }
    takenDays.add(day);
    return true;
  });

  await Promise.all(
    rows.map(async (row) => {
      const owner = ownerOf(row);
      if (
        owner &&
        hasOneDay(owner) &&
        owner.start_date === row.recurrence_instance_date
      ) {
        // It would plan its only day again. It goes first, so that nothing plans the
        // day when this stops here, and saving again takes the session over.
        const { error } = await seriesTable(privateDb)
          .delete()
          .eq('ws_id', series.ws_id)
          .eq('id', owner.id)
          .eq('start_date', owner.start_date)
          .eq('until_date', owner.start_date);
        if (error) throw error;
      }

      const { error } = await privateDb
        .from('workspace_user_group_sessions')
        .update({ series_id: series.id })
        .eq('ws_id', series.ws_id)
        .eq('id', row.id);
      if (error) throw error;
    })
  );
}

/**
 * Gives a weekly series new values from a day on. Earlier days stay in the old
 * series and a new one takes over. When there is no earlier day, the series itself
 * is changed: an old series without days can't be stored.
 *
 * Returns the series that now applies and the stored sessions from that day on. A
 * cancelled one stays cancelled: only staff bring a session back.
 */
export async function replaceSeriesFrom({
  day,
  privateDb,
  series,
  values,
}: {
  day: string;
  privateDb: UntypedSchemaClient;
  series: SeriesRow;
  values: Omit<SeriesRow, 'id'>;
}) {
  const dayBefore = addDays(day, -1);
  const hasEarlierDays = compareIsoDate(dayBefore, series.start_date) >= 0;

  const { data: rows, error: rowsError } = await privateDb
    .from('workspace_user_group_sessions')
    .select('*')
    .eq('ws_id', series.ws_id)
    .eq('series_id', series.id)
    .gte('recurrence_instance_date', day);
  if (rowsError) throw rowsError;

  if (hasEarlierDays) {
    const { error } = await seriesTable(privateDb)
      .update({ until_date: dayBefore })
      .eq('ws_id', series.ws_id)
      .eq('id', series.id);
    if (error) throw error;
  }
  const { data, error } = await (
    hasEarlierDays
      ? seriesTable(privateDb).insert(values)
      : seriesTable(privateDb)
          .update(values)
          .eq('ws_id', series.ws_id)
          .eq('id', series.id)
  )
    .select('*')
    .single();
  if (error) throw error;

  return {
    affectedRows: (rows ?? []) as SessionRow[],
    newSeries: data as SeriesRow,
  };
}
