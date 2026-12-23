import 'server-only';

import type { WorkspaceUserGroupSessionMutationResponse } from '@tuturuuu/internal-api';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import dayjs from 'dayjs';
import {
  addDays,
  privateClient,
  serializeSessions,
  toIsoDate,
} from './session-schedule-data';
import { isExpectedSeriesDate } from './session-schedule-date';
import { listSessionsChangedAlone } from './session-series-fill';
import type { SeriesRow, SessionRow } from './session-schedule-types';

type CancelledDays = NonNullable<
  WorkspaceUserGroupSessionMutationResponse['cancelledDays']
>;
type CancelledDay = CancelledDays['restorable'][number];
type StoredSession = SessionRow & { updated_at: string };
type SeriesRequest = {
  seriesId: string;
  supabase: TypedSupabaseClient;
  wsId: string;
};

/** Whether any student already has an invoice of this class for a tuition month. */
async function isMonthInvoiced(
  supabase: TypedSupabaseClient,
  { group_id, ws_id }: SeriesRow,
  month: string
) {
  // Older invoices name no months. They cover everything before `valid_until`.
  const { data, error } = await supabase
    .from('finance_invoices')
    .select('id, finance_invoice_user_groups!inner(user_group_id)')
    .eq('ws_id', ws_id)
    .eq('finance_invoice_user_groups.user_group_id', group_id)
    .or(
      `subscription_months.ov.{${month}},and(subscription_months.is.null,valid_until.gt.${month})`
    )
    .limit(1);
  if (error) throw error;
  return data.length > 0;
}

async function readSeries({ seriesId, supabase, wsId }: SeriesRequest) {
  const { data, error } = await privateClient(supabase)
    .from('workspace_user_group_session_series')
    .select('*')
    .eq('ws_id', wsId)
    .eq('id', seriesId)
    .maybeSingle();
  if (error) throw error;
  return data as SeriesRow | null;
}

/**
 * The days of a weekly series whose session is cancelled. Invoices count scheduled
 * sessions, so only sessions that have not started, in months without an invoice for
 * the class, can be restored together. Staff restore the others one by one.
 */
export async function listCancelledDays({
  seriesId,
  supabase,
  wsId,
}: SeriesRequest): Promise<CancelledDays> {
  const series = await readSeries({ seriesId, supabase, wsId });
  if (!series) return { oneByOne: [], restorable: [] };

  const { data: rows, error: rowsError } = await privateClient(supabase)
    .from('workspace_user_group_sessions')
    .select('*')
    .eq('ws_id', wsId)
    .eq('series_id', seriesId)
    .eq('status', 'cancelled')
    .gte('recurrence_instance_date', series.start_date)
    .order('recurrence_instance_date');
  if (rowsError) throw rowsError;

  const cancelled = ((rows ?? []) as StoredSession[]).flatMap((row) => {
    const date = row.recurrence_instance_date;
    return date && isExpectedSeriesDate(series, date)
      ? [{ date, month: `${date.slice(0, 7)}-01`, row }]
      : [];
  });
  const isAhead = (row: SessionRow) => dayjs(row.starts_at).isAfter(dayjs());
  const months = new Set(
    cancelled.filter(({ row }) => isAhead(row)).map(({ month }) => month)
  );
  const openMonths = new Set<string>();
  await Promise.all(
    [...months].map(async (month) => {
      if (!(await isMonthInvoiced(supabase, series, month))) {
        openMonths.add(month);
      }
    })
  );

  const result: CancelledDays = { oneByOne: [], restorable: [] };
  for (const { date, month, row } of cancelled) {
    if (isAhead(row) && openMonths.has(month)) {
      result.restorable.push({ date, id: row.id, updatedAt: row.updated_at });
    } else {
      result.oneByOne.push(date);
    }
  }
  return result;
}

/**
 * The days of a new weekly series on which a session of the class was cancelled before.
 * The new series has sessions on them. Cancelling "this and all after" also cancels
 * the sessions that staff cancelled on their own earlier, so the two can't be told
 * apart and every such day is named.
 */
