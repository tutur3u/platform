import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { CalendarFeature } from '../src/connected/calendar/CalendarPage';
import type { Locale } from '../src/l10n';
import { ThemeProvider } from '../src/ui';
import {
  accessTo,
  CalendarServer,
  eventRow,
  holdPart,
  occurrenceRow,
} from './calendar-server';
import { json } from './fakes';

beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-12-30T03:00:00Z'),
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

async function show(
  server: CalendarServer,
  { timeZone = 'Asia/Ho_Chi_Minh', locale = 'en' as Locale } = {}
) {
  server.preferences = { own: { timezone: timeZone }, ...server.preferences };
  const access: Record<string, ReturnType<typeof accessTo>> = {
    mine: accessTo(server),
    team: accessTo(server),
  };
  const page = (workspace: string) => (
    <ThemeProvider mode="light">
      <CalendarFeature
        api={access[workspace] ?? accessTo(server)}
        workspace={{ id: workspace }}
        locale={locale}
      />
    </ThemeProvider>
  );
  const view = await render(page('mine'));
  return { switchTo: (id: string) => view.rerender(page(id)) };
}

const standup = eventRow(
  'standup',
  '2026-12-30T04:00:00Z',
  '2026-12-30T04:30:00Z',
  {
    title: 'Standup',
    location: 'Room 2',
    description: '<p>Bring <b>notes</b></p>',
  }
);

test('the agenda shows single, repeating, all-day and multi-day events', async () => {
  const server = new CalendarServer();
  server.events = [
    standup,
    eventRow('trip', '2026-12-31T00:00:00Z', '2027-01-02T00:00:00Z', {
      title: 'Trip',
    }),
  ];
  server.series = [
    occurrenceRow('gym', '2026-12-30T10:00:00Z', '2026-12-30T11:00:00Z', {
      title: 'Gym',
    }),
  ];
  await show(server);
  expect(await screen.findByText('Standup')).toBeOnTheScreen();
  // 04:00 UTC in the zone of the phone.
  expect(screen.getByText('11:00 – 11:30')).toBeOnTheScreen();
  expect(screen.getAllByText('Trip')).toHaveLength(2);
  expect(screen.getByTestId('agenda-day-2027-01-01')).toBeOnTheScreen();
  expect(screen.queryByTestId('agenda-day-2027-01-02')).toBeNull();

  await fireEvent.press(screen.getByTestId('agenda-event-gym'));
  expect(await screen.findByText('Weekly, every 2')).toBeOnTheScreen();
});

test('details show the text of the description and nothing to change', async () => {
  const server = new CalendarServer();
  server.events = [standup];
  await show(server);
  const entry = await screen.findByTestId('agenda-event-standup');
  // The list leaves the description to the details.
  expect(screen.queryByText(/Bring/)).toBeNull();
  await fireEvent.press(entry);
  expect(await screen.findByText('Bring notes')).toBeOnTheScreen();
  expect(screen.getByText('Room 2')).toBeOnTheScreen();
  expect(screen.queryByTestId('event-detail-edit')).toBeNull();
  expect(screen.queryByTestId('event-detail-delete')).toBeNull();
});

test('events of connected calendars are all shown and say where they are from', async () => {
  const server = new CalendarServer();
  const at = ['2026-12-30T04:00:00Z', '2026-12-30T05:00:00Z'] as const;
  const google = { title: 'Review', provider: 'google' };
  server.events = [
    eventRow('own', ...at, { title: 'Review' }),
    eventRow('g-1', ...at, google),
    eventRow('g-2', ...at, google),
    eventRow('g-day', '2026-12-30T00:00:00Z', '2026-12-31T00:00:00Z', {
      title: 'Holiday',
      provider: 'google',
    }),
    eventRow('m-1', ...at, { title: 'Call', provider: 'microsoft' }),
  ];
  await show(server);
  expect(await screen.findAllByText('Review')).toHaveLength(3);
  expect(screen.getAllByText('11:00 – 12:00 · Google Calendar')).toHaveLength(
    2
  );
  expect(screen.getByText('11:00 – 12:00 · Outlook')).toBeOnTheScreen();
  expect(screen.getByText('11:00 – 12:00')).toBeOnTheScreen();

  await fireEvent.press(screen.getByText('Day'));
  expect(await screen.findByText('Google Calendar')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('day-event-g-1'));
  expect(await screen.findByTestId('event-detail-source')).toHaveTextContent(
    'Google Calendar'
  );
  expect(screen.queryByTestId('event-detail-edit')).toBeNull();
});

