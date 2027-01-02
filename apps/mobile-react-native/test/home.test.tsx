// Home in the whole app, over the in-memory servers of its three parts.
// Synthetic fixtures only. No real people, tasks, events or habits.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { isValidElement } from 'react';
import { habitsCard, phoneClock, tasksCard } from '../src/connected/home/cards';
import { CARD_GAP_MS } from '../src/connected/home/useCardReload';
import { goBack } from '../src/connected/shell/backSteps';
import { connectedFeatures } from '../src/connected/shell/features';
import { RELOAD_EVERY_MS } from '../src/connected/shell/useReload';
import type { Fetch } from '../src/data/request';
import { calendarDescriptionText } from '../src/logic/calendar';
import type { HabitsState } from '../src/state/habits-controller';
import type { TasksState } from '../src/state/tasks-controller';
import type { Locale } from '../src/l10n';
import { CalendarServer, eventRow } from './calendar-server';
import { FakeAuth, FakeBackend, json, renderApp } from './fakes';
import { HabitsServer, WS } from './habits-server';
import { ME, TasksServer } from './tasks-server';

jest.mock('../src/logic/calendar/description', () => {
  const actual = jest.requireActual('../src/logic/calendar/description');
  return {
    ...actual,
    calendarDescriptionText: jest.fn(actual.calendarDescriptionText),
  };
});

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const minutes = (count: number) =>
  new Date(Date.now() + count * 60_000).toISOString();

// The events of these tests must end on the day they start on.
const NOON = new Date('2026-06-10T12:00:00Z');
beforeEach(() => {
  jest.useFakeTimers({
    now: NOON,
    doNotFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'setImmediate',
      'clearImmediate',
      'nextTick',
      'queueMicrotask',
      'performance',
      'requestAnimationFrame',
      'cancelAnimationFrame',
    ],
  });
});
afterEach(() => jest.useRealTimers());

/** One address for the three servers, as the app sees them. */
class HomeServer extends FakeBackend {
  readonly tasks = new TasksServer();
  readonly calendar = new CalendarServer();
  readonly habits = new HabitsServer();

  constructor() {
    super({});
    this.habits.now = new Date();
    // The person's zone comes from the phone.
    this.calendar.events = [
      eventRow('soon', minutes(0), minutes(30), { title: 'Planning' }),
    ];
    this.tasks.add('t-late', { end_date: minutes(-60 * 48) });
    this.tasks.add('t-later', { end_date: minutes(60 * 24 * 9) });
    this.habits.habit('water', { name: 'Water' });
  }

  override readonly fetch: Fetch = (url, init) => {
    if (
      url.startsWith('https://calendar.') ||
      url.includes('calendar-settings')
    )
      return this.calendar.fetch(url, init);
    return url.includes('/habit-trackers')
      ? this.habits.fetch(url.replace('/mine/', `/${WS}/`), init)
      : this.tasks.fetch(url, init);
  };
}

async function open(
  server = new HomeServer(),
  locale: Locale = 'en',
  homeLayout?: import('../src/data/workspace-access').ServerAccess['homeLayout']
) {
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  const app = await renderApp({
    auth,
    backend: server,
    ...(homeLayout && { homeLayout }),
    locale,
    features: connectedFeatures,
  });
  return { ...app, server };
}

const loaded = async () => {
  await screen.findByTestId('home-tasks-t-late');
  await screen.findByTestId('home-calendar-soon');
  await screen.findByTestId('home-habits-today');
};

/** Every text and every text property of what is rendered, seen or not. */
const renderedTexts = () => {
  const texts: string[] = [];
  const read = new Set<object>();
  const collect = (value: unknown) => {
    if (typeof value === 'string') texts.push(value);
    if (typeof value !== 'object' || value === null) return;
    // An element in a property is rendered as a child as well.
    if (read.has(value) || isValidElement(value)) return;
    read.add(value);
    Object.values(value).forEach(collect);
  };
  collect(screen.toJSON());
  return texts.join('\n');
};

test('the app opens with what matters today', async () => {
  await open();
  await loaded();
  expect(screen.getByText('Task t-late')).toBeOnTheScreen();
  expect(screen.getByText(/^Overdue/)).toBeOnTheScreen();
  expect(screen.getByText('Planning')).toBeOnTheScreen();
  expect(screen.getByText('0 of 1 done')).toBeOnTheScreen();
  expect(screen.queryByText('Task t-later')).toBeNull();
});

