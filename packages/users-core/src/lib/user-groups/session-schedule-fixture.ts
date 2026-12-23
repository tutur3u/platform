import type { UpdateWorkspaceUserGroupSessionPayload } from '@tuturuuu/internal-api';
import dayjs from 'dayjs';
import { expect } from 'vitest';
import {
  cancelUserGroupSession,
  createUserGroupSession,
  listMissingUserGroupSessionOccurrences,
  updateUserGroupSession,
} from './session-schedule';
import { addDate, buildSeriesTimestamp } from './session-schedule-date';
import type { SeriesRow, SessionRow } from './session-schedule-types';

type Row = Record<string, unknown>;

const SERIES = 'workspace_user_group_session_series';
const SESSIONS = 'workspace_user_group_sessions';
export const wsId = '00000000-0000-4000-8000-000000000001';
export const groupId = '00000000-0000-4000-8000-000000000101';
export const zone = 'Asia/Ho_Chi_Minh';

/**
 * The schedule tables in memory. As in the database: the check on a series' last day,
 * at most 1,000 rows in an answer, one session per day of a series, the time of the last change and the function that
 * fills a series, which also replaces the notes of sessions that are already there.
 */
function scheduleDatabase() {
  const tables: Record<string, Row[]> = {
    workspace_user_groups: [{ id: groupId, name: 'Class', ws_id: wsId }],
  };
  let nextId = 0;
  let changes = 0;
  let isInvoiceReadBroken = false;
  let writesUntilFailure = 0;
  let beforeFirstWrite: (() => unknown) | undefined;
  // Later than any change before it, like the trigger on the sessions.
  const changedNow = () => ({
    updated_at: new Date(Date.UTC(2026, 11, 23) + changes++).toISOString(),
  });
  const table = (name: string) => {
    tables[name] ??= [];
    return tables[name];
  };
  const series = () => table(SERIES) as SeriesRow[];
  const sessions = () => table(SESSIONS) as SessionRow[];
  const add = (name: string, row: Row) => {
    const stored: Row = {
      id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      ...(name === SESSIONS ? { status: 'scheduled', ...changedNow() } : {}),
      ...row,
    };
    table(name).push(stored);
    return stored;
  };

  const from = (name: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let write: 'delete' | 'insert' | 'update' | undefined;
    let values: Row = {};
    let inserted: Row[] = [];
    let sortKey = '';
    let oneRow = false;

    const run = async () => {
      if (write) {
        const colleague = beforeFirstWrite;
        beforeFirstWrite = undefined;
        await colleague?.();
      }
      if (write && writesUntilFailure > 0 && --writesUntilFailure === 0) {
        return { data: null, error: { message: 'the write failed' } };
      }
      if (name === 'finance_invoices' && isInvoiceReadBroken) {
        return { data: null, error: { message: 'invoices can not be read' } };
      }
      const stored = write === 'insert' ? [] : table(name).filter(matches);
      if (name === SERIES && (write === 'insert' || write === 'update')) {
        const next = (write === 'insert' ? [{}] : stored).map(
          (row) => ({ ...row, ...values }) as SeriesRow
        );
        const isRefused = next.some(
          (row) => row.until_date && row.until_date < row.start_date
        );
        if (isRefused) return { data: null, error: { code: '23514' } };
      }
      const isStored = (row: Row) =>
        sessions().some(
          (one) =>
            one.series_id === row.series_id &&
            one.recurrence_instance_date === row.recurrence_instance_date
        );
      if (
        name === SESSIONS &&
        inserted.some(
          (row) => write === 'insert' && row.series_id && isStored(row)
        )
      ) {
        return { data: null, error: { code: '23505' } };
      }
      const chosen =
        write === 'insert' ? inserted.map((row) => add(name, row)) : stored;
      if (write === 'update') {
        for (const row of chosen) Object.assign(row, values, changedNow());
      }
      if (write === 'delete') {
        tables[name] = table(name).filter((row) => !chosen.includes(row));
      }
      const found = chosen
        .map((row) => ({ ...row }))
        .sort((a, b) => String(a[sortKey]).localeCompare(String(b[sortKey])));
      return {
        count: found.length,
        data: oneRow ? (found[0] ?? null) : found.slice(0, 1000),
        error: null,
      };
    };
    const matches = (row: Row) => filters.every((filter) => filter(row));
    const where = (filter: (row: Row) => boolean) => {
      filters.push(filter);
      return builder;
    };
    const change =
      (kind: typeof write) =>
      (next: Row | Row[] = {}) => {
        write = kind;
        inserted = [next].flat();
        values = inserted[0] ?? {};
        return builder;
      };
    const one = () => {
      oneRow = true;
      return builder;
    };
    const builder: Record<string, unknown> = {
      delete: change('delete'),
      eq: (key: string, value: unknown) => where((row) => row[key] === value),
      gt: (key: string, value: string) =>
        where((row) => row[key] != null && String(row[key]) > value),
      gte: (key: string, value: string) =>
        where((row) => row[key] != null && String(row[key]) >= value),
      in: (key: string, allowed: unknown[]) =>
        where((row) => allowed.includes(row[key])),
      insert: change('insert'),
      is: (key: string, value: null) =>
        where((row) => (row[key] ?? null) === value),
      limit: () => builder,
      lte: (key: string, value: string) =>
        where((row) => row[key] != null && String(row[key]) <= value),
      maybeSingle: one,
      // The only such filter asks for the invoices that cover a month.
      or: (text: string) => {
        const month = text.match(/ov\.\{([\d-]+)\}/u)?.[1] ?? '';
        expect(text).toBe(
          `subscription_months.ov.{${month}},and(subscription_months.is.null,valid_until.gt.${month})`
        );
        return where((row) =>
          row.subscription_months
            ? (row.subscription_months as string[]).includes(month)
            : Date.parse(String(row.valid_until)) > Date.parse(month)
        );
      },
      order: (key: string) => {
        sortKey = key;
        return builder;
      },
      range: () => builder,
      select: () => builder,
      single: one,
      then: (
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown
      ) => run().then(resolve, reject),
      update: change('update'),
    };
    return builder;
  };

  const rpc = async (_: string, args: Row = {}) => {
    const one = series().find(({ id }) => id === args.p_series_id);
    if (!one) throw new Error('session_series_not_found');
    const until = String(args.p_until);
    const last =
      one.until_date && one.until_date < until ? one.until_date : until;
    for (let day = one.start_date; day <= last; day = addDate(day, 1)) {
      if (!one.days_of_week.includes(dayjs(day).day())) continue;
      const values = {
        description: one.description,
        description_json: one.description_json,
        end_timezone: one.end_timezone,
        ends_at: buildSeriesTimestamp(day, one.end_time, one.end_timezone),
        group_id: one.group_id,
        source: one.source,
        start_timezone: one.start_timezone,
        starts_at: buildSeriesTimestamp(
          day,
          one.start_time,
          one.start_timezone
        ),
        title: one.title,
        ws_id: one.ws_id,
      };
      const stored = sessions().find(
        (row) =>
          row.series_id === one.id && row.recurrence_instance_date === day
      );
      if (stored) Object.assign(stored, values, changedNow());
      else {
        add(SESSIONS, {
          ...values,
          recurrence_instance_date: day,
          series_id: one.id,
        });
      }
    }
    return { data: null, error: null };
  };

  return {
    call: {
      supabase: { from, schema: () => ({ from, rpc }) } as never,
      wsId,
    },
    /** An invoice of a student for this class, or for another one. */
    invoice: (months: string[] | null, validUntil: string, group = groupId) =>
      add('finance_invoices', {
        'finance_invoice_user_groups.user_group_id': group,
        subscription_months: months,
        valid_until: validUntil,
        ws_id: wsId,
      }),
    breakInvoiceRead: () => {
      isInvoiceReadBroken = true;
    },
    /** Lets a write fail: 1 is the next one, 2 the one after it. */
    breakWrite: (number: number) => {
      writesUntilFailure = number;
    },
    /** What a colleague does after everything was read and before the first write. */
    beforeNextWrite: (action: () => unknown) => {
      beforeFirstWrite = action;
    },
    rows: table,
    series,
    sessions,
  };
}

