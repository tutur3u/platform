import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, string | boolean | null>;
const db = vi.hoisted(() => ({ rows: [] as Row[] }));

vi.mock('server-only', () => ({}));
/** Applies the filters, order and range of a read to `db.rows`. */
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      // Reads of a personal workspace, which shows every event.
      const read = {
        eq: async () => ({ data: [], error: null }),
        single: async () => ({ data: { personal: true }, error: null }),
      };
      if (table === 'workspaces' || table === 'calendar_connections')
        return { select: () => ({ eq: () => read }) };
      if (table !== 'workspace_calendar_events')
        throw new Error('Unexpected table');
      let rows = [...db.rows];
      const order: string[] = [];
      const keep = (test: (row: Row) => boolean) => {
        rows = rows.filter(test);
        return query;
      };
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) =>
          keep((row) => row[column] === value),
        lt: (column: string, value: string) =>
          keep((row) => String(row[column]) < value),
        lte: (column: string, value: string) =>
          keep((row) => String(row[column]) <= value),
        gt: (column: string, value: string) =>
          keep((row) => String(row[column]) > value),
        gte: (column: string, value: string) =>
          keep((row) => String(row[column]) >= value),
        order: (column: string) => {
          order.push(column);
          return query;
        },
        range: async (from: number, to: number) => ({
          data: rows
            .sort((a, b) => {
              for (const column of order) {
                const result = String(a[column]).localeCompare(
                  String(b[column])
                );
                if (result) return result;
              }
              return 0;
            })
            .slice(from, to + 1),
          error: null,
        }),
      };
      return query;
    },
  }),
}));

const { listCalendarEvents } = await import('./picker-queries');

const event = (id: string, over: Row = {}): Row => ({
  id,
  title: id,
  ws_id: 'ws',
  is_encrypted: false,
  start_at: '2026-12-08T09:00:00.000Z',
  end_at: '2026-12-08T10:00:00.000Z',
  ...over,
});
const list = (offset = 0, limit = 50) =>
  listCalendarEvents({
    wsId: 'ws',
    pattern: null,
    offset,
    limit,
    from: '2026-12-07T05:00:00.000Z',
    to: '2027-01-07T05:00:00.000Z',
  });

beforeEach(() => {
  db.rows = [];
});

describe('calendar events in the workspace item picker', () => {
  it('lists every event that overlaps the window, also one that already runs', async () => {
    db.rows = [
      event('over', {
        start_at: '2026-12-01T09:00:00.000Z',
        end_at: '2026-12-07T05:00:00.000Z',
      }),
      event('running', {
        start_at: '2026-12-01T09:00:00.000Z',
        end_at: '2026-12-20T09:00:00.000Z',
      }),
      event('inside'),
      event('later', {
        start_at: '2027-01-07T05:00:00.000Z',
        end_at: '2027-01-07T06:00:00.000Z',
      }),
      event('encrypted', { is_encrypted: true }),
      event('elsewhere', { ws_id: 'other' }),
    ];
    expect((await list()).rows).toEqual([
      { itemId: 'running', title: 'running', date: '2026-12-01T09:00:00.000Z' },
      { itemId: 'inside', title: 'inside', date: '2026-12-08T09:00:00.000Z' },
    ]);
  });

  it('lists an event once when it is stored once per source', async () => {
    db.rows = [
      event('a-native', { title: 'Launch', provider: 'tuturuuu' }),
      event('b-google', {
        title: 'Launch',
        provider: 'google',
        external_event_id: 'g1',
      }),
      event('c-other', { title: 'Lunch', provider: 'google' }),
    ];
    expect(await list()).toEqual({
      rows: [
        {
          itemId: 'a-native',
          title: 'Launch',
          date: '2026-12-08T09:00:00.000Z',
        },
        { itemId: 'c-other', title: 'Lunch', date: '2026-12-08T09:00:00.000Z' },
      ],
      more: false,
    });
  });

  it('keeps two own events that look the same', async () => {
    db.rows = [
      event('a', { title: 'Focus', provider: 'tuturuuu' }),
      event('b', { title: 'Focus', provider: 'tuturuuu' }),
    ];
    const { rows } = await list();
    expect(rows.map((row) => row.itemId)).toEqual(['a', 'b']);
  });

  it('recognises a copy across pages and still reaches every event', async () => {
    db.rows = [
      event('a-native', { title: 'Launch', provider: 'tuturuuu' }),
      event('b-google', { title: 'Launch', provider: 'google' }),
      event('c-last', { title: 'Lunch', provider: 'google' }),
    ];
    const pages = [await list(0, 1), await list(1, 1), await list(2, 1)];
    expect(pages.map((page) => page.rows.map((row) => row.itemId))).toEqual([
      ['a-native'],
      [],
      ['c-last'],
    ]);
    expect(pages.map((page) => page.more)).toEqual([true, true, false]);
  });
});
