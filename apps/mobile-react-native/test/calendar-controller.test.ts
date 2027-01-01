import { calendarStatus } from '../src/connected/calendar/calendarView';
import {
  CalendarController,
  calendarOf,
  dateSettingsChanged,
} from '../src/state/calendar-controller';
import {
  groupMonths,
  itemsOf,
  loadedMonths,
  type MonthRange,
  monthOf,
  statusOf,
} from '../src/state/calendar-pages';
import {
  accessTo,
  calendarFor,
  CalendarServer,
  eventRow,
  holdPart,
  occurrenceRow,
} from './calendar-server';
import { json } from './fakes';

const month = (year: number, value: number) =>
  monthOf({ year, month: value, day: 1 });
const DEC = month(2026, 12);
const JAN = month(2027, 1);
const both: MonthRange = [DEC, JAN];
const device = { timeZone: 'Europe/Berlin', locale: 'en' };

function open(server: CalendarServer, clock = { now: 0 }) {
  const ended = jest.fn();
  const controller = new CalendarController(
    'mine',
    calendarFor(server),
    () => device,
    new AbortController().signal,
    ended,
    () => clock.now
  );
  const ids = (months: MonthRange = both) =>
    itemsOf(controller.getSnapshot().events, months, ({ id }) => id).map(
      ({ id }) => id
    );
  const seriesIds = (months: MonthRange = both) =>
    itemsOf(
      controller.getSnapshot().series,
      months,
      ({ event }) => event.id
    ).map(({ event }) => event.id);
  return { controller, ended, ids, seriesIds };
}

