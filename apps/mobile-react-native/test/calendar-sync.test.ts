import { calendarOf } from '../src/state/calendar-controller';
import { type MonthRange, monthOf } from '../src/state/calendar-pages';
import { CalendarSync, calendarSyncOf } from '../src/state/calendar-sync';
import { CalendarSyncApi } from '../src/data/calendar-sync-api';
import { accessTo, CalendarServer, eventRow } from './calendar-server';
import { type FakeResponse, json } from './fakes';

const DEC = monthOf({ year: 2026, month: 12, day: 1 });
const months: MonthRange = [DEC, DEC];
const MINUTE = 60_000;
const on = { enabled: true, minIntervalSeconds: 300 };

async function open(phoneSync: unknown = on, enabled = true) {
  const server = new CalendarServer();
  server.phoneSync = phoneSync;
  server.events = [
    eventRow('a', '2026-12-10T08:00:00Z', '2026-12-10T09:00:00Z'),
  ];
  server.connections = [
    { calendar_id: 'x', calendar_name: 'Mine', is_enabled: enabled },
  ];
  const abort = new AbortController();
  const ended = { count: 0 };
  const access = accessTo(server, abort.signal, () => {
    ended.count++;
  });
  const calendar = calendarOf(access, 'mine');
  await calendar.show(months);
  const clock = { now: 0 };
  const sync = new CalendarSync(
    'mine',
    new CalendarSyncApi(access),
    abort.signal,
    {
      connected: () =>
        calendar
          .getSnapshot()
          .sources?.connections.some((source) => source.enabled) ?? false,
      sessionEnded: access.sessionEnded,
    },
    () => clock.now
  );
  const ask = (byPerson = false) =>
    sync.ask(byPerson, () => calendar.show(months, true));
  const answer = (value: () => FakeResponse) => {
    server.rule = ({ part }) => (part === 'sync' ? value() : null);
  };
  const count = (part: 'sync' | 'features' | 'events') =>
    server.asked(part).length;
  return { server, abort, access, calendar, clock, ended, ask, answer, count };
}

test.each<[string, unknown]>([
  ['no route', null],
  ['a switch that is off', { enabled: false, minIntervalSeconds: 300 }],
  ['no switch', {}],
  ['something that is not a switch', { enabled: 'true' }],
])('with %s the server is not asked for copies', async (_, phoneSync) => {
  const { ask, clock, count } = await open(phoneSync);
  await ask();
  await ask(true);
  expect(count('sync')).toBe(0);
  expect(count('events')).toBe(1);
  // Whether it is on is not asked every minute either.
  expect(count('features')).toBe(1);
  clock.now = 5 * MINUTE;
  await ask();
  expect(count('features')).toBe(2);
});

test('copies only come in, at most every five minutes', async () => {
  const { server, ask, clock, count } = await open({
    enabled: true,
    minIntervalSeconds: 1,
  });
  await ask();
  await ask(true);
  expect(server.changes).toEqual([
    ['/api/v1/workspaces/mine/calendar/sync', { direction: 'inbound' }],
  ]);
  // The events are read again once the copies are there.
  expect(count('events')).toBe(2);
  clock.now = 5 * MINUTE;
  await ask();
  expect(count('sync')).toBe(2);
});

test('the server can ask for more time between two copies', async () => {
  const { ask, clock, count } = await open({
    enabled: true,
    minIntervalSeconds: 900,
  });
  await ask();
  clock.now = 14 * MINUTE;
  await ask(true);
  expect(count('sync')).toBe(1);
  clock.now = 15 * MINUTE;
  await ask();
  expect(count('sync')).toBe(2);
});

test('without a connected calendar that is shown nothing is asked', async () => {
  const { ask, count } = await open(on, false);
  await ask(true);
  expect(count('features')).toBe(0);
  expect(count('sync')).toBe(0);
});

test.each<[string, () => FakeResponse]>([
  ['a fault', () => json({}, 500)],
  ['a refusal', () => json({}, 403)],
  ['a limit it does not know', () => json({}, 429)],
  ['an answer it cannot read', () => json({})],
  [
    'no answer',
    () => {
      throw new TypeError('Network failed');
    },
  ],
])('after %s only the person asks again', async (_, value) => {
  const { ask, answer, clock, count, calendar } = await open();
  answer(value);
  await ask();
  expect(count('sync')).toBe(1);
  expect(calendar.getSnapshot().events.get(DEC)?.items).toHaveLength(1);
  clock.now = 60 * MINUTE;
  await ask();
  expect(count('sync')).toBe(1);
  answer(() => json({ ok: true }));
  await ask(true);
  expect(count('sync')).toBe(2);
  clock.now = 65 * MINUTE;
  await ask();
  expect(count('sync')).toBe(3);
});

test.each<[string, () => FakeResponse]>([
  ['a calendar that failed', () => json({ ok: false, code: 'auth' })],
  [
    'copies that were just made',
    () => json({ code: 'sync_cooldown_active' }, 429),
  ],
])('%s does not stop the next time', async (_, value) => {
  const { ask, answer, clock, count } = await open();
  answer(value);
  await ask();
  expect(count('events')).toBe(2);
  clock.now = 5 * MINUTE;
  await ask();
  expect(count('sync')).toBe(2);
});

test('events are read a little later when somebody else asked', async () => {
  const { ask, answer, count } = await open();
  answer(() => json({ ok: true, alreadyRunning: true }, 202));
  jest.useFakeTimers();
  try {
    const asking = ask();
    await jest.advanceTimersByTimeAsync(9_000);
    expect(count('events')).toBe(1);
    await jest.advanceTimersByTimeAsync(1_000);
    await asking;
    expect(count('events')).toBe(2);
  } finally {
    jest.useRealTimers();
  }
});

test('a session that ended is reported, and a closed account asks nothing', async () => {
  const { ask, answer, abort, clock, count, ended } = await open();
  answer(() => json({}, 401));
  await ask();
  expect(ended.count).toBe(1);
  expect(count('events')).toBe(1);
  abort.abort();
  clock.now = 60 * MINUTE;
  await ask(true);
  expect(count('sync')).toBe(1);
});

test('each access has its own, and keeps it', async () => {
  const { access, server } = await open();
  const sync = calendarSyncOf(access, 'mine');
  expect(calendarSyncOf(access, 'mine')).toBe(sync);
  expect(calendarSyncOf(accessTo(server), 'mine')).not.toBe(sync);
  await sync.ask(false, async () => {});
  expect(server.asked('sync')).toHaveLength(1);
});