test.each([
  ['Pacific/Kiritimati', 'Friday, January 1'],
  ['Pacific/Pago_Pago', 'Thursday, December 31'],
])('the date is the one of the events in %s', async (timeZone, date) => {
  jest.useFakeTimers({
    now: new Date('2026-12-31T12:30:00Z'),
    advanceTimers: true,
  });
  try {
    const server = new HomeServer();
    server.calendar.preferences = { own: { timezone: timeZone } };
    await open(server);
    // An event of a month that the phone is not in yet is there as well.
    await loaded();
    expect(await screen.findByText(date)).toBeOnTheScreen();
  } finally {
    jest.useRealTimers();
  }
});

test('leaves the descriptions of events to the calendar', async () => {
  const read = jest.mocked(calendarDescriptionText);
  read.mockClear();
  const server = new HomeServer();
  server.calendar.events = [
    eventRow('soon', minutes(0), minutes(30), {
      description: '<p>Bring <b>notes</b></p>',
    }),
  ];
  await open(server);
  await loaded();
  expect(read).not.toHaveBeenCalled();
  await press('home-calendar-soon');
  await fireEvent.press(await screen.findByTestId('agenda-event-soon'));
  expect(await screen.findByText('Bring notes')).toBeOnTheScreen();
  expect(read).toHaveBeenCalled();
});

test('customizing Home hides a card and restores it after leaving Home', async () => {
  const saved = new Map<
    string,
    import('../src/features/dashboard/homeLayout').HomeLayout
  >();
  await open(new HomeServer(), 'en', (user, workspace, initial) => {
    const scope = user + '.' + workspace;
    return {
      scope,
      initial,
      load: async () => saved.get(scope) ?? initial,
      save: async (rows) => {
        saved.set(scope, rows);
      },
    };
  });
  await loaded();
  await fireEvent.press(screen.getByText('Customize Home'));
  await fireEvent.press(screen.getByLabelText('Remove Tasks'));
  await fireEvent.press(screen.getByText('Done'));
  expect(screen.queryByTestId('home-tasks-t-late')).toBeNull();
  expect(saved.size).toBe(1);
  await press('home-calendar-soon');
  await act(async () => void goBack());
  await screen.findByTestId('home-calendar-soon');
  expect(screen.queryByTestId('home-tasks-t-late')).toBeNull();
  await fireEvent.press(screen.getByText('Customize Home'));
  await fireEvent.press(screen.getByText('Add Tasks'));
  await fireEvent.press(screen.getByText('Done'));
  await loaded();
});

type Layout = NonNullable<
  import('../src/data/workspace-access').ServerAccess['homeLayout']
>;
const withCard =
  (id: import('../src/features/dashboard/homeLayout').CardId): Layout =>
  (_user, _workspace, initial) => ({
    scope: 'test',
    initial,
    load: async () => [...initial, { id, wide: false }],
  });
const withWeekAhead = withCard('week-ahead');

test('the next days count events, an event over two days once', async () => {
  const server = new HomeServer();
  server.calendar.events = [
    eventRow('soon', minutes(0), minutes(30), { title: 'Planning' }),
    eventRow('night', minutes(60 * 30), minutes(60 * 40)),
    eventRow('too-late', minutes(60 * 24 * 8), minutes(60 * 24 * 8 + 30)),
  ];
  server.calendar.preferences = { own: { timezone: 'UTC' } };
  await open(server, 'en', withWeekAhead);
  const days = await screen.findByTestId('home-week-ahead-days');
  expect(days.props.accessibilityLabel).toMatch(/^Next 7 days\. 2 events\. /);
  expect(screen.getAllByTestId('home-week-ahead-bar')).toHaveLength(7);
  const label: string = days.props.accessibilityLabel;
  expect(label.match(/: 1 event(?!s)/g)).toHaveLength(3);
  expect(label.match(/: 0 events/g)).toHaveLength(4);
  expect(label).not.toContain('Planning');
  await fireEvent.press(days);
  expect(await screen.findByTestId('tab-calendar')).toBeOnTheScreen();
});

