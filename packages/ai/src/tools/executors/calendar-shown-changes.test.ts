import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MiraToolContext } from '../mira-tool-types';
import { executeDeleteEvent, executeUpdateEvent } from './calendar';

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('./calendar-automation', () => ({
  executeCalendarAutomation: vi.fn(),
}));

type Row = Record<string, unknown>;

const event = (id: string, calendarId: string | null, wsId = 'ws-1') => ({
  id,
  ws_id: wsId,
  provider: calendarId ? 'google' : 'tuturuuu',
  external_calendar_id: calendarId,
  google_calendar_id: null,
  scheduling_metadata: null,
});
const tables: Record<string, Row[]> = {
  workspaces: [{ id: 'ws-1', personal: false }],
  calendar_connections: [
    { ws_id: 'ws-1', provider: 'google', calendar_id: 'on', is_enabled: true },
    {
      ws_id: 'ws-1',
      provider: 'google',
      calendar_id: 'off',
      is_enabled: false,
    },
  ],
  workspace_calendar_events: [
    event('own', null),
    event('shown', 'on'),
    event('hidden', 'off'),
    event('elsewhere', null, 'ws-2'),
  ],
};
let writes: { op: string; ids: unknown[] }[];

/** Reads and writes the rows above; `failing` is a table without an answer. */
function store(failing?: string) {
  const from = (table: string) => {
    let op = 'select';
    let rows = tables[table] ?? [];
    const run = () => {
      if (table === failing)
        return { data: null, error: { message: 'private diagnostic' } };
      if (op !== 'select') writes.push({ op, ids: rows.map(({ id }) => id) });
      return { data: rows, error: null };
    };
    const one = async () => {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    };
    const change = (name: string) => () => {
      op = name;
      return query;
    };
    const query: any = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      update: change('update'),
      delete: change('delete'),
      single: one,
      maybeSingle: one,
      then: (resolve: (value: unknown) => unknown) => resolve(run()),
    };
    return query;
  };
  return { from };
}

// Meet gives its own client and no request, so nothing goes through Calendar.
const context = (failing?: string) =>
  ({
    userId: 'user-1',
    wsId: 'ws-1',
    supabase: store(failing),
  }) as unknown as MiraToolContext;

describe.each([
  ['update', executeUpdateEvent],
  ['delete', executeDeleteEvent],
] as const)('an event %s without a request', (op, execute) => {
  const change = (eventId: string, failing?: string) =>
    execute({ eventId, startAt: '2026-12-20T09:00:00Z' }, context(failing));

  beforeEach(() => {
    writes = [];
    mocks.admin.mockReset();
    mocks.admin.mockImplementation(async () => store());
  });

  it.each(['own', 'shown'])('changes the %s event', async (eventId) => {
    await expect(change(eventId)).resolves.toMatchObject({ success: true });
    expect(writes).toEqual([{ op, ids: [eventId] }]);
  });

  it.each(['hidden', 'elsewhere', 'missing'])(
    'does not find the %s event',
    async (eventId) => {
      await expect(change(eventId)).resolves.toEqual({
        error: 'Event not found',
      });
      expect(writes).toEqual([]);
    }
  );

  it('changes nothing when the event cannot be read', async () => {
    const refused = {
      error: 'The event could not be read. No event changes were saved.',
    };
    await expect(change('own', 'workspace_calendar_events')).resolves.toEqual(
      refused
    );
    for (const table of ['workspaces', 'calendar_connections']) {
      mocks.admin.mockImplementation(async () => store(table));
      await expect(change('shown')).resolves.toEqual(refused);
    }
    expect(writes).toEqual([]);
  });
});
