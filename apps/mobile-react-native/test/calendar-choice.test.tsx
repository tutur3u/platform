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
import { accessTo, CalendarServer, eventRow } from './calendar-server';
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

const AT = ['2026-12-30T04:00:00Z', '2026-12-30T05:00:00Z'] as const;

function serverWithCalendars() {
  const server = new CalendarServer();
  server.calendars = [
    { id: 'c-work', name: 'Work', is_enabled: true },
    { id: 'c-habits', name: 'Habits', is_enabled: false, is_system: true },
  ];
  server.connections = [
    {
      calendar_id: 'x-mine',
      calendar_name: 'Family',
      is_enabled: true,
      auth_token_id: 'account-1',
    },
    {
      calendar_id: 'x-theirs',
      calendar_name: 'Of a colleague',
      is_enabled: true,
      auth_token_id: 'account-2',
    },
  ];
  server.accounts = [
    { id: 'account-1', provider: 'google', account_email: 'me@example.test' },
  ];
  server.events = [
    eventRow('1', ...AT, { title: 'Meeting', source_calendar_id: 'c-work' }),
    eventRow('2', ...AT, { title: 'Dinner', external_calendar_id: 'x-mine' }),
  ];
  return server;
}

async function choose(server: CalendarServer, locale: Locale = 'en') {
  await render(
    <ThemeProvider mode="light">
      <CalendarFeature
        api={accessTo(server)}
        workspace={{ id: 'mine' }}
        locale={locale}
      />
    </ThemeProvider>
  );
  await screen.findByText('Meeting');
  await fireEvent.press(screen.getByTestId('calendar-choose'));
  await screen.findByTestId('calendar-switch-c-work');
}

const isOn = (key: string) =>
  screen.getByTestId(`calendar-switch-${key}`).props.accessibilityState;
const tap = (key: string) =>
  fireEvent.press(screen.getByTestId(`calendar-switch-${key}`));
const back = () => fireEvent.press(screen.getByLabelText('Back'));

/** Holds the changes until `release` is called with an answer or with null. */
function holdChanges(server: CalendarServer) {
  let release: (answer: ReturnType<typeof json> | null) => void = () => {};
  const wait = new Promise<ReturnType<typeof json> | null>((resolve) => {
    release = resolve;
  });
  server.rule = ({ method }) => (method === 'PATCH' ? wait : null);
  return release;
}

test('it lists the switches of the website', async () => {
  await choose(serverWithCalendars());
  expect(isOn('c-work')).toMatchObject({ checked: true, disabled: false });
  expect(isOn('c-habits')).toMatchObject({ checked: false, disabled: false });
  expect(
    await screen.findByText('Google Calendar · me@example.test')
  ).toBeOnTheScreen();
  expect(isOn('row-0')).toMatchObject({ checked: true });
  // Only its owner could switch it on again.
  expect(screen.queryByText('Of a colleague')).toBeNull();
  expect(screen.getByText(/applies to everyone/)).toBeOnTheScreen();
});

test('a calendar without a readable name is listed as connected', async () => {
  const server = serverWithCalendars();
  server.calendars.push(
    { id: 'c-other', name: 'other@example.test', is_enabled: true },
    { id: 'c-mine', name: 'Me@example.test', is_enabled: true }
  );
  server.connections.push({
    calendar_id: 'group@example.test',
    is_enabled: true,
    auth_token_id: 'account-1',
  });
  await choose(server);
  expect(
    await screen.findByText('Google Calendar · me@example.test')
  ).toBeOnTheScreen();
  expect(screen.getByText('Me@example.test')).toBeOnTheScreen();
  expect(screen.queryByText(/other@/)).toBeNull();
  expect(screen.queryByText(/group@/)).toBeNull();
  expect(screen.getAllByText('Connected calendar')).toHaveLength(2);
});