test('the next days reach into the next month', async () => {
  jest.setSystemTime(new Date('2026-06-28T12:00:00Z'));
  const server = new HomeServer();
  server.calendar.events = [
    eventRow('soon', minutes(0), minutes(30)),
    eventRow('july', '2026-07-03T12:00:00Z', '2026-07-03T13:00:00Z'),
  ];
  server.calendar.preferences = { own: { timezone: 'UTC' } };
  await open(server, 'en', withWeekAhead);
  const days = await screen.findByTestId('home-week-ahead-days');
  expect(days.props.accessibilityLabel).toContain('Friday, July 3: 1 event');
});

test('the next days say when they are empty and when they failed', async () => {
  const server = new HomeServer();
  server.calendar.events = [];
  breakPart.calendar!(server, true);
  await open(server, 'vi', withWeekAhead);
  await screen.findByTestId('home-week-ahead-retry');
  expect(screen.queryByText('Chưa có lịch trong 7 ngày tới.')).toBeNull();
  breakPart.calendar!(server, false);
  await press('home-week-ahead-retry');
  expect(
    await screen.findByText('Chưa có lịch trong 7 ngày tới.')
  ).toBeOnTheScreen();
});

const emptyWeek = 'Nothing planned in the next 7 days.';

test('events that could not be read do not make an empty week', async () => {
  const server = new HomeServer();
  server.calendar.events = [];
  server.calendar.rule = ({ part }) =>
    part === 'events' ? json({ data: [{ id: 'unreadable' }], count: 1 }) : null;
  await open(server, 'en', withWeekAhead);
  expect(await screen.findByTestId('home-week-ahead-retry')).toBeOnTheScreen();
  expect(screen.queryByText(emptyWeek)).toBeNull();
});

