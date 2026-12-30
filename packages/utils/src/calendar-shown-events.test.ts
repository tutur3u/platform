import { describe, expect, it, vi } from 'vitest';
import {
  type CalendarEventSource,
  createShownEventsFilter,
  readShownEvents,
} from './calendar-shown-events';

const WS_ID = 'ws-1';

function event(id: string, values: Partial<CalendarEventSource> = {}) {
  return {
    id,
    external_calendar_id: null,
    google_calendar_id: null,
    provider: 'tuturuuu',
    scheduling_metadata: null,
    ...values,
  };
}

const google = (id: string, calendarId: string | null) =>
  event(id, { external_calendar_id: calendarId, provider: 'google' });

type Row = Record<string, unknown>;

/** Applies the filters of a query, so a missing one shows. */
function createAdmin({
  connections = [],
  error = null,
  personal = false,
}: {
  connections?: Row[];
  error?: unknown;
  personal?: boolean;
} = {}) {
  const tables: Record<string, Row[]> = {
    calendar_connections: connections.map((row) => ({
      is_enabled: true,
      provider: 'google',
      ws_id: WS_ID,
      ...row,
    })),
    workspaces: [
      { id: WS_ID, personal },
      { id: 'other', personal: true },
    ],
  };
  const from = vi.fn((table: string) => {
    let rows = tables[table] ?? [];
    const query: any = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      single: async () => ({ data: rows[0], error: null }),
      // biome-ignore lint/suspicious/noThenProperty: PostgREST builders are thenables.
      then: (resolve: (result: unknown) => void) =>
        resolve(error ? { data: null, error } : { data: rows, error: null }),
    };
    return query;
  });
  return { from, load: vi.fn(() => ({ from }) as never) };
}

const ids = (events: { id: string }[]) => events.map(({ id }) => id);

describe('createShownEventsFilter', () => {
  it('shows a team its own events and those of calendars that are on there', async () => {
    const admin = createAdmin({
      connections: [
        { calendar_id: 'on' },
        { calendar_id: 'off', is_enabled: false },
        { calendar_id: 'elsewhere', ws_id: 'ws-2' },
        { calendar_id: 'graph', provider: 'microsoft' },
      ],
    });

    const shown = await createShownEventsFilter(
      admin.load,
      WS_ID
    )([
      event('own'),
      event('own without a provider', { provider: null }),
      google('on', 'on'),
      google('off', 'off'),
      google('elsewhere', 'elsewhere'),
      google('never connected', 'primary'),
      google('unknown calendar', null),
      google('same id at the other provider', 'graph'),
      event('graph', {
        external_calendar_id: 'graph',
        provider: 'microsoft',
      }),
      event('older on', { google_calendar_id: 'on', provider: null }),
      event('older off', { google_calendar_id: 'off', provider: null }),
    ]);

    expect(ids(shown)).toEqual([
      'own',
      'own without a provider',
      'on',
      'graph',
      'older on',
    ]);
  });

  it('shows no provider event in a team without connections', async () => {
    const admin = createAdmin();

    await expect(
      createShownEventsFilter(admin.load, WS_ID)([google('a', 'primary')])
    ).resolves.toEqual([]);
  });

  it('keeps a meeting that was made here and sent out', async () => {
    const meeting = {
      ...google('meeting', 'gone'),
      scheduling_metadata: { meeting_id: 'm', type: 'tuturuuu_meeting' },
    };

    await expect(
      createShownEventsFilter(createAdmin().load, WS_ID)([meeting])
    ).resolves.toEqual([meeting]);
  });

  it('shows everything in a personal workspace', async () => {
    const admin = createAdmin({ personal: true });
    const events = [event('own'), google('a', 'primary')];

    await expect(
      createShownEventsFilter(admin.load, WS_ID)(events)
    ).resolves.toEqual(events);
  });

  it('reads the connections once, and only for provider events', async () => {
    const admin = createAdmin({ connections: [{ calendar_id: 'on' }] });
    const filterShown = createShownEventsFilter(admin.load, WS_ID);

    await filterShown([event('own')]);
    expect(admin.load).not.toHaveBeenCalled();

    await filterShown([google('a', 'on')]);
    await filterShown([google('b', 'on')]);
    expect(admin.load).toHaveBeenCalledTimes(1);
  });

  it('shows nothing when the connections cannot be read', async () => {
    const error = { message: 'unavailable' };

    await expect(
      createShownEventsFilter(
        createAdmin({ error }).load,
        WS_ID
      )([google('a', 'on')])
    ).rejects.toBe(error);
  });
});

describe('readShownEvents', () => {
  // Every second event is hidden.
  const stored = Array.from({ length: 450 }, (_, index) =>
    index % 2 ? google(`${index}`, 'off') : event(`${index}`)
  );
  const readPage = vi.fn(async (from: number, to: number) => ({
    data: stored.slice(from, to + 1),
    error: null,
  }));

  it('fills the page with shown events', async () => {
    readPage.mockClear();
    const { data } = await readShownEvents(
      createAdmin().load,
      { limit: 3, offset: 2, wsId: WS_ID },
      readPage
    );

    expect(ids(data ?? [])).toEqual(['4', '6', '8']);
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it('reads on until there are enough or no more', async () => {
    readPage.mockClear();
    const { data } = await readShownEvents(
      createAdmin().load,
      { limit: 1000, wsId: WS_ID },
      readPage
    );

    expect(data).toHaveLength(225);
    expect(readPage.mock.calls).toEqual([
      [0, 199],
      [200, 399],
      [400, 599],
    ]);
  });

  it.each(['the events', 'the connections'])(
    'returns the error when %s cannot be read',
    async (source) => {
      const error = { message: 'unavailable' };

      await expect(
        readShownEvents(
          createAdmin({ error }).load,
          { limit: 10, wsId: WS_ID },
          source === 'the events'
            ? async () => ({ data: null, error })
            : readPage
        )
      ).resolves.toEqual({ data: null, error });
    }
  );
});
