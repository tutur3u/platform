// What signing out does with habit entries and events no server has yet.
// Synthetic fixtures only. No real people, accounts or habits.
import { sendKept } from '../src/connected/account/sendKept';
import { KeptAdds } from '../src/data/kept-adds';
import { accessTo, CalendarServer } from './calendar-server';
import { HabitsServer, ME, WS } from './habits-server';
import { FakeEntry } from './kept-entry';

/** The phone's real clock decides which day it is. */
const content = {
  entryDate: new Date().toISOString().slice(0, 10),
  values: { value: 2 },
  note: null,
  tags: [],
};
const never = () => new AbortController().signal;

async function withEntry() {
  const server = new HabitsServer();
  server.now = new Date();
  server.habit('water');
  const access = server.access();
  await access.keptEntries.for(ME, WS).add({
    key: 'key-1',
    habitId: 'water',
    content,
    loggedAt: new Date().toISOString(),
  });
  return { server, access };
}

test('a waiting habit entry is sent, and nothing is left', async () => {
  const { server, access } = await withEntry();
  const sending = jest.fn();
  expect(await sendKept(access, ME, never(), sending)).toEqual([]);
  expect(sending).toHaveBeenCalledTimes(1);
  expect(server.entries).toHaveLength(1);
  expect(server.phone.value).toBeNull();
});

test('what the server does not take is named, and stays', async () => {
  const { server, access } = await withEntry();
  const offline = {
    ...access,
    fetch: async () => {
      throw new TypeError('offline');
    },
  };
  expect(await sendKept(offline, ME, never(), () => {})).toEqual([
    'habitsEntriesKept',
  ]);
  expect(server.entries).toEqual([]);
  expect(await access.keptEntries.for(ME, WS).read()).toHaveLength(1);
});

test('a session that ended sends nothing and stays on the page', async () => {
  const { server, access } = await withEntry();
  server.token = async () => null;
  expect(await sendKept(access, ME, never(), () => {})).toEqual([
    'habitsEntriesKept',
  ]);
  expect(server.sessionEnded).not.toHaveBeenCalled();
});

test('a server that does not answer is not waited for without end', async () => {
  const { access } = await withEntry();
  jest.useFakeTimers();
  try {
    const silent = { ...access, fetch: () => new Promise<never>(() => {}) };
    const left = sendKept(silent, ME, never(), () => {});
    await jest.advanceTimersByTimeAsync(15_000);
    expect(await left).toEqual(['habitsEntriesKept']);
  } finally {
    jest.useRealTimers();
  }
});

test('a cancel while the phone is read sends nothing', async () => {
  const { server, access } = await withEntry();
  const fetch = jest.fn(access.fetch);
  const sending = jest.fn();
  const cancel = new AbortController();
  const left = sendKept({ ...access, fetch }, ME, cancel.signal, sending);
  cancel.abort();
  expect(await left).toBeNull();
  expect(sending).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(server.entries).toEqual([]);
  expect(await access.keptEntries.for(ME, WS).read()).toHaveLength(1);
});

test('a running timer cannot be sent, and is named', async () => {
  const access = new HabitsServer().access();
  await access.keptEntries
    .for(ME, WS)
    .setTimer({ habitId: 'guitar', startedAt: '2026-06-10T04:00:00.000Z' });
  const sending = jest.fn();
  expect(await sendKept(access, ME, never(), sending)).toEqual([
    'habitsTimerKept',
  ]);
  expect(sending).not.toHaveBeenCalled();
});

test('a phone that cannot read says so', async () => {
  const { server, access } = await withEntry();
  jest.spyOn(server.phone, 'get').mockRejectedValue(new Error('locked'));
  expect(await sendKept(access, ME, never(), () => {})).toBeNull();
});

describe('an event that is not confirmed', () => {
  const calendar = {
    connectionId: 'c-1',
    name: 'Work',
    accountEmail: 'me@example.test',
  };
  async function withEvent() {
    const server = new CalendarServer();
    const entry = new FakeEntry();
    const keptAdds = new KeptAdds(entry);
    const access = accessTo(server, never(), undefined, { keptAdds });
    await keptAdds.for(access.userId, 'mine').write(
      {
        body: JSON.stringify({
          requestId: 'id-1',
          connectionId: 'c-1',
          title: 'Review',
          description: '',
          location: '',
          start_at: '2027-01-04T02:00:00.000Z',
          end_at: '2027-01-04T03:00:00.000Z',
        }),
        calendar,
        timeZone: 'UTC',
        sentAt: Date.now(),
      },
      never()
    );
    return { server, entry, access };
  }

  test('is sent once more as it was', async () => {
    const { server, entry, access } = await withEvent();
    server.googleCalendars = [calendar];
    expect(await sendKept(access, access.userId, never(), () => {})).toEqual(
      []
    );
    expect(server.events).toHaveLength(1);
    expect(entry.value).toBeNull();
  });

  test('is named with its text kept when its calendar is gone', async () => {
    const { server, entry, access } = await withEvent();
    server.googleCalendars = [];
    expect(await sendKept(access, access.userId, never(), () => {})).toEqual([
      'calendarAddKept',
    ]);
    expect(server.events).toEqual([]);
    expect(entry.value).toContain('Review');
  });
});