const at = (day: string, time: string) => buildSeriesTimestamp(day, time, zone);
/** 90 minutes, as the calendar sends a dragged session. */
export const slot = (day: string, start: string) => ({
  endsAt: dayjs(at(day, start)).add(90, 'minute').toISOString(),
  startsAt: at(day, start),
});

/** A class on Saturdays and Sundays at 17:30, from 19 December to 10 January. */
export async function weekendClass() {
  const db = scheduleDatabase();
  await createUserGroupSession({
    ...db.call,
    payload: {
      ...slot('2026-12-19', '17:30'),
      endTimezone: zone,
      groupId,
      recurrence: {
        daysOfWeek: [0, 6],
        intervalWeeks: 1,
        untilDate: '2027-01-10',
      },
      startTimezone: zone,
      title: 'Class',
    },
  });
  const local = (row: SessionRow) =>
    dayjs(row.starts_at).tz(zone).format('MM-DD HH:mm');
  const on = (day: string) => {
    const rows = db
      .sessions()
      .filter(
        (row) =>
          row.status === 'scheduled' && local(row).startsWith(day.slice(5))
      );
    expect(rows).toHaveLength(1);
    return rows[0] as SessionRow;
  };
  return {
    ...db,
    /** "This session and all after it", moved to another day or time. */
    move: (day: string, to: string, start: string, daysOfWeek?: number[]) =>
      updateUserGroupSession({
        ...db.call,
        payload: {
          ...slot(to, start),
          recurrence: daysOfWeek && { daysOfWeek, untilDate: '2027-01-10' },
          scope: 'future',
        },
        sessionId: on(day).id,
      }),
    /** "This session and all after it", with anything else that staff can change. */
    change: (day: string, payload: UpdateWorkspaceUserGroupSessionPayload) =>
      updateUserGroupSession({
        ...db.call,
        payload: { scope: 'future', ...payload },
        sessionId: on(day).id,
      }),
    cancel: (day: string, scope: 'future' | 'once' = 'future') =>
      cancelUserGroupSession({ ...db.call, scope, sessionId: on(day).id }),
    /** Changes one session on its own, so it leaves the weekly plan. */
    moveOnce: (day: string, start: string, to = day) =>
      updateUserGroupSession({
        ...db.call,
        payload: slot(to, start),
        sessionId: on(day).id,
      }),
    /** The stored sessions of a day, scheduled or not. */
    storedOn: (day: string) =>
      db.sessions().filter((row) => row.recurrence_instance_date === day),
    held: () =>
      db
        .sessions()
        .filter((row) => row.status === 'scheduled')
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
        .map(local),
    /** Days the schedule plans although no session is stored for them. */
    missing: async () =>
      (
        await listMissingUserGroupSessionOccurrences({
          ...db.call,
          from: at('2026-12-01', '00:00'),
          reconcile: false,
          to: at('2027-02-01', '00:00'),
        })
      ).map(({ date }) => date),
    on,
  };
}