export async function listDaysCancelledBefore(request: SeriesRequest) {
  const series = await readSeries(request);
  if (!series) return [];

  const { data, error } = await privateClient(request.supabase)
    .from('workspace_user_group_sessions')
    .select('*')
    .eq('ws_id', request.wsId)
    .eq('group_id', series.group_id)
    .eq('status', 'cancelled')
    .gte('starts_at', addDays(series.start_date, -1));
  if (error) throw error;

  const days = ((data ?? []) as SessionRow[])
    .map(
      (row) =>
        row.recurrence_instance_date ??
        toIsoDate(row.starts_at, row.start_timezone)
    )
    .filter((day) => isExpectedSeriesDate(series, day));
  return [...new Set(days)].sort();
}

/** Lessons that staff moved on their own, and where their sessions are now. */
async function listMovedSessions(request: SeriesRequest) {
  const series = await readSeries(request);
  if (!series) return [];
  const rows = await listSessionsChangedAlone(
    privateClient(request.supabase),
    series,
    series.start_date
  );
  return rows.map((row) => ({
    date: row.recurrence_instance_date,
    startTimezone: row.start_timezone,
    startsAt: row.starts_at,
  }));
}

/**
 * What the answer to a saved schedule says about its cancelled days and about sessions
 * that did not follow the change, if anything.
 */
export async function describeCancelledDays({
  isNewSchedule,
  ...request
}: SeriesRequest & { isNewSchedule: boolean }): Promise<
  Pick<
    WorkspaceUserGroupSessionMutationResponse,
    'cancelledBefore' | 'cancelledDays' | 'movedSessions'
  >
> {
  try {
    if (isNewSchedule) {
      const cancelledBefore = await listDaysCancelledBefore(request);
      return cancelledBefore.length > 0 ? { cancelledBefore } : {};
    }
    const [cancelledDays, movedSessions] = await Promise.all([
      listCancelledDays(request),
      listMovedSessions(request),
    ]);
    const { oneByOne, restorable } = cancelledDays;
    return {
      ...(oneByOne.length + restorable.length > 0 && { cancelledDays }),
      ...(movedSessions.length > 0 && { movedSessions }),
    };
  } catch (error) {
    // The schedule itself is saved.
    console.error('Failed to list cancelled session days', { error });
    return {};
  }
}

/**
 * Restores the listed days of the series that a session belongs to. Every day is
 * checked again: a session that someone changed since the list was made is left alone.
 */
export async function restoreCancelledDays({
  days,
  sessionId,
  supabase,
  wsId,
}: {
  days: Omit<CancelledDay, 'date'>[];
  sessionId: string;
  supabase: TypedSupabaseClient;
  wsId: string;
}) {
  const privateDb = privateClient(supabase);
  const { data, error } = await privateDb
    .from('workspace_user_group_sessions')
    .select('series_id')
    .eq('ws_id', wsId)
    .eq('id', sessionId)
    .maybeSingle();
  if (error) throw error;
  const current = data as Pick<SessionRow, 'series_id'> | null;
  if (!current) return null;
  if (!current.series_id) return [];

  const { restorable } = await listCancelledDays({
    seriesId: current.series_id,
    supabase,
    wsId,
  });
  const listed = new Set(days.map((day) => `${day.id} ${day.updatedAt}`));
  const restored = await Promise.all(
    restorable
      .filter((day) => listed.has(`${day.id} ${day.updatedAt}`))
      .map(async (day) => {
        // The same check in the write itself, for a change made in this moment.
        const { data, error } = await privateDb
          .from('workspace_user_group_sessions')
          .update({ status: 'scheduled' })
          .eq('ws_id', wsId)
          .eq('id', day.id)
          .eq('status', 'cancelled')
          .eq('updated_at', day.updatedAt)
          .select('*')
          .maybeSingle();
        if (error) throw error;
        return data as SessionRow | null;
      })
  );
  return serializeSessions(
    supabase,
    wsId,
    restored.filter((row) => row !== null)
  );
}