test('events of calendars that are off are left out', async () => {
  const server = new CalendarServer();
  const at = ['2026-12-30T04:00:00Z', '2026-12-30T05:00:00Z'] as const;
  server.calendars = [
    { id: 'c-on', name: 'Work', is_enabled: true },
    { id: 'c-off', name: 'Habits', is_enabled: false },
  ];
  server.connections = [
    { calendar_id: 'x-on', calendar_name: 'Mine', is_enabled: true },
    { calendar_id: 'x-off', calendar_name: 'Team', is_enabled: false },
  ];
  server.events = [
    eventRow('1', ...at, { title: 'On', source_calendar_id: 'c-on' }),
    eventRow('2', ...at, { title: 'Off', source_calendar_id: 'c-off' }),
    eventRow('3', ...at, { title: 'Copied', external_calendar_id: 'x-on' }),
    eventRow('4', ...at, { title: 'Hidden', google_calendar_id: 'x-off' }),
    eventRow('5', ...at, { title: 'Without calendar' }),
  ];
  server.series = [
    occurrenceRow('6', ...at, { title: 'Run', source_calendar_id: 'c-off' }),
  ];
  await show(server);
  for (const title of ['On', 'Copied', 'Without calendar']) {
    expect(await screen.findByText(title)).toBeOnTheScreen();
  }
  for (const title of ['Off', 'Hidden', 'Run']) {
    expect(screen.queryByText(title)).toBeNull();
  }
});

test('without the switches everything is shown and the person is told', async () => {
  const server = new CalendarServer();
  server.events = [standup];
  server.rule = ({ part }) => (part === 'connections' ? json({}, 500) : null);
  await show(server);
  expect(await screen.findByText('Standup')).toBeOnTheScreen();
  expect(screen.getByText(/all of them are shown/)).toBeOnTheScreen();
});

test('it says when connected calendars were copied, or that nobody knows', async () => {
  const server = new CalendarServer();
  server.events = [standup];
  await show(server);
  await screen.findByText('Standup');
  // Somebody else's calendar without an event here is nothing to talk about.
  server.connections = [
    { calendar_id: 'x', calendar_name: 'Theirs', is_enabled: true },
  ];
  expect(screen.queryByTestId('calendar-sync-note')).toBeNull();
  await screen.unmount();
  await show(server);
  await screen.findByText('Standup');
  expect(screen.queryByTestId('calendar-sync-note')).toBeNull();
  await screen.unmount();

  server.events = [{ ...standup, provider: 'google' }];
  await show(server);
  expect(await screen.findByText(/It is not known when/)).toBeOnTheScreen();
  await screen.unmount();

  server.events = [standup];
  server.accounts = [{ id: 'a-1', provider: 'google' }];
  await show(server);
  expect(await screen.findByText(/It is not known when/)).toBeOnTheScreen();
  await screen.unmount();

  server.lastSuccessAt = '2026-12-08T20:30:00Z';
  await show(server);
  // 20:30 UTC is the next morning in the chosen zone.
  expect(
    await screen.findByText(/last updated: Dec 9, 2026, 03:30/)
  ).toBeOnTheScreen();
  await screen.unmount();

  server.sync = { state: 'degraded', reason: 'reconnect_required' };
  await show(server);
  expect(await screen.findByTestId('calendar-sync-note')).toHaveTextContent(
    'Some connected calendars may be out of date. Last successful update: Dec 9, 2026, 03:30'
  );
});

test('opening asks the server for new copies and shows what came', async () => {
  const server = new CalendarServer();
  server.phoneSync = { enabled: true, minIntervalSeconds: 300 };
  server.connections = [
    { calendar_id: 'x', calendar_name: 'Mine', is_enabled: true },
  ];
  server.rule = ({ part }) => {
    if (part === 'sync') server.events = [standup];
    return null;
  };
  await show(server);
  expect(await screen.findByText('Standup')).toBeOnTheScreen();
  expect(server.asked('sync')).toHaveLength(1);
});

