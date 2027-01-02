// The page of a day: what one tap does, and what other devices did.
// Synthetic fixtures only. No real people or habits.
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { HabitsFeature } from '../src/connected/habits/HabitsFeature';
import { parseWorkspace } from '../src/logic/workspace';
import { ThemeProvider } from '../src/ui';
import { workspaceJson } from './fakes';
import { field, HabitsServer, OTHER, WS } from './habits-server';

const TODAY = '2026-06-10';
const press = async (id: string) =>
  fireEvent.press(await screen.findByTestId(id));
const row = (id: string) => screen.findByTestId(`habit-open-${id}`);

function habits() {
  const server = new HabitsServer();
  server.habit('water', {
    name: 'Water',
    target_value: 2000,
    quick_add_values: [250, 500],
    input_schema: [field('value', 'number', { unit: 'ml' })],
  });
  return server;
}

const minutes = (server: HabitsServer) =>
  server.habit('guitar', {
    name: 'Guitar',
    target_value: 30,
    quick_add_values: [10],
    input_schema: [field('value', 'duration', { unit: 'min' })],
  });

const show = (server: HabitsServer) =>
  render(
    <ThemeProvider mode="light" reducedMotion>
      <HabitsFeature
        workspace={parseWorkspace(workspaceJson(WS, { name: 'Test space' }))}
        api={server.access()}
        locale="en"
        clock={() => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' })}
      />
    </ThemeProvider>
  );

const stored = (server: HabitsServer) =>
  server.entries.map(({ entry_date, values }) => [
    entry_date,
    Object.values(values)[0],
  ]);

test('takes back the last amount of the day, and nothing else', async () => {
  const server = habits();
  server.entry('water', TODAY, 500);
  server.entry('water', TODAY, 900, { user_id: OTHER });
  await show(server);
  await press('habit-add-water');
  await screen.findByText('750 ml / 2 L');
  await waitFor(() => expect(server.entries).toHaveLength(3));
  await press('habit-undo-water');
  expect(await screen.findByText('500 ml / 2 L')).toBeTruthy();
  expect(stored(server)).toEqual([
    [TODAY, 500],
    [TODAY, 900],
  ]);
});

test('an entry that another device changed is shown before it is deleted', async () => {
  const server = habits();
  const entry = server.entry('water', TODAY, 500);
  await show(server);
  await screen.findByTestId('habit-undo-water');
  Object.assign(entry, {
    values: { value: 700 },
    primary_value: 700,
    updated_at: '2026-06-10T05:00:01Z',
  });
  await press('habit-undo-water');
  expect(await screen.findByText(/Another device changed/)).toBeTruthy();
  expect(await screen.findByText('700 ml / 2 L')).toBeTruthy();
  expect(server.entries).toHaveLength(1);
  await press('habit-undo-water');
  expect(await screen.findByText('0 ml / 2 L')).toBeTruthy();
  expect(server.entries).toHaveLength(0);
});

test('an amount that was never sent is taken back without the server', async () => {
  const server = habits();
  await show(server);
  await screen.findByTestId('habits-garden');
  server.rule = () => {
    throw new Error('no network');
  };
  await press('habit-add-water');
  await screen.findByText('250 ml / 2 L');
  await press('habit-undo-water');
  expect(await screen.findByText('0 ml / 2 L')).toBeTruthy();
  await waitFor(() => expect(server.phone.value).toBeNull());
  expect(server.entries).toHaveLength(0);
});

test('an earlier day is filled in on its own date', async () => {
  const server = habits();
  server.entry('water', TODAY, 2000);
  await show(server);
  expect(await screen.findByTestId('habits-day-next')).toBeDisabled();
  await press('habits-day-previous');
  expect(screen.getByText('Tuesday, June 9')).toBeTruthy();
  expect(await screen.findByText('0 ml / 2 L')).toBeTruthy();
  await press('habit-add-water');
  expect(await screen.findByText('250 ml / 2 L')).toBeTruthy();
  await waitFor(() =>
    expect(stored(server)).toEqual([
      [TODAY, 2000],
      ['2026-06-09', 250],
    ])
  );
  await press('habits-day-today');
  expect(screen.getByText('1 of 1 done today')).toBeTruthy();
});

test('the form of an empty earlier day leaves today as it is', async () => {
  const server = new HabitsServer();
  server.habit('weight', { tracking_mode: 'daily_summary' });
  server.entry('weight', TODAY, 70);
  await show(server);
  await press('habits-day-previous');
  await press('habit-log-weight');
  const input = await screen.findByTestId('habit-entry-sheet-primary-input');
  expect(input.props.value).toBe('');
  await fireEvent.changeText(input, '71');
  await press('habit-entry-sheet-save');
  await waitFor(() =>
    expect(stored(server)).toEqual([
      [TODAY, 70],
      ['2026-06-09', 71],
    ])
  );
});

test('the week says what each day had, and opens it', async () => {
  const server = habits();
  server.entry('water', '2026-06-08', 2000);
  server.entry('water', '2026-06-09', 500);
  await show(server);
  expect(
    await screen.findByLabelText('Monday, June 8, 2 L, goal reached')
  ).toBeTruthy();
  expect(
    screen.getByLabelText('Tuesday, June 9, 500 ml, goal not reached')
  ).toBeTruthy();
  expect(
    screen.getByLabelText('Wednesday, June 10, Nothing logged')
  ).toBeTruthy();
  await press('habit-water-day-2026-06-08');
  expect(screen.getByText('Monday, June 8')).toBeTruthy();
  expect(screen.getByText('1 of 1 done')).toBeTruthy();
});

test('a mood is one tap, and another one replaces it', async () => {
  const server = habits();
  server.check('mood', {
    name: 'Mood',
    primary_metric_key: 'rating',
    aggregation_strategy: 'max',
    input_schema: [field('rating')],
    composer_mode: 'measurement',
  });
  await show(server);
  await press('habit-mood-mood');
  await press('habits-mood-4');
  await waitFor(() => expect(stored(server)).toEqual([[TODAY, 4]]));
  await fireEvent.press(
    await screen.findByTestId('habits-completed', {}, { timeout: 5000 })
  );
  expect(await screen.findByText('Good')).toBeTruthy();
  await press('habit-mood-mood');
  await press('habits-mood-2');
  expect(await screen.findByText('Low')).toBeTruthy();
  expect(stored(server)).toEqual([[TODAY, 2]]);
});

test('a timer keeps running while the app is closed', async () => {
  const server = habits();
  minutes(server);
  await show(server);
  await press('habit-timer-start-guitar');
  expect(await screen.findByTestId('habit-timer-save-guitar')).toBeDisabled();
  await screen.unmount();

  server.now = new Date(server.now.getTime() + 12.5 * 60_000);
  await show(server);
  expect(
    await screen.findByTestId('habit-timer-save-guitar')
    // An icon stands before the words.
  ).toHaveTextContent(/Save 12 min$/);
  await press('habit-timer-save-guitar');
  expect(await screen.findByText('12 / 30 min')).toBeTruthy();
  await waitFor(() => expect(stored(server)).toEqual([[TODAY, 12]]));
  expect(server.phone.value).toBeNull();
});

test('a timer that runs past midnight logs each day its own minutes', async () => {
  const server = habits();
  minutes(server);
  server.now = new Date('2026-06-10T16:55:00Z');
  await show(server);
  await press('habit-timer-start-guitar');
  await screen.findByTestId('habit-timer-save-guitar');
  await screen.unmount();
  server.now = new Date('2026-06-10T17:10:00Z');
  await show(server);
  await press('habit-timer-save-guitar');
  await waitFor(() =>
    expect(stored(server)).toEqual([
      ['2026-06-10', 5],
      ['2026-06-11', 10],
    ])
  );
});

test('a timer is discarded only after a question', async () => {
  const server = habits();
  minutes(server);
  await show(server);
  await press('habit-timer-start-guitar');
  await press('habit-timer-discard');
  expect(screen.getByText('Discard this timer?')).toBeTruthy();
  await fireEvent.press(
    within(screen.getByTestId('habit-timer-discard-dialog')).getByText(
      'Discard'
    )
  );
  expect(await screen.findByTestId('habit-timer-start-guitar')).toBeTruthy();
  expect(server.writes).toHaveLength(0);
});

test('coming back to the app shows what another device logged', async () => {
  const { calls } = jest.mocked(AppState.addEventListener).mock;
  const earlier = calls.length;
  const server = habits();
  minutes(server);
  server.entry('water', TODAY, 250);
  await show(server);
  expect(await screen.findByText('250 ml / 2 L')).toBeTruthy();
  expect(await screen.findByLabelText(/^Test space\. Up to date/)).toBeTruthy();

  server.entry('water', TODAY, 500, { occurred_at: '2026-06-10T05:01:00Z' });
  const before = server.requests.length;
  await act(async () =>
    calls.slice(earlier).forEach(([, listener]) => {
      listener('background');
      listener('active');
    })
  );
  expect(await screen.findByText('750 ml / 2 L')).toBeTruthy();
  // Only the habit that changed is read again.
  await waitFor(() =>
    expect(
      server.requests.slice(before).filter(({ path }) => /entries/.test(path))
    ).toEqual([
      expect.objectContaining({ path: expect.stringContaining('/water/') }),
    ])
  );
});

test('says that it is offline and keeps what it knows', async () => {
  const server = habits();
  server.entry('water', TODAY, 250);
  await show(server);
  await screen.findByLabelText(/Up to date/);
  server.rule = () => {
    throw new Error('no network');
  };
  await press('habits-sync');
  expect(screen.getByText(/the habits of Test space/)).toBeTruthy();
  await press('habits-sync-now');
  expect(await screen.findByLabelText(/Offline · last updated/)).toBeTruthy();
  expect(screen.getByText('250 ml / 2 L')).toBeTruthy();
});

test('days that could not be read are not shown as empty', async () => {
  const server = habits();
  server.entry('water', '2026-06-09', 2000);
  server.rule = ({ path }, next) =>
    /\/entries\?/.test(path) ? { status: 503, body: '' } : next();
  await show(server);
  expect(
    await screen.findByLabelText(/Earlier days could not be loaded/)
  ).toBeTruthy();
  expect(screen.getByLabelText('Tuesday, June 9, Loading')).toBeTruthy();
  expect(screen.queryByTestId('habits-garden')).toBeNull();
  server.rule = null;
  await press('habits-sync');
  await press('habits-sync-now');
  expect(
    await screen.findByLabelText('Tuesday, June 9, 2 L, goal reached')
  ).toBeTruthy();
});

test('the garden opens under its level', async () => {
  const server = habits();
  server.entry('water', '2026-06-08', 2000);
  await show(server);
  const garden = await screen.findByTestId('habits-garden');
  expect(garden).toHaveProp(
    'accessibilityLabel',
    'Garden. Level 1, 10 points. 40 to level 2'
  );
  expect(screen.queryByText(/Each habit is a plant/)).toBeNull();
  await fireEvent.press(garden);
  expect(screen.getByText(/Each habit is a plant/)).toBeTruthy();
});

test('a search finds a habit by its name, done or not', async () => {
  const server = habits();
  minutes(server);
  server.entry('guitar', TODAY, 30);
  await show(server);
  await row('water');
  expect(screen.queryByTestId('habit-open-guitar')).toBeNull();
  await press('habits-search-toggle');
  await fireEvent.changeText(screen.getByTestId('habits-search'), 'guit');
  expect(await row('guitar')).toBeTruthy();
  expect(screen.queryByTestId('habit-open-water')).toBeNull();
});

test.each([390, 1024])('a list %d wide offers the same', async (width) => {
  const server = habits();
  server.entry('water', TODAY, 250);
  await show(server);
  await row('water');
  await fireEvent(screen.getByTestId('habits-list'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width, height: 800 } },
  });
  for (const id of [
    'habit-open-water',
    'habit-add-water',
    'habit-water-day-2026-06-10',
  ]) {
    expect(screen.getByTestId(id)).toBeTruthy();
  }
  expect(await screen.findByTestId('habit-undo-water')).toBeTruthy();
});