test('a failed refresh after an empty week does not call it empty', async () => {
  jest.useFakeTimers({ now: NOON });
  try {
    const server = new HomeServer();
    server.calendar.events = [];
    await open(server, 'en', withWeekAhead);
    const tick = (ms: number) =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    await tick(0);
    expect(screen.getByText(emptyWeek)).toBeOnTheScreen();
    breakPart.calendar!(server, true);
    await tick(RELOAD_EVERY_MS + 2 * CARD_GAP_MS);
    expect(screen.getByTestId('home-week-ahead-retry')).toBeOnTheScreen();
    expect(screen.queryByText(emptyWeek)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

const asksForFinished = (server: HomeServer) =>
  server.tasks.requests.filter(({ path }) => path.includes('finishedSince'));
const noneFinished = 'Tasks you finish will show up here.';

test('finished tasks are counted by day and compared with the days before', async () => {
  const server = new HomeServer();
  server.tasks.finished = [0, 0, 24, 24 * 6, 24 * 7, 24 * 30].map((hours) =>
    minutes(-60 * hours)
  );
  await open(server, 'en', withCard('tasks-week'));
  const days = await screen.findByTestId('home-tasks-week-days');
  const label: string = days.props.accessibilityLabel;
  expect(label).toMatch(
    /^Finished tasks\. 4 tasks finished · 3 more than the 7 days before\. /
  );
  expect(label).toMatch(/Wednesday, June 10: 2 tasks finished$/);
  expect(label.match(/: 1 task finished/g)).toHaveLength(2);
  expect(label.match(/: 0 tasks finished/g)).toHaveLength(4);
  expect(screen.getAllByTestId('home-tasks-week-bar')).toHaveLength(7);
  await fireEvent.press(days);
  expect(await screen.findByTestId('tab-tasks')).toBeOnTheScreen();
});

test('a Home without the card does not ask for finished tasks', async () => {
  const { server } = await open();
  await loaded();
  expect(asksForFinished(server)).toHaveLength(0);
});

test('finished tasks say when there are none and when nobody knows', async () => {
  const server = new HomeServer();
  let answer: object | null = { finished: [], totalFinishedTasks: 1 };
  server.tasks.rule = ({ path }, next) =>
    path.includes('finishedSince') && answer ? json(answer) : next();
  await open(server, 'en', withCard('tasks-week'));
  expect(
    await screen.findByText('There is too much here to count.')
  ).toBeOnTheScreen();
  // A server that does not know the question.
  answer = {};
  await press('home-tasks-week-retry');
  await waitFor(() =>
    expect(screen.queryByText('There is too much here to count.')).toBeNull()
  );
  expect(screen.getByTestId('home-tasks-week-retry')).toBeOnTheScreen();
  expect(screen.queryByText(noneFinished)).toBeNull();
  answer = null;
  await press('home-tasks-week-retry');
  expect(await screen.findByText(noneFinished)).toBeOnTheScreen();
});

test('has nothing that does not work yet', async () => {
  await open();
  await loaded();
  expect(screen.queryByTestId(/^home-(mira|quick|recent)/)).toBeNull();
  expect(screen.queryByText('Customize Home')).toBeNull();
});

test.each([
  ['home-tasks-t-late', 'my-tasks-search'],
  ['home-calendar-soon', 'tab-calendar'],
  ['home-habits-today', 'habit-open-water'],
])('a tap on %s opens its feature, and back leads home', async (row, there) => {
  await open();
  await loaded();
  await press(row);
  expect(await screen.findByTestId(there)).toBeOnTheScreen();
  expect(screen.queryByTestId(row)).toBeNull();
  await act(async () => void goBack());
  expect(await screen.findByTestId(row)).toBeOnTheScreen();
});

const secretHabit = 'Synthetic private habit';
const secretNote = 'Synthetic private note';

test('names no habit, also after a failed reload', async () => {
  jest.useFakeTimers({
    now: new Date('2026-06-10T05:00:00Z'),
    advanceTimers: true,
  });
  try {
    const server = new HomeServer();
    const { habits } = server;
    habits.habit('secret', { name: secretHabit, description: secretNote });
    habits.entry('secret', '2026-06-10', 1, { note: secretNote });
    await open(server);
    const row = await screen.findByTestId('home-habits-today');
    const expectNoName = () => {
      const texts = renderedTexts();
      expect(texts).toContain('0 of 2 done');
      for (const secret of ['Water', secretHabit, secretNote]) {
        expect(texts).not.toContain(secret);
      }
    };
    expectNoName();
    expect(row).toHaveProp('accessibilityLabel', 'Habits. 0 of 2 done');

    habits.rule = () =>
      json({ error: secretHabit, message: secretNote, name: 'Water' }, 500);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(RELOAD_EVERY_MS + 2 * CARD_GAP_MS);
    });
    expect(await screen.findByTestId('home-habits-retry')).toBeOnTheScreen();
    expect(renderedTexts()).toMatch(/Last updated/);
    expectNoName();

    // Home does not choose habits by whether they are private.
    expect(habits.requests.length).toBeGreaterThan(1);
    for (const { path } of habits.requests) {
      expect(path).not.toContain('private=');
    }
  } finally {
    jest.useRealTimers();
  }
});

test.each([
  ['some', '1 of 2 done'],
  ['all', '2 of 2 done'],
])('counts when %s habits are done', async (which, text) => {
  jest.useFakeTimers({
    now: new Date('2026-06-10T05:00:00Z'),
    advanceTimers: true,
  });
  try {
    const server = new HomeServer();
    server.habits.check('read');
    server.habits.entry('water', '2026-06-10', 3);
    if (which === 'all') server.habits.entry('read', '2026-06-10', true);
    await open(server);
    expect(await screen.findByText(text)).toBeOnTheScreen();
    expect(screen.getByLabelText(`Habits. ${text}`)).toBeOnTheScreen();
  } finally {
    jest.useRealTimers();
  }
});

const breakPart: Record<string, (server: HomeServer, broken: boolean) => void> =
  {
    tasks: ({ tasks }, broken) => {
      tasks.rule = broken
        ? ({ path }, next) =>
            path.startsWith('/api/v1/users/me/tasks') ? json({}, 500) : next()
        : null;
    },
    calendar: ({ calendar }, broken) => {
      calendar.rule = () => (broken ? json({}, 500) : null);
    },
    habits: ({ habits }, broken) => {
      habits.rule = broken ? () => json({}, 500) : null;
    },
  };
const rows = {
  tasks: 'home-tasks-t-late',
  calendar: 'home-calendar-soon',
  habits: 'home-habits-today',
};

test.each(Object.keys(rows) as (keyof typeof rows)[])(
  'when %s fails the others stay, and it can be tried again',
  async (part) => {
    const server = new HomeServer();
    breakPart[part]!(server, true);
    await open(server);
    expect(await screen.findByTestId(`home-${part}-retry`)).toBeOnTheScreen();
    for (const [other, row] of Object.entries(rows)) {
      if (other === part) expect(screen.queryByTestId(row)).toBeNull();
      else expect(await screen.findByTestId(row)).toBeOnTheScreen();
    }
    // A failure does not read as an empty day.
    expect(screen.queryByTestId(`home-${part}`)).toBeNull();
    breakPart[part]!(server, false);
    await press(`home-${part}-retry`);
    expect(await screen.findByTestId(rows[part])).toBeOnTheScreen();
  }
);

test.each([
  ['en', 'No more events today.', 'No habits to show here.'],
  [
    'vi',
    'Hôm nay không còn sự kiện nào.',
    'Không có thói quen nào để hiển thị ở đây.',
  ],
] as const)(
  'an empty day says so in every card (%s)',
  async (locale, events, habits) => {
    const server = new HomeServer();
    server.tasks.tasks.clear();
    server.calendar.events = [];
    server.habits.trackers = [];
    await open(server, locale);
    expect(await screen.findByText(events)).toBeOnTheScreen();
    expect(await screen.findByText(habits)).toBeOnTheScreen();
    for (const part of Object.keys(rows)) {
      expect(await screen.findByTestId(`home-${part}`)).toBeOnTheScreen();
    }
  }
);

test.each(Object.keys(rows) as (keyof typeof rows)[])(
  'nothing in %s and then a failed reload is told as a failure',
  async (part) => {
    jest.useFakeTimers({ now: NOON });
    try {
      const server = new HomeServer();
      server.tasks.tasks.clear();
      server.calendar.events = [];
      server.habits.trackers = [];
      await open(server);
      const tick = (ms: number) =>
        act(async () => {
          await jest.advanceTimersByTimeAsync(ms);
        });
      await tick(0);
      expect(screen.getByTestId(`home-${part}`)).toBeOnTheScreen();
      expect(screen.queryByText(/Last updated/)).toBeNull();
      breakPart[part]!(server, true);
      await tick(RELOAD_EVERY_MS + 2 * CARD_GAP_MS);
      expect(screen.getByTestId(`home-${part}-retry`)).toBeOnTheScreen();
      expect(screen.getByText(/Last updated .*\d/)).toBeOnTheScreen();
      breakPart[part]!(server, false);
      await press(`home-${part}-retry`);
      await tick(2 * CARD_GAP_MS);
      expect(screen.queryByTestId(`home-${part}-retry`)).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  }
);

test('the cards take turns when they load by themselves', async () => {
  jest.useFakeTimers({ now: NOON });
  try {
    const { server } = await open();
    const tick = (ms: number) =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    await tick(0);
    const asked = () => [
      server.tasks.requests.length,
      server.calendar.requests.length,
      server.habits.requests.length,
    ];
    const before = asked();
    const changed = () => asked().map((count, i) => count > before[i]!);
    // None of them waited when the page opened.
    expect(before.every((count) => count > 0)).toBe(true);
    await tick(RELOAD_EVERY_MS);
    expect(changed()).toEqual([true, false, false]);
    await tick(CARD_GAP_MS);
    expect(changed()).toEqual([true, true, false]);
    await tick(CARD_GAP_MS);
    expect(changed()).toEqual([true, true, true]);
  } finally {
    jest.useRealTimers();
  }
});

test('a card without an answer does not say that nothing is due', () => {
  const tasks = {
    tasks: [],
    tasksLoad: 'failed',
    tasksFailure: 'offline',
    loadedAt: null,
  } as unknown as TasksState;
  expect(tasksCard(tasks, 'en', new Date())).toMatchObject({
    status: 'problem',
    problem: expect.stringMatching(/offline/),
  });
  const habits = {
    load: 'loading',
    failure: null,
    habits: null,
  } as unknown as HabitsState;
  expect(habitsCard(habits, phoneClock(), null, 'en').status).toBe('loading');
});