test('an event removed elsewhere says so once it is opened', async () => {
  const server = new CalendarServer();
  server.events = [standup];
  await show(server);
  await screen.findByText('Standup');
  server.events = [];
  await fireEvent.press(screen.getByTestId('agenda-event-standup'));
  expect(await screen.findByText('Event not found')).toBeOnTheScreen();
});

test('encrypted text is never shown, and the event keeps its time', async () => {
  const encrypted = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZn';
  const server = new CalendarServer();
  server.events = [
    {
      ...standup,
      title: encrypted,
      description: encrypted,
      is_encrypted: true,
    },
    eventRow('other', '2026-12-30T04:00:00Z', '2026-12-30T04:30:00Z', {
      title: encrypted,
    }),
  ];
  await show(server);
  expect(await screen.findAllByText('Encrypted event')).toHaveLength(2);
  expect(screen.getAllByText('11:00 – 11:30')).toHaveLength(2);
  expect(screen.queryByText(encrypted)).toBeNull();
  await fireEvent.press(screen.getByTestId('agenda-event-standup'));
  expect(
    await screen.findByText(/encrypted and could not be opened/)
  ).toBeOnTheScreen();
});

test('a failed first read is an error, not an empty calendar', async () => {
  const server = new CalendarServer();
  server.rule = ({ part }) => (part === 'events' ? json({}, 500) : null);
  await show(server);
  expect(
    await screen.findByText("Couldn't load calendar events right now")
  ).toBeOnTheScreen();
  expect(screen.queryByText('No upcoming events')).toBeNull();

  server.rule = () => null;
  await fireEvent.press(screen.getByText('Retry'));
  expect(await screen.findByText('No upcoming events')).toBeOnTheScreen();
});

test('without the repeating events nobody is told that nothing is planned', async () => {
  const server = new CalendarServer();
  server.rule = ({ part }) => (part === 'series' ? json({}, 503) : null);
  await show(server);
  expect(
    await screen.findByText("Couldn't load calendar events right now")
  ).toBeOnTheScreen();
  expect(screen.queryByText('No upcoming events')).toBeNull();
});

test('single events are not shown as the whole plan', async () => {
  const server = new CalendarServer();
  server.events = [standup];
  server.series = [
    occurrenceRow('gym', '2026-12-30T10:00:00Z', '2026-12-30T11:00:00Z', {
      title: 'Gym',
    }),
  ];
  const release = holdPart(server, 'series');
  await show(server);
  await waitFor(() => expect(server.asked('events')).not.toHaveLength(0));
  // Enough time for the answers that are not held.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.queryByText('Standup')).toBeNull();
  await act(async () => release());
  expect(await screen.findByText('Gym')).toBeOnTheScreen();
  expect(screen.getByText('Standup')).toBeOnTheScreen();
});

test('missing repeating events are said next to the others', async () => {
  const server = new CalendarServer();
  server.events = [standup];
  server.rule = ({ part }) => (part === 'series' ? json({}, 503) : null);
  await show(server);
  expect(
    await screen.findByText("Couldn't load recurring events.")
  ).toBeOnTheScreen();
  expect(screen.getByText('Standup')).toBeOnTheScreen();
});

test('no permission and offline have their own words', async () => {
  const server = new CalendarServer();
  server.rule = ({ part }) =>
    part === 'events' || part === 'series' ? json({ error: 'x' }, 403) : null;
  const { switchTo } = await show(server);
  await waitFor(() =>
    expect(screen.queryByTestId('calendar-mode-tabs')).toBeNull()
  );
  expect(screen.queryByText('No upcoming events')).toBeNull();
  expect(screen.queryByText('Retry')).toBeNull();
  expect(
    screen.getByText(/need permission to manage the calendar/)
  ).toBeOnTheScreen();

  server.rule = () => {
    throw new TypeError('Network failed');
  };
  await switchTo('team');
  expect(await screen.findByText('Retry')).toBeOnTheScreen();
  expect(screen.queryByText('No upcoming events')).toBeNull();
});

