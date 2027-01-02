// The question whether to delete a waiting entry, while the entry moves on.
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
import { KeptEntries } from '../src/data/kept-entries';
import { en } from '../src/l10n';
import { parseWorkspace } from '../src/logic/workspace';
import { ThemeProvider } from '../src/ui';
import { workspaceJson } from './fakes';
import { HabitsServer, ME, WS } from './habits-server';
import { partOf } from './kept-entry';

const content = (value: number) => ({
  entryDate: '2026-06-10',
  values: { value },
  note: null,
  tags: [],
});

/** 300 was sent and never arrived, and the person wants 500 by now. */
async function edited() {
  const server = new HabitsServer();
  server.habit('water', { name: 'Water' });
  const entries = new KeptEntries(server.phone).for(ME, WS);
  await entries.add({
    key: 'kept-1',
    habitId: 'water',
    content: content(300),
    loggedAt: '2026-06-10T05:00:00.000Z',
  });
  await entries.sending('kept-1', content(300));
  await entries.change('kept-1', content(500));
  return { server, entries };
}

const open = (server: HabitsServer) =>
  render(
    <ThemeProvider mode="light" reducedMotion>
      <HabitsFeature
        workspace={{ ...parseWorkspace(workspaceJson(WS)), personal: false }}
        api={server.access()}
        locale="en"
        clock={() => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' })}
      />
    </ThemeProvider>
  );

const dialog = () => within(screen.getByTestId('habits-drop-dialog'));
const keyOf = ({ phone }: HabitsServer): string | undefined =>
  phone.value === null ? undefined : partOf(phone.value).entries[0]?.key;

function gate() {
  let open = () => {};
  const passed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { passed, open: () => open() };
}

/** Holds what follows the answer about the first key, at `moment`. */
function hold(server: HabitsServer, moment: 'before' | 'after') {
  const sent = gate();
  let isSettled = false;
  server.rule = async ({ method, path }, next) => {
    const isSettle = path.endsWith('/settle');
    if (isSettled && moment === 'before' && method === 'GET') await sent.passed;
    const answer = next();
    if (isSettled && moment === 'after' && method === 'POST' && !isSettle) {
      await sent.passed;
    }
    isSettled ||= isSettle;
    return answer;
  };
  return sent;
}

/** The entry gets its new key while the question is on the screen. */
async function asked(moment: 'before' | 'after') {
  const { server } = await edited();
  // The habits are there, and the entry waits for a better connection.
  server.rule = ({ path }, next) => {
    if (path.endsWith('/settle')) throw new Error('connection lost');
    return next();
  };
  const { calls } = jest.mocked(AppState.addEventListener).mock;
  const earlier = calls.length;
  await open(server);
  await fireEvent.press(await screen.findByText(en.habitsWaitingShow));
  await fireEvent.press(await screen.findByTestId('habits-drop-kept-1'));
  expect(dialog().getByText(en.habitsWaitingDeleteSentTitle)).toBeTruthy();
  expect(keyOf(server)).toBe('kept-1');
  const sent = hold(server, moment);
  await act(async () =>
    calls.slice(earlier).forEach(([, listener]) => {
      listener('background');
      listener('active');
    })
  );
  await waitFor(() => {
    expect(keyOf(server)).toBeDefined();
    expect(keyOf(server)).not.toBe('kept-1');
    expect(server.entries).toHaveLength(moment === 'after' ? 1 : 0);
  });
  return { server, sent };
}

test.each(['before', 'after'] as const)(
  'deletes the entry that got another key, %s it was sent again',
  async (moment) => {
    const { server, sent } = await asked(moment);
    await fireEvent.press(dialog().getByText(en.habitsWaitingDeleteSent));
    await waitFor(() =>
      expect(screen.queryByTestId('habits-drop-dialog')).toBeNull()
    );
    expect(screen.queryByTestId('habits-drop-missing')).toBeNull();
    sent.open();
    await waitFor(() => {
      expect(server.phone.value).toBeNull();
      expect(server.entries).toEqual([]);
    });
    const posts = server.writes.filter(
      ({ method, path }) => method === 'POST' && !path.endsWith('/settle')
    );
    expect(posts).toHaveLength(moment === 'after' ? 1 : 0);
  }
);

test('takes the question away when the server confirmed the entry', async () => {
  const { server, sent } = await asked('after');
  sent.open();
  expect(await screen.findByText(en.habitsWaitingMissing)).toBeTruthy();
  expect(screen.queryByTestId('habits-drop-dialog')).toBeNull();
  expect(server.entries).toMatchObject([{ values: { value: 500 } }]);
  await fireEvent.press(screen.getByText(en.habitsUndoDismiss));
  expect(screen.queryByTestId('habits-drop-missing')).toBeNull();
});

test('does not say that it deleted what the phone did not have', async () => {
  const { server, entries } = await edited();
  await entries.stop({ key: 'kept-1', undone: false }, 'refused');
  await open(server);
  await fireEvent.press(await screen.findByTestId('habits-drop-kept-1'));
  server.phone.value = null;
  await fireEvent.press(dialog().getByText(en.habitsWaitingDeleteSent));
  expect(await screen.findByText(en.habitsWaitingMissing)).toBeTruthy();
  expect(screen.queryByTestId('habits-drop-dialog')).toBeNull();
  expect(server.writes).toEqual([]);
});
