import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]> }));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      let rows = (db.tables[table] ?? []) as Row[];
      const query: any = {
        select: () => query,
        gt: () => query,
        ilike: () => query,
        lt: () => query,
        order: () => query,
        eq: (column: string, value: unknown) => {
          rows = rows.filter((row) => row[column] === value);
          return query;
        },
        in: (column: string, values: unknown[]) => {
          rows = rows.filter((row) => values.includes(row[column]));
          return query;
        },
        range: async (from: number, to: number) => ({
          data: rows.slice(from, to + 1),
          error: null,
        }),
        single: async () => ({ data: rows[0], error: null }),
        // biome-ignore lint/suspicious/noThenProperty: Supabase queries are awaited directly.
        then: (resolve: (result: unknown) => void) =>
          resolve({ data: rows, error: null }),
      };
      return query;
    },
  }),
}));

import { listCalendarEvents } from './picker-queries';
import { readCalendarEvents } from './queries';

const WS_ID = 'ws-1';

function event(id: string, calendarId: string | null) {
  return {
    id,
    title: id,
    ws_id: WS_ID,
    is_encrypted: false,
    start_at: '2026-12-20T09:00:00.000Z',
    end_at: '2026-12-20T10:00:00.000Z',
    provider: calendarId ? 'google' : 'tuturuuu',
    external_calendar_id: calendarId,
  };
}

const page = (offset: number) => ({
  from: '2026-12-20T00:00:00.000Z',
  limit: 1,
  offset,
  pattern: null,
  to: '2026-12-21T00:00:00.000Z',
  wsId: WS_ID,
});

describe('calendar events in a meeting', () => {
  beforeEach(() => {
    db.tables = {
      workspaces: [{ id: WS_ID, personal: false }],
      calendar_connections: [
        {
          ws_id: WS_ID,
          provider: 'google',
          calendar_id: 'on',
          is_enabled: true,
        },
      ],
      workspace_calendar_events: [
        event('hidden', 'primary'),
        event('own', null),
        event('also hidden', 'primary'),
        event('shown', 'on'),
      ],
    };
  });

  it('pages through the events that the team shows', async () => {
    const read = async (offset: number) => {
      const { rows, more } = await listCalendarEvents(page(offset));
      return [rows.map((row) => row.itemId), more];
    };

    await expect(read(0)).resolves.toEqual([['own'], true]);
    await expect(read(1)).resolves.toEqual([['shown'], false]);
    await expect(read(2)).resolves.toEqual([[], false]);
  });

  it('resolves only events that the team shows', async () => {
    await expect(
      readCalendarEvents(WS_ID, ['hidden', 'own', 'shown'])
    ).resolves.toEqual([
      { id: 'own', title: 'own' },
      { id: 'shown', title: 'shown' },
    ]);
  });
});
