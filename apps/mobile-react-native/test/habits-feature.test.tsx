import { fireEvent, render, screen } from '@testing-library/react-native';
import { HabitsFeature } from '../src/connected/habits/HabitsFeature';
import type { Locale } from '../src/l10n';
import { parseWorkspace } from '../src/logic/workspace';
import { ThemeProvider } from '../src/ui';
import { json, workspaceJson } from './fakes';
import { HabitsServer, OTHER, WS } from './habits-server';

const workspace = { ...parseWorkspace(workspaceJson(WS)), personal: false };

const page = (server: HabitsServer, locale: Locale = 'en') => {
  const clock = () => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' });
  return (
    <ThemeProvider mode="light" reducedMotion>
      <HabitsFeature
        workspace={workspace}
        api={server.access()}
        locale={locale}
        clock={clock}
      />
    </ThemeProvider>
  );
};

function twoHabits() {
  const server = new HabitsServer();
  server.habit('water', {
    name: 'Water',
    target_value: 2000,
    input_schema: [
      { key: 'value', label: 'Water', type: 'number', unit: 'ml' },
    ],
  });
  server.check('read', { name: 'Reading' });
  return server;
}

test("lists habits with today's state and streak", async () => {
  const server = twoHabits();
  server.entry('water', '2026-06-10', 1500);
  server.entry('read', '2026-06-10', true);
  await render(page(server));
  expect(await screen.findByText('1,500 of 2,000 ml today')).toBeTruthy();
  expect(screen.getByText('No streak yet')).toBeTruthy();
  expect(screen.getByText('Done today')).toBeTruthy();
  expect(screen.getByText('1 day in a row')).toBeTruthy();
});

test('says the same in Vietnamese', async () => {
  const server = twoHabits();
  server.entry('water', '2026-06-10', 1500);
  await render(page(server, 'vi'));
  expect(await screen.findByText('Hôm nay 1.500/2.000 ml')).toBeTruthy();
  expect(screen.getByText('Hôm nay chưa làm')).toBeTruthy();
  expect(screen.getAllByText('Chưa có chuỗi')).toHaveLength(2);
});

test('opens one habit with its history', async () => {
  const server = twoHabits();
  server.entry('water', '2026-06-10', 1500, {
    occurred_at: '2026-06-10T01:05:00+00:00',
    note: 'After running',
  });
  server.entry('water', '2026-06-08', 250, { user_id: OTHER });
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habit-open-water'));
  expect(await screen.findByText('1,500 of 2,000 ml today')).toBeTruthy();
  expect(screen.getByText('62.5%')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('habit-detail-tabs-entries'));
  // The exact number, at the time of day where the person is.
  expect(screen.getByText('1,500 ml')).toBeTruthy();
  expect(screen.getByText('Jun 10, 2026, 08:05')).toBeTruthy();
  expect(screen.getByText('After running')).toBeTruthy();
  expect(screen.getByText('Someone else')).toBeTruthy();
});

test('a failed load offers to try again and is not an empty list', async () => {
  const server = twoHabits();
  server.rule = () => ({ status: 503, body: '' });
  await render(page(server));
  expect(
    await screen.findByText(
      'Tuturuuu is not available right now. Try again soon.'
    )
  ).toBeTruthy();
  expect(screen.queryByText('No habit trackers yet')).toBeNull();
  server.rule = null;
  await fireEvent.press(screen.getByText('Retry'));
  expect(await screen.findByText('Water')).toBeTruthy();
});

test('each other state has its own words', async () => {
  const empty = new HabitsServer();
  await render(page(empty));
  expect(await screen.findByText('No habit trackers yet')).toBeTruthy();

  const off = new HabitsServer();
  off.enabled = false;
  await render(page(off));
  expect(
    await screen.findByText('Habits are not turned on for this workspace')
  ).toBeTruthy();

  const offline = new HabitsServer();
  offline.rule = () => {
    throw new Error('no network');
  };
  await render(page(offline));
  expect(await screen.findByText('You are offline')).toBeTruthy();

  const denied = new HabitsServer();
  denied.rule = () => json({ error: 'Workspace access denied' }, 403);
  await render(page(denied));
  expect(await screen.findByText('No permission')).toBeTruthy();
});