test('a late answer for one workspace never shows in another', async () => {
  const server = new CalendarServer();
  server.events = [standup];
  const release = holdPart(server, 'events');
  const { switchTo } = await show(server);
  server.rule = () => null;
  server.events = [];
  await switchTo('team');
  expect(await screen.findByText('No upcoming events')).toBeOnTheScreen();
  server.events = [standup];
  await act(async () => release());
  expect(screen.queryByText('Standup')).toBeNull();
});

test('the day view places an event in the chosen zone and steps by a day', async () => {
  const server = new CalendarServer();
  server.preferences = { own: { timezone: 'America/New_York' } };
  server.events = [standup];
  await show(server);
  // 04:00 UTC on the 30th is late on the 29th in New York, where it is now 22:00.
  await fireEvent.press(await screen.findByText('Day'));
  expect(await screen.findByTestId('day-event-standup')).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Standup, 23:00 – 23:30, Room 2')
  ).toBeOnTheScreen();
  expect(screen.getByTestId('day-now-indicator')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('calendar-next-day'));
  expect(screen.queryByTestId('day-event-standup')).toBeNull();
  expect(screen.queryByTestId('day-now-indicator')).toBeNull();
  await fireEvent.press(screen.getByTestId('calendar-day-today'));
  expect(screen.getByTestId('day-event-standup')).toBeOnTheScreen();
});

/** The dates stand below the title and between the arrows. */
const heading = async (dates: string) =>
  expect(await screen.findAllByText(dates)).toHaveLength(2);

test('the week and three days show the events and step by their length', async () => {
  const server = new CalendarServer();
  server.preferences = {
    own: { timezone: 'UTC', first_day_of_week: 'monday' },
  };
  server.events = [
    { ...standup, provider: 'google' },
    eventRow('party', '2027-01-02T19:00:00Z', '2027-01-02T22:00:00Z', {
      title: 'Party',
    }),
  ];
  await show(server);
  await fireEvent.press(await screen.findByText('Week'));
  await heading('Dec 28, 2026 – Jan 3, 2027');
  expect(screen.getByText('Party')).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Standup, 04:00 – 04:30, Room 2, Google Calendar')
  ).toBeOnTheScreen();
  expect(screen.getByTestId('multiday-now-2026-12-30')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('calendar-multiday-next'));
  await heading('Jan 4, 2027 – Jan 10, 2027');
  expect(screen.queryByText('Party')).toBeNull();
  await fireEvent.press(screen.getByTestId('calendar-multiday-today'));

  await fireEvent.press(screen.getByText('3 Days'));
  await heading('Dec 30, 2026 – Jan 1, 2027');
  expect(screen.queryByText('Party')).toBeNull();
  await fireEvent.press(screen.getByTestId('calendar-multiday-next'));
  expect(await screen.findByText('Party')).toBeOnTheScreen();

  // A day opens on its own, and an event with its details.
  await fireEvent.press(screen.getByTestId('multiday-header-2027-01-02'));
  await fireEvent.press(await screen.findByTestId('day-event-party'));
  expect(await screen.findByText('Jan 2, 2027')).toBeOnTheScreen();
});

test('a week in two months is not shown before both were read', async () => {
  const server = new CalendarServer();
  server.preferences = {
    own: { timezone: 'UTC', first_day_of_week: 'monday' },
  };
  server.events = [standup];
  await show(server);
  await fireEvent.press(await screen.findByText('Week'));
  await heading('Dec 28, 2026 – Jan 3, 2027');
  server.rule = ({ part }) => (part === 'events' ? json({}, 500) : null);
  // Far enough to leave the months that were read before.
  for (let step = 0; step < 15; step++) {
    await act(async () => {});
    const next = screen.queryByTestId('calendar-multiday-next');
    if (next) await fireEvent.press(next);
  }
  expect(
    await screen.findByText("Couldn't load calendar events right now")
  ).toBeOnTheScreen();
  expect(screen.queryByTestId(/^multiday-column-/)).toBeNull();
});

