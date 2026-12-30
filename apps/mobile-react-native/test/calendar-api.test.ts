import { CalendarError } from '../src/data/calendar-api';
import {
  calendarFor,
  CalendarServer,
  eventRow,
  occurrenceRow,
} from './calendar-server';
import { json } from './fakes';

const range = {
  start: new Date('2026-12-01T00:00:00Z'),
  end: new Date('2027-01-01T00:00:00Z'),
};
const { signal } = new AbortController();
const START = '2026-12-10T08:00:00.000Z';
const END = '2026-12-10T09:00:00.000Z';

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error as CalendarError).failure
  );

test('reads events, series and preferences from their own hosts', async () => {
  const server = new CalendarServer();
  server.events = [eventRow('a', START, END)];
  server.series = [occurrenceRow('b', START, END)];
  server.preferences = {
    own: { timezone: 'Asia/Tokyo', first_day_of_week: 'monday' },
  };
  const api = calendarFor(server);

  expect((await api.events('w/1', range, signal)).items[0]?.id).toBe('a');
  expect((await api.occurrences('w/1', range, signal)).items[0]?.event.id).toBe(
    'b'
  );
  expect(await api.preference(null, signal)).toEqual({
    timeZone: 'Asia/Tokyo',
    firstDay: 'monday',
  });
  expect(await api.preference('w/1', signal)).toEqual({
    timeZone: null,
    firstDay: 'auto',
  });

  expect(server.requests.map(({ url }) => url.origin + url.pathname)).toEqual([
    'https://calendar.example.test/api/v1/workspaces/w%2F1/calendar/events',
    'https://calendar.example.test/api/v1/workspaces/w%2F1/calendar/series',
    'https://platform.example.test/api/v1/users/calendar-settings',
    'https://platform.example.test/api/v1/workspaces/w%2F1/calendar-settings',
  ]);
  expect(server.asked('events')[0]?.searchParams.get('start_at')).toBe(
    '2026-12-01T00:00:00.000Z'
  );
  for (const { headers } of server.requests) {
    expect(headers.get('authorization')).toBe('Bearer token-1');
  }
});

test('one unreadable row is counted and does not hide the others', async () => {
  const server = new CalendarServer();
  server.rule = () =>
    json({
      data: [
        eventRow('a', START, END),
        { id: 'no-start', title: 'x', start_at: null, end_at: null },
        'nonsense',
      ],
    });
  const rows = await calendarFor(server).events('w', range, signal);
  expect(rows.items.map(({ id }) => id)).toEqual(['a']);
  expect(rows.unread).toBe(2);

  server.rule = () => json({ count: 5, data: [eventRow('a', START, END)] });
  const short = await calendarFor(server).events('w', range, signal);
  expect(short.unread).toBe(4);
});

test('calendars are read whole or not at all', async () => {
  const server = new CalendarServer();
  server.calendars = [{ id: 'c-1', name: 'Work', is_enabled: true }];
  server.connections = [
    { calendar_id: 'x@example', calendar_name: 'Team', is_enabled: false },
  ];
  const api = calendarFor(server);
  expect(await api.sources('w/1', signal)).toEqual({
    calendars: [{ id: 'c-1', name: 'Work', enabled: true }],
    connections: [{ id: 'x@example', name: 'Team', enabled: false }],
  });
  expect(server.asked('connections')[0]?.search).toBe('?wsId=w%2F1');

  server.connections.push({ calendar_name: 'No ID', is_enabled: true });
  expect(await failureOf(api.sources('w/1', signal))).toBe('malformed');
});

test('a time of the last copy that is missing or unreadable is not known', async () => {
  const server = new CalendarServer();
  const api = calendarFor(server);
  expect((await api.copies('w', signal)).updatedAt).toBeNull();
  server.lastSuccessAt = START;
  expect(await api.copies('w', signal)).toEqual({
    updatedAt: new Date(START),
    behind: false,
  });
  for (const body of [{}, { health: { lastSuccessAt: 'soon' } }]) {
    server.rule = () => json(body);
    expect((await api.copies('w', signal)).updatedAt).toBeNull();
  }
});

test.each([
  ['an account needs attention', { state: 'degraded' }, {}, true],
  ['nothing is copied any more', { state: 'paused' }, {}, true],
  ['one calendar failed', {}, { failedCalendars: [{ code: 'x' }] }, true],
  ['a check failed', {}, { unavailable: ['connections'] }, true],
  ['the server does not say', { state: undefined }, {}, true],
  ['a copy is being made', { state: 'syncing' }, {}, false],
])('copies: %s', async (_, health, rest, behind) => {
  const server = new CalendarServer();
  server.rule = () =>
    json({
      health: { state: 'healthy', lastSuccessAt: START, ...health },
      failedCalendars: [],
      unavailable: [],
      ...rest,
    });
  expect(await calendarFor(server).copies('w', signal)).toEqual({
    updatedAt: new Date(START),
    behind,
  });
});

test('a refusal is told apart from a fault', async () => {
  const server = new CalendarServer();
  const api = calendarFor(server);
  const cases: [ReturnType<typeof json>, string][] = [
    [json({}, 401), 'signInAgain'],
    [json({ code: 'MFA_REQUIRED' }, 403), 'signInAgain'],
    [json({ error: 'x' }, 403), 'forbidden'],
    [
      { ...json({}, 403), headers: { 'x-proxy-block-reason': 'rate' } },
      'unavailable',
    ],
    [json({}, 429), 'rateLimited'],
    [json({ code: 'RANGE_TOO_LARGE' }, 422), 'tooLarge'],
    [json({}, 503), 'unavailable'],
    [{ status: 200, body: '<html>' }, 'malformed'],
    [json({ data: null }), 'malformed'],
  ];
  for (const [answer, failure] of cases) {
    server.rule = () => answer;
    expect(await failureOf(api.events('w', range, signal))).toBe(failure);
  }
  server.rule = () => {
    throw new TypeError('Network failed');
  };
  expect(await failureOf(api.events('w', range, signal))).toBe('offline');
});

test('nothing is sent once the calendar is closed, even after a slow token', async () => {
  const server = new CalendarServer();
  const stop = new AbortController();
  const api = calendarFor(server, async () => {
    stop.abort();
    return 'token-of-somebody-else';
  });
  expect(await failureOf(api.events('w', range, stop.signal))).toBe('stopped');
  expect(server.requests).toHaveLength(0);
});