test('a calendar is hidden once the server confirmed it, and not before', async () => {
  const server = serverWithCalendars();
  await choose(server);
  const release = holdChanges(server);
  await tap('c-work');
  expect(isOn('c-work')).toMatchObject({ checked: true, disabled: true });
  expect(screen.getByText('Saving…')).toBeOnTheScreen();
  // Another tap while it is being saved sends nothing.
  await tap('c-work');
  await act(async () => release(null));
  await waitFor(() =>
    expect(isOn('c-work')).toMatchObject({ checked: false, disabled: false })
  );
  expect(server.changes).toHaveLength(1);
  await back();
  expect(await screen.findByText('Dinner')).toBeOnTheScreen();
  expect(screen.queryByText('Meeting')).toBeNull();

  await fireEvent.press(screen.getByTestId('calendar-choose'));
  await tap('row-0');
  await waitFor(() => expect(isOn('row-0')).toMatchObject({ checked: false }));
  await back();
  expect(screen.queryByText('Dinner')).toBeNull();
});

test('a refusal keeps the calendar as it was and is not sent again', async () => {
  const server = serverWithCalendars();
  await choose(server);
  server.rule = ({ method }) =>
    method === 'PATCH' ? json({ error: 'x' }, 403) : null;
  await tap('c-work');
  expect(
    await screen.findByText(/Not saved. You do not have permission/)
  ).toBeOnTheScreen();
  expect(isOn('c-work')).toMatchObject({ checked: true, disabled: false });
  expect(server.changes).toHaveLength(1);

  // The person tries again.
  server.rule = () => null;
  await tap('c-work');
  await waitFor(() => expect(isOn('c-work')).toMatchObject({ checked: false }));
  expect(screen.queryByText(/Not saved/)).toBeNull();
});

test('a lost answer is not confirmed, unless the server has the change', async () => {
  const server = serverWithCalendars();
  await choose(server);
  const lost = () => {
    throw new TypeError('Network failed');
  };
  server.rule = ({ method }) => (method === 'PATCH' ? lost() : null);
  await tap('c-work');
  expect(await screen.findByText(/Not confirmed/)).toBeOnTheScreen();
  expect(isOn('c-work')).toMatchObject({ checked: true });

  // This time it arrives and only the answer is lost.
  server.rule = ({ method }) => {
    if (method !== 'PATCH') return null;
    Object.assign(server.calendars[0] ?? {}, { is_enabled: false });
    return lost();
  };
  await tap('c-work');
  await waitFor(() => expect(isOn('c-work')).toMatchObject({ checked: false }));
  expect(screen.queryByText(/Not confirmed/)).toBeNull();
  expect(server.changes).toHaveLength(2);
});

test('a list that was asked for before a change does not undo it', async () => {
  const server = serverWithCalendars();
  await choose(server);
  let answerList = () => {};
  const held = new Promise<void>((resolve) => {
    answerList = resolve;
  });
  const before = json({
    calendars: server.calendars.map((row) => ({ ...row })),
    canManage: true,
  });
  server.rule = async ({ part, method }) => {
    if (part !== 'calendars' || method !== 'GET') return null;
    await held;
    return before;
  };
  const scroll = screen.getByTestId('calendar-choice-list');
  await act(async () => scroll.props.refreshControl.props.onRefresh());
  await tap('c-work');
  await waitFor(() => expect(isOn('c-work')).toMatchObject({ checked: false }));
  await act(async () => answerList());
  expect(isOn('c-work')).toMatchObject({ checked: false });
});

test('without the permission only own calendars can be switched', async () => {
  const server = serverWithCalendars();
  server.rights = { canManage: false, ownCalendarIds: ['c-work'] };
  await choose(server);
  expect(isOn('c-work')).toMatchObject({ disabled: false });
  expect(isOn('c-habits')).toMatchObject({ disabled: true });
  expect(screen.getByText(/To switch the other calendars/)).toBeOnTheScreen();
});

test('accounts that cannot be read are said next to the other calendars', async () => {
  const server = serverWithCalendars();
  server.rule = ({ part }) => (part === 'accounts' ? json({}, 500) : null);
  await choose(server);
  expect(
    screen.getByText(/Could not load your connected accounts/)
  ).toBeOnTheScreen();
  server.rule = () => null;
  await fireEvent.press(screen.getByText('Retry'));
  expect(await screen.findByText('Family')).toBeOnTheScreen();
});

test('it speaks Vietnamese', async () => {
  await choose(serverWithCalendars(), 'vi');
  expect(screen.getByText('Chọn lịch')).toBeOnTheScreen();
});
