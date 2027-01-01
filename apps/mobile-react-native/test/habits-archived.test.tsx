import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { HabitsFeature } from '../src/connected/habits/HabitsFeature';
import type { Locale } from '../src/l10n';
import { parseWorkspace } from '../src/logic/workspace';
import { ArchivedHabitsController } from '../src/state/archived-habits-controller';
import { ThemeProvider } from '../src/ui';
import { json, workspaceJson } from './fakes';
import { HabitsServer, WS } from './habits-server';

const clockOf = (server: HabitsServer) => () => ({
  now: server.now,
  timeZone: 'Asia/Ho_Chi_Minh',
});

/** One habit in use and two that were archived. */
function habits() {
  const server = new HabitsServer();
  server.habit('water', { name: 'Water' });
  server.habit('run', { name: 'Running', archived_at: '2026-06-01T05:00:00Z' });
  // Already 3 June in Vietnam.
  server.habit('tea', { name: 'Tea', archived_at: '2026-06-02T18:00:00Z' });
  server.entry('run', '2026-06-10', 2);
  return server;
}

describe('in the app', () => {
  async function open(
    server: HabitsServer,
    {
      locale = 'en',
      personal = true,
    }: { locale?: Locale; personal?: boolean } = {}
  ) {
    const workspace = { ...parseWorkspace(workspaceJson(WS)), personal };
    await render(
      <ThemeProvider mode="light" reducedMotion>
        <HabitsFeature
          workspace={workspace}
          api={server.access()}
          locale={locale}
          clock={clockOf(server)}
        />
      </ThemeProvider>
    );
    await fireEvent.press(await screen.findByTestId('habits-archived'));
  }

  test('a habit comes back with what was logged', async () => {
    await open(habits());
    expect(await screen.findByText('Running')).toBeTruthy();
    expect(screen.getByText('Archived on Jun 3, 2026')).toBeTruthy();
    expect(screen.queryByText('Water')).toBeNull();
    await fireEvent.press(screen.getByTestId('habit-restore-run'));
    await waitFor(() => expect(screen.queryByText('Running')).toBeNull());
    expect(screen.getByText('Tea')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(await screen.findByText('Running')).toBeTruthy();
    expect(screen.getByText('2 of 3 today')).toBeTruthy();
    expect(screen.queryByText('Tea')).toBeNull();
  });

  test('a habit that did not come back stays, and the page says why', async () => {
    const server = habits();
    await open(server);
    await screen.findByText('Running');
    server.rule = ({ method }, next) =>
      method === 'POST' ? json({ error: 'Changed' }, 409) : next();
    await fireEvent.press(screen.getByTestId('habit-restore-run'));
    expect(
      await screen.findByText(/This habit was changed elsewhere/)
    ).toBeTruthy();
    expect(screen.getByText('Running')).toBeTruthy();
  });

  test.each([
    ['en', 'No archived habits'],
    ['vi', 'Chưa có thói quen nào được lưu trữ'],
  ] as const)('says when there is none (%s)', async (locale, words) => {
    const server = new HabitsServer();
    server.habit('water');
    await open(server, { locale });
    expect(await screen.findByText(words)).toBeTruthy();
  });

  test.each([
    [false, 1],
    [true, 0],
  ])(
    'names the others where there are some (personal: %s)',
    async (personal, count) => {
      await open(habits(), { personal });
      await screen.findByText('Running');
      expect(
        screen.queryAllByText(/for everyone in this workspace/)
      ).toHaveLength(count);
    }
  );
});

describe('the list', () => {
  async function list(server: HabitsServer) {
    const controller = new ArchivedHabitsController({
      workspaceId: WS,
      api: server.api(),
      clock: clockOf(server),
    });
    await controller.refresh();
    const state = controller.getSnapshot;
    const names = () => state().habits?.map(({ name }) => name);
    return { controller, state, names };
  }

  test('starts with the latest one', async () => {
    const { names } = await list(habits());
    expect(names()).toEqual(['Tea', 'Running']);
  });

  test('a lost answer is not taken for a habit that came back', async () => {
    const server = habits();
    const { controller, state, names } = await list(server);
    server.rule = ({ method }, next) => {
      if (method === 'GET') return next();
      throw new Error('connection lost');
    };
    expect(await controller.restore('run')).toBe('unconfirmed');
    expect(state()).toMatchObject({ problem: 'unconfirmed', restoring: null });
    expect(names()).toEqual(['Tea', 'Running']);
    server.rule = null;
    expect(await controller.restore('run')).toBeNull();
    expect(await controller.restore('run')).toBeNull();
    expect(state().problem).toBeNull();
    expect(names()).toEqual(['Tea']);
  });

  test('a failed read is not an empty list', async () => {
    const server = habits();
    server.rule = () => json({}, 503);
    const { state } = await list(server);
    expect(state()).toMatchObject({ load: 'failed', habits: null });
  });

  test.each([
    ['access was taken away', 403, 'forbidden'],
    ['habits were turned off', 404, 'notEnabled'],
  ])('shows nothing any more once %s', async (_, status, failure) => {
    const server = habits();
    const { controller, state, names } = await list(server);
    expect(names()).toHaveLength(2);
    server.rule = () => json({ error: 'No' }, status);
    expect(await controller.refresh()).toBe(failure);
    expect(state()).toMatchObject({ failure, habits: null });
  });

  test('a second tap while one comes back sends nothing', async () => {
    const server = habits();
    const { controller } = await list(server);
    const outcomes = await Promise.all([
      controller.restore('run'),
      controller.restore('run'),
    ]);
    expect(outcomes).toEqual([null, 'stopped']);
    expect(server.writes).toHaveLength(1);
  });
});
