import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { CalendarFeature } from '../src/connected/calendar/CalendarPage';
import { goBack } from '../src/connected/shell/backSteps';
import { KeptAdds } from '../src/data/kept-adds';
import type { Locale } from '../src/l10n';
import { ThemeProvider } from '../src/ui';
import { accessTo, CalendarServer, holdPart } from './calendar-server';
import { json } from './fakes';
import { FakeEntry } from './kept-entry';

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

const work = {
  connectionId: 'c-1',
  name: 'Work',
  accountEmail: 'me@example.test',
  color: null,
};

async function show({
  calendars = [work] as object[] | null,
  adding = true,
  locale = 'en' as Locale,
  server = new CalendarServer(),
  keptAdds = new KeptAdds(new FakeEntry()),
} = {}) {
  server.preferences = { own: { timezone: 'Asia/Ho_Chi_Minh' } };
  server.googleCalendars = calendars;
  await render(
    <ThemeProvider mode="light">
      <CalendarFeature
        api={accessTo(server, undefined, undefined, { keptAdds })}
        workspace={{ id: 'mine' }}
        locale={locale}
        adding={adding}
      />
    </ThemeProvider>
  );
  await screen.findByText(
    locale === 'vi' ? 'Không có sự kiện sắp tới' : 'No upcoming events'
  );
  return server;
}

const press = async (id: string) =>
  fireEvent.press(await screen.findByTestId(id));
const posts = (server: CalendarServer) =>
  server.requests.filter(({ method }) => method === 'POST');

test('an event is added after its account and its readers were shown', async () => {
  const server = await show();
  await press('calendar-agenda-create');
  expect(screen.getByTestId('event-add-destination')).toHaveTextContent(
    /me@example\.test.*Members who can see/u
  );
  expect(screen.getByTestId('event-form-time-note')).toHaveTextContent(
    'Times are in the time zone Asia/Ho Chi Minh.'
  );
  // This server cannot save these.
  expect(screen.queryByTestId('event-form-all-day')).toBeNull();
  expect(screen.queryByTestId('event-form-recurrence')).toBeNull();
  expect(screen.queryByTestId('event-color-blue')).toBeNull();

  await fireEvent.changeText(screen.getByTestId('event-form-title'), 'Review');
  await press('event-form-start');
  await fireEvent.changeText(screen.getByTestId('event-time'), '23:30');
  await press('event-time-done');
  // One hour, over midnight.
  expect(screen.getByTestId('event-form-end')).toHaveTextContent(
    /Dec 31, 2026, 00:30$/u
  );
  await press('event-form-save');

  expect(await screen.findByTestId('event-add-notice')).toHaveTextContent(
    /Added to Google Calendar \(me@example\.test\)/u
  );
  expect(await screen.findAllByText('Review')).not.toHaveLength(0);
  expect(posts(server)).toHaveLength(1);
  expect(posts(server)[0]?.body).toMatchObject({
    start_at: '2026-12-30T16:30:00.000Z',
    end_at: '2026-12-30T17:30:00.000Z',
  });
});

test.each<[string, { calendars?: null; adding?: boolean }]>([
  ['the server does not offer it', { calendars: null }],
  ['it is switched off', { adding: false }],
])('adding is not offered while %s', async (_name, options) => {
  const server = await show(options);
  expect(screen.queryByTestId('calendar-agenda-create')).toBeNull();
  expect(screen.queryByText(/not available/u)).toBeNull();
  expect(server.asked('google-events')).toHaveLength(
    options.adding === false ? 0 : 1
  );
});

test('a save that gets a 404 keeps the text and says why', async () => {
  const server = await show();
  await press('calendar-agenda-create');
  await fireEvent.changeText(screen.getByTestId('event-form-title'), 'Review');
  server.rule = ({ method }) => (method === 'POST' ? json({}, 404) : null);
  await press('event-form-save');
  expect(
    await screen.findByText(
      'Not saved. Adding to Google Calendar is not available right now.'
    )
  ).toBeOnTheScreen();
  expect(screen.getByDisplayValue('Review')).toBeOnTheScreen();
  expect(screen.queryByTestId('event-add-again')).toBeNull();
});

test('without a connected calendar the form says where to connect one', async () => {
  await show({ calendars: [] });
  await press('calendar-agenda-create');
  expect(screen.getByText('No Google calendar to add to')).toBeOnTheScreen();
  expect(screen.queryByTestId('event-form-save')).toBeNull();
});

test('an event that is not confirmed stays in sight until it is settled', async () => {
  const server = await show();
  server.rule = ({ part, method }) =>
    part === 'google-events' && method === 'POST'
      ? json({ code: 'NOT_CONFIRMED' }, 503)
      : null;
  await press('calendar-agenda-create');
  await fireEvent.changeText(screen.getByTestId('event-form-title'), 'Review');
  await press('event-form-save');
  expect(await screen.findByTestId('event-add-unconfirmed')).toBeOnTheScreen();
  expect(screen.queryByTestId('event-form-save')).toBeNull();

  await act(async () => void goBack());
  expect(await screen.findByTestId('event-add-notice')).toHaveTextContent(
    /couldn't confirm.*Review/u
  );
  await fireEvent.press(screen.getByText('Open'));
  server.rule = () => null;
  await press('event-add-again');
  expect(
    await screen.findByText(/Added to Google Calendar/u)
  ).toBeOnTheScreen();
  expect(posts(server)[1]?.body).toEqual(posts(server)[0]?.body);
});