test('search finds loaded events only, and says which months those are', async () => {
  const server = new CalendarServer();
  const on = (day: string) => [`${day}T10:00:00Z`, `${day}T11:00:00Z`] as const;
  server.calendars = [{ id: 'c-off', name: 'Habits', is_enabled: false }];
  server.events = [
    standup,
    eventRow('early', ...on('2026-12-03'), { title: 'Họp nhóm' }),
    eventRow('late', ...on('2027-01-20'), {
      title: 'Call',
      description: '<a href="https://example.test">Về cuộc họp</a> g&agrave;',
      provider: 'google',
    }),
    eventRow('off', ...on('2026-12-31'), {
      title: 'Họp kín',
      source_calendar_id: 'c-off',
    }),
    eventRow('far', ...on('2027-08-01'), { title: 'Họp năm' }),
  ];
  await show(server);
  await fireEvent.press(await screen.findByTestId('calendar-search'));
  expect(screen.getByTestId('calendar-search-scope')).toHaveTextContent(
    'Only the events loaded on this phone are searched: Dec 2026 – Feb 2027.'
  );
  // Before anything is typed there is nothing to find, or to miss.
  expect(screen.queryByTestId('calendar-search-empty')).toBeNull();

  const input = screen.getByTestId('calendar-search-input');
  await fireEvent.changeText(input, 'hop');
  expect(screen.getByText('Họp nhóm')).toBeOnTheScreen();
  expect(
    screen.getByText('Jan 20, 2027 · 17:00 – 18:00 · Google Calendar')
  ).toBeOnTheScreen();
  expect(screen.queryByText('Họp kín')).toBeNull();
  expect(screen.queryByText('Họp năm')).toBeNull();

  // What is searched is the text that people read.
  await fireEvent.changeText(input, 'href');
  expect(screen.getByTestId('calendar-search-empty')).toBeOnTheScreen();
  await fireEvent.changeText(input, 'gà');
  expect(screen.getByText(/^Jan 20, 2027/u)).toBeOnTheScreen();
  await fireEvent.changeText(input, 'hop');

  // Back from an event the search is as it was.
  await fireEvent.press(screen.getByTestId('calendar-search-result-early'));
  await fireEvent.press(await screen.findByLabelText('Back'));
  expect(await screen.findByText('Họp nhóm')).toBeOnTheScreen();

  await fireEvent.changeText(
    screen.getByTestId('calendar-search-input'),
    'nothing like this'
  );
  expect(screen.getByTestId('calendar-search-empty')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Back'));
  expect(await screen.findByText('Standup')).toBeOnTheScreen();
});

test('the month shows events, and a month that was never read is not empty', async () => {
  const server = new CalendarServer();
  server.events = [standup];
  await show(server);
  await fireEvent.press(await screen.findByText('Month'));
  expect(
    await screen.findByLabelText(/December 30, 2026.*1 event/)
  ).toBeOnTheScreen();
  server.rule = ({ part }) => (part === 'events' ? json({}, 500) : null);
  for (let step = 0; step < 15; step++) {
    await act(async () => {});
    const next = screen.queryByTestId('calendar-month-next');
    if (next) await fireEvent.press(next);
  }
  expect(
    await screen.findByText("Couldn't load calendar events right now")
  ).toBeOnTheScreen();
  expect(screen.queryByTestId('calendar-month-weekdays')).toBeNull();
  // The way back is still there.
  await fireEvent.press(screen.getByTestId('calendar-month-today'));
  expect(
    await screen.findByLabelText(/December 30, 2026.*1 event/)
  ).toBeOnTheScreen();
});

test('it speaks Vietnamese', async () => {
  const server = new CalendarServer();
  server.events = [{ ...standup, title: null }];
  await show(server, { locale: 'vi' });
  expect(await screen.findByText('(Không có tiêu đề)')).toBeOnTheScreen();
  expect(screen.getAllByText('Hôm nay')).toHaveLength(2);
});

test('a team whose connected calendars are all off looks empty, not broken', async () => {
  const server = new CalendarServer();
  server.connections = [
    { calendar_id: 'work', calendar_name: 'Work', is_enabled: false },
  ];
  await show(server);
  expect(await screen.findByText('No upcoming events')).toBeOnTheScreen();
  expect(screen.queryByText('Retry')).toBeNull();
  expect(screen.queryByText(/could not be read/)).toBeNull();
});