async function waitUntil(done: () => boolean) {
  for (let turn = 0; turn < 100 && !done(); turn++) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

const inDecember = eventRow(
  'dec',
  '2026-12-10T08:00:00Z',
  '2026-12-10T09:00:00Z'
);
const inJanuary = eventRow(
  'jan',
  '2027-01-10T08:00:00Z',
  '2027-01-10T09:00:00Z'
);
const overNewYear = eventRow(
  'over',
  '2026-12-30T08:00:00Z',
  '2027-01-02T09:00:00Z'
);

test('reads only the missing months, with a day on each side, and keeps them', async () => {
  const server = new CalendarServer();
  server.events = [inDecember, inJanuary, overNewYear];
  const { controller, ids } = open(server);

  await controller.show([DEC, DEC]);
  await controller.show(both);
  await controller.show(both);

  expect(
    server
      .asked('events')
      .map(({ searchParams }) => [
        searchParams.get('start_at'),
        searchParams.get('end_at'),
      ])
  ).toEqual([
    ['2026-11-30T00:00:00.000Z', '2027-01-02T00:00:00.000Z'],
    ['2026-12-31T00:00:00.000Z', '2027-02-02T00:00:00.000Z'],
  ]);
  // The event over New Year is in both months and is there once.
  expect(ids().sort()).toEqual(['dec', 'jan', 'over']);
});

test('months are read again when they are old, without hiding them', async () => {
  const server = new CalendarServer();
  server.events = [inDecember];
  const clock = { now: 0 };
  const { controller, ids } = open(server, clock);
  await controller.show([DEC, DEC]);
  clock.now = 6 * 60_000;
  const release = holdPart(server, 'events');
  const refresh = controller.show([DEC, DEC]);
  expect(ids()).toEqual(['dec']);
  release();
  await refresh;
  expect(server.asked('events')).toHaveLength(2);
});

test.each([
  [
    'an answer with unreadable rows only',
    () => json({ data: [{ id: 'x' }] }),
    null,
  ],
  ['a fault', () => json({}, 500), 'unavailable'],
  ['an unreadable answer', () => json({}), 'malformed'],
])('%s does not take away what is shown', async (_, answer, failure) => {
  const server = new CalendarServer();
  server.events = [inDecember];
  server.series = [
    occurrenceRow('rep', '2026-12-11T08:00:00Z', '2026-12-11T09:00:00Z'),
  ];
  const { controller, ids, seriesIds } = open(server);
  await controller.show(both);
  server.rule = answer;
  await controller.show(both, true);
  expect(ids()).toEqual(['dec']);
  expect(seriesIds()).toEqual(['rep']);
  expect(statusOf(controller.getSnapshot().events, both)).toMatchObject({
    loaded: true,
    loading: false,
    failure,
  });
});

test('events deleted or moved elsewhere leave the month they were in', async () => {
  const server = new CalendarServer();
  server.events = [inDecember];
  server.series = [
    occurrenceRow('rep', '2026-12-11T08:00:00Z', '2026-12-11T09:00:00Z'),
  ];
  const { controller, ids, seriesIds } = open(server);
  await controller.show(both);
  server.events = [{ ...inJanuary, id: 'dec' }];
  server.series = [];
  await controller.show(both, true);
  expect(ids([DEC, DEC])).toEqual([]);
  const [moved] = itemsOf(
    controller.getSnapshot().events,
    both,
    ({ id }) => id
  );
  expect(moved?.startAt).toEqual(new Date('2027-01-10T08:00:00Z'));
  expect(seriesIds()).toEqual([]);
});

test('an event is removed when the server says that this one is gone', async () => {
  const server = new CalendarServer();
  server.events = [inDecember, inJanuary];
  const { controller, ids } = open(server);
  await controller.show(both);
  const [event] = itemsOf(
    controller.getSnapshot().events,
    [DEC, DEC],
    ({ id }) => id
  );
  if (!event) throw new Error('missing');
  server.rule = () => json({}, 500);
  expect(await controller.check(event)).toBe(true);
  expect(ids()).toEqual(['dec', 'jan']);

  server.rule = () => null;
  server.events = [inJanuary];
  expect(await controller.check(event)).toBe(false);
  expect(ids()).toEqual(['jan']);
});

test('an invitation from another workspace is never looked up here', async () => {
  const server = new CalendarServer();
  server.events = [{ ...inDecember, ws_id: 'theirs' }];
  const { controller, ids } = open(server);
  await controller.show(both);
  const [event] = itemsOf(
    controller.getSnapshot().events,
    both,
    ({ id }) => id
  );
  if (!event) throw new Error('missing');
  expect(await controller.check(event)).toBe(true);
  expect(server.asked('event')).toHaveLength(0);
  expect(ids()).toEqual(['dec']);
});

test('a year at most is asked for at once', () => {
  const months = Array.from({ length: 14 }, (_, index) => index);
  expect(groupMonths(months)).toEqual([
    [0, 11],
    [12, 13],
  ]);
});

test('the months that were read are told as ranges', () => {
  const pages = (...months: [number, number | null][]) =>
    new Map(
      months.map(([month, loadedAt]) => [
        month,
        {
          items: [],
          loadedAt,
          failure: null,
          unread: false,
          loading: false,
          run: 1,
        },
      ])
    );
  const events = pages([5, 1], [3, 1], [4, 1], [9, 1], [10, 1]);
  const series = pages([3, 1], [4, 1], [5, 1], [9, 1], [10, null]);
  // Not the month whose repeating events are missing.
  expect(loadedMonths(events, series)).toEqual([
    [3, 5],
    [9, 9],
  ]);
});

test('lost rights take the events off the screen', async () => {
  const server = new CalendarServer();
  server.events = [inDecember, inJanuary];
  const { controller, ids } = open(server);
  await controller.show(both);
  server.rule = () => json({ error: 'x' }, 403);
  await controller.show([DEC, DEC], true);
  expect(ids()).toEqual([]);
});

test('the day and the month wait for the first answer about repeating events', async () => {
  const server = new CalendarServer();
  server.events = [inDecember];
  const { controller } = open(server);
  // Both views always have something to draw, so they ask with rows.
  const status = () =>
    calendarStatus(controller.getSnapshot(), [DEC, DEC], both, true, 'en');
  const release = holdPart(server, 'series');
  const reading = controller.show(both);
  await waitUntil(() => statusOf(controller.getSnapshot().events, both).loaded);
  expect(status().status).toBe('loading');
  release();
  await reading;
  expect(status()).toMatchObject({ status: 'ready', banner: null });

  const failing = new CalendarServer();
  failing.events = [inDecember];
  failing.rule = ({ part }) => (part === 'series' ? json({}, 503) : null);
  const other = open(failing).controller;
  const otherStatus = () =>
    calendarStatus(other.getSnapshot(), [DEC, DEC], both, true, 'en');
  await other.show(both);
  const partly = {
    status: 'ready',
    banner: "Couldn't load recurring events.",
  };
  expect(otherStatus()).toMatchObject(partly);
  // Asking again each minute does not hide what is there.
  const again = other.show(both, true);
  expect(otherStatus()).toMatchObject(partly);
  await again;
});

test('too many repeating events for one answer are read month by month', async () => {
  const server = new CalendarServer();
  server.series = [
    occurrenceRow('r1', '2026-12-11T08:00:00Z', '2026-12-11T09:00:00Z'),
    occurrenceRow('r2', '2027-01-11T08:00:00Z', '2027-01-11T09:00:00Z'),
  ];
  server.rule = ({ part }) =>
    part === 'series' && server.asked('series').length === 1
      ? json({ code: 'RANGE_TOO_LARGE' }, 422)
      : null;
  const { controller, seriesIds } = open(server);
  await controller.show(both);
  expect(seriesIds()).toEqual(['r1', 'r2']);
  expect(server.asked('series')).toHaveLength(3);
  // The next time it asks month by month at once.
  await controller.show(both, true);
  expect(server.asked('series')).toHaveLength(5);
});

test('a late answer to an earlier request does not replace a newer one', async () => {
  const server = new CalendarServer();
  server.events = [inDecember];
  const { controller, ids } = open(server);
  let answerFirst = () => {};
  const first = new Promise<void>((resolve) => {
    answerFirst = resolve;
  });
  server.rule = async ({ part }) => {
    if (part !== 'events' || server.asked('events').length > 1) return null;
    await first;
    return json({
      data: [eventRow('old', '2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z')],
    });
  };
  const slow = controller.show([DEC, DEC]);
  await controller.show([DEC, DEC], true);
  answerFirst();
  await slow;
  expect(ids()).toEqual(['dec']);
});

test('the own zone comes before the workspace zone and the phone zone', async () => {
  const server = new CalendarServer();
  const zone = async () => {
    const { controller } = open(server);
    await controller.show([DEC, DEC]);
    return controller.getSnapshot().timeZone;
  };
  expect(await zone()).toBe('Europe/Berlin');
  server.preferences = { ws: { timezone: 'Asia/Tokyo' } };
  expect(await zone()).toBe('Asia/Tokyo');
  server.preferences.own = { timezone: 'America/New_York' };
  expect(await zone()).toBe('America/New_York');
  server.preferences.own = { timezone: 'Mars/Base' };
  expect(await zone()).toBe('Asia/Tokyo');
  server.rule = ({ part }) => (part === 'preference' ? json({}, 500) : null);
  expect(await zone()).toBe('Europe/Berlin');
});

test('the settings are not read with the events each minute', async () => {
  const server = new CalendarServer();
  const clock = { now: 0 };
  const { controller } = open(server, clock);
  for (let minute = 0; minute < 12; minute++) {
    clock.now = minute * 60_000;
    await controller.show([DEC, DEC], true);
  }
  expect(server.asked('events')).toHaveLength(12);
  // The person's and the workspace's, at the start and after ten minutes.
  expect(server.asked('preference')).toHaveLength(4);
});

test('a zone changed on the website or the phone is picked up', async () => {
  const server = new CalendarServer();
  const phone = { ...device };
  const controller = new CalendarController(
    'mine',
    calendarFor(server),
    () => phone,
    new AbortController().signal,
    () => {},
    () => 0
  );
  const zone = async () => {
    await controller.showPreferences(true);
    return controller.getSnapshot().timeZone;
  };
  expect(await zone()).toBe('Europe/Berlin');
  phone.timeZone = 'Asia/Tokyo';
  expect(await zone()).toBe('Asia/Tokyo');
  server.preferences.own = {
    timezone: 'America/New_York',
    first_day_of_week: 'saturday',
  };
  expect(await zone()).toBe('America/New_York');
  expect(controller.getSnapshot().firstDay).toBe(6);
  // A failed answer does not move every event to the zone of the phone.
  server.rule = ({ part }) => (part === 'preference' ? json({}, 500) : null);
  expect(await zone()).toBe('America/New_York');
});

test('settings saved on the phone count more than a read before them', async () => {
  const server = new CalendarServer();
  const access = accessTo(server);
  const calendar = calendarOf(access, 'mine');
  const zone = () => calendar.getSnapshot().timeZone;
  server.preferences.own = { timezone: 'Asia/Tokyo' };
  const answers: (() => void)[] = [];
  server.rule = async ({ part }) => {
    if (part !== 'preference') return null;
    const own = json(server.preferences.own);
    await new Promise<void>((resolve) => answers.push(resolve));
    return own;
  };
  const early = calendar.show([DEC, DEC]);
  await waitUntil(() => answers.length === 2);
  server.preferences.own = { timezone: 'America/New_York' };
  dateSettingsChanged(access);
  await waitUntil(() => answers.length === 4);
  for (const answer of answers.splice(2)) answer();
  await waitUntil(() => zone() !== null);
  expect(zone()).toBe('America/New_York');
  for (const answer of answers) answer();
  await early;
  expect(zone()).toBe('America/New_York');
});

test('what was read belongs to one access and ends with it', async () => {
  const server = new CalendarServer();
  server.events = [inDecember];
  const stop = new AbortController();
  const access = accessTo(server, stop.signal);
  const mine = calendarOf(access, 'mine');
  await mine.show([DEC, DEC]);
  expect(mine.getSnapshot().events.get(DEC)?.items).toHaveLength(1);
  // The same feature opened again, another workspace and another account.
  expect(calendarOf(access, 'mine')).toBe(mine);
  for (const other of [
    calendarOf(access, 'team'),
    calendarOf(accessTo(server), 'mine'),
  ]) {
    expect(other.getSnapshot().events.size).toBe(0);
  }

  const release = holdPart(server, 'events');
  const late = mine.show([JAN, JAN]);
  const waiting = mine.getSnapshot();
  stop.abort();
  release();
  await late;
  expect(mine.getSnapshot()).toBe(waiting);
  const sent = server.requests.length;
  await mine.show([DEC, DEC], true);
  expect(server.requests).toHaveLength(sent);
});

test('switches read before stay when they cannot be read again', async () => {
  const server = new CalendarServer();
  server.calendars = [{ id: 'c-1', name: 'Work', is_enabled: false }];
  server.lastSuccessAt = '2026-12-01T00:00:00Z';
  const { controller } = open(server);
  await controller.show([DEC, DEC]);
  const { sources } = controller.getSnapshot();
  expect(sources?.calendars[0]?.enabled).toBe(false);
  server.rule = ({ part }) =>
    part === 'calendars' || part === 'sync-status' ? json({}, 500) : null;
  await controller.show([DEC, DEC], true);
  expect(controller.getSnapshot()).toMatchObject({
    sources,
    sourcesFailed: true,
    // An old time is not repeated as if it had just been checked.
    copies: null,
  });
  const { status, banner } = calendarStatus(
    controller.getSnapshot(),
    [DEC, DEC],
    [DEC, DEC],
    true,
    'en'
  );
  expect(status).toBe('ready');
  expect(banner).toContain('Could not check again which calendars');
});

test('an ended session is reported', async () => {
  const server = new CalendarServer();
  server.rule = ({ part }) => (part === 'events' ? json({}, 401) : null);
  const { controller, ended } = open(server);
  await controller.show([DEC, DEC]);
  expect(ended).toHaveBeenCalledTimes(1);
});