test('changing an unconfirmed event warns about the earlier one', async () => {
  const server = await show();
  server.rule = ({ method }) => (method === 'POST' ? json({}, 500) : null);
  await press('calendar-agenda-create');
  await fireEvent.changeText(screen.getByTestId('event-form-title'), 'Review');
  await press('event-form-save');
  await press('event-add-change');
  expect(
    screen.getByText(
      'The first event may already be in Google Calendar. If you change it and save, there could be two.'
    )
  ).toBeOnTheScreen();
  await press('event-add-confirm');
  expect(await screen.findByTestId('event-form-save')).toBeOnTheScreen();
  expect(posts(server)).toHaveLength(1);
});

test.each([
  [
    'the list becomes empty',
    json({ calendars: [] }),
    'No Google calendar to add to. Connect your Google account in the calendar on tuturuuu.com, then come back.',
  ],
  [
    'adding is no longer offered',
    json({}, 404),
    'Adding to Google Calendar is not available right now.',
  ],
  [
    'the right is gone',
    json({}, 403),
    /^You need permission to manage the calendar/u,
  ],
])('typed text stays in sight when %s', async (_name, list, words) => {
  const server = await show();
  await press('calendar-agenda-create');
  await fireEvent.changeText(screen.getByTestId('event-form-title'), 'Review');
  server.rule = ({ part, method }) => {
    if (part !== 'google-events') return null;
    return method === 'POST'
      ? json({ code: 'CALENDAR_UNAVAILABLE' }, 409)
      : list;
  };
  await press('event-form-save');
  expect(await screen.findByText(words)).toBeOnTheScreen();
  expect(screen.getByDisplayValue('Review')).toBeOnTheScreen();
  // Without a calendar nothing more is sent.
  await press('event-form-save');
  expect(posts(server)).toHaveLength(1);
});

test.each([
  ['offers a calendar', [work], null],
  [
    'does not offer adding',
    null,
    'Adding to Google Calendar is not available right now.',
  ],
])(
  'nothing is said about calendars before the server %s',
  async (_name, calendars, words) => {
    const keptAdds = new KeptAdds(new FakeEntry());
    await keptAdds.for('user-1', 'mine').write(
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
        calendar: work,
        timeZone: 'UTC',
        sentAt: Date.now(),
      },
      new AbortController().signal
    );
    const server = new CalendarServer();
    const release = holdPart(server, 'google-events');
    await show({ calendars, server, keptAdds });
    await fireEvent.press(await screen.findByText('Open'));
    await press('event-add-change');
    await press('event-add-confirm');
    expect(await screen.findByTestId('event-form-save')).toBeOnTheScreen();
    expect(screen.queryByText(/not available/u)).toBeNull();
    expect(screen.queryByText(/No Google calendar/u)).toBeNull();

    await act(async () => release());
    if (words) expect(await screen.findByText(words)).toBeOnTheScreen();
    else expect(screen.queryByText(/not available/u)).toBeNull();
    expect(screen.getByDisplayValue('Review')).toBeOnTheScreen();
    expect(posts(server)).toHaveLength(0);
  }
);

test('Back asks before typed text is lost', async () => {
  await show();
  await press('calendar-agenda-create');
  await fireEvent.changeText(screen.getByTestId('event-form-title'), 'Review');
  await act(async () => void goBack());
  expect(screen.getByText('This event has not been saved.')).toBeOnTheScreen();
  await press('event-add-confirm');
  expect(await screen.findByText('No upcoming events')).toBeOnTheScreen();
});

test('the note about an event that ended says that its text is deleted', async () => {
  const server = await show();
  server.rule = ({ method }) => (method === 'POST' ? json({}, 500) : null);
  await press('calendar-agenda-create');
  await fireEvent.changeText(screen.getByTestId('event-form-title'), 'Review');
  await press('event-form-save');
  await screen.findByTestId('event-add-change');
  server.rule = ({ part }) =>
    part === 'google-events' ? json({ error: 'text' }, 403) : null;
  await press('event-add-again');
  expect(await screen.findByTestId('event-add-notice')).toHaveTextContent(
    /An event may not have been added\. Look in Google Calendar\. Its text has been deleted from this phone\./u
  );
});

test('the form speaks Vietnamese', async () => {
  await show({ locale: 'vi' });
  await press('calendar-agenda-create');
  expect(screen.getByText('Lịch Google')).toBeOnTheScreen();
  expect(screen.getByTestId('event-add-destination')).toHaveTextContent(
    /tài khoản Google me@example\.test/u
  );
});
